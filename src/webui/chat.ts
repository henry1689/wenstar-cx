/**

 * chat.ts — 聊天处理逻辑（从 server.ts 拆出）

 *

 * 将 processChat 从 1163 行的 server.ts 中拆分到此文件，

 * 通过 ChatContext 传递所有依赖。

 */

import type { FusionStorageAdapter } from '../m2/FusionStorageAdapter.js';

import type { DNAEncoder } from '../m1/DNAEncoder.js';

import type { M3LogicOrchestrator } from '../m3/M3LogicOrchestrator.js';

import type { M4Orchestrator } from '../m4/M4Orchestrator.js';

import type { M5Orchestrator } from '../m5/M5Orchestrator.js';

import type { M6Orchestrator } from '../m6/M6Orchestrator.js';

import type { M7Orchestrator } from '../m7/M7Orchestrator.js';

import type { WorkingMemory } from '../m9/WorkingMemory.js';

import type { KnowledgeBase } from '../m2/KnowledgeBase.js';

import type { M5ClueAssistant } from '../m5/clue/M5ClueAssistant.js';
import type { MasterProfileService } from '../app/profile/MasterProfileService.js';

import type { TopicTracker } from '../app/knowledge/TopicTracker.js';

import type { ConsolidationQueue } from '../m7/ConsolidationQueue.js';

import type { M8FusionAdapter } from '../m8/M8FusionAdapter.js';

import type { CognitionObject, ConversationTurn, LLMProvider, StrategyConfig } from '../m5/types/index.js';

import type { M3Decision } from '../m3/types/perception.js';

import type { SelfModelV1 } from '../m1/types/dna.js';
import type { SomaticMemory } from '../app/somatic/SomaticMemory.js';
import { buildSelfSnapshot } from '../core/SelfModel.js';

import { researchTopic } from '../app/knowledge/WebResearchService.js';

import { buildGuard } from '../app/conversation/MemoryGate.js';

import { generateCandidates, type CandidateSet } from '../m5/CandidateSelector.js';

import { AsyncTaskQueue } from '../app/tools/AsyncTaskQueue.js';
import { resetVadAvailability } from './chat/retrieval.js';
import { runRetrievalStage } from './chat/retrieval-stage.js';
import { runRelationshipStage } from './chat/relationship-stage.js';
import { assemblePromptStage } from './chat/prompt-stage.js';
import { persistConversationStage, type DialogGroupState } from './chat/persistence-stage.js';
import { runPostResponseStage } from './chat/post-response-stage.js';
import { buildChatResponse, buildFallbackChatResponse } from './chat/response-stage.js';
import type { ChatM3Dimension, ChatM5Data, ChatResponse as ProcessChatResponse } from './chat/response-stage.js';
import { flushDialogGroupStage, isValidDialogGroupPersonName } from './chat/dialog-group-stage.js';
export type { ChatResponse } from './chat/response-stage.js';
// P0-1: 角色路由静态导入
import { classify, type RoleType } from '../app/role/RoleClassifier.js';
import { evaluateTransition, createInitialState, type TransitionState } from '../app/role/TransitionManager.js';


// 全局异步任务队列（VAD 谱曲等不阻塞主回复的后台任务）
const chatTaskQueue = new AsyncTaskQueue({ concurrency: 1, retryCount: 1, autoRemoveCompleted: true });

export function resetVadStatus(): void {
  resetVadAvailability();
  console.log('[VADTone] 管理员手动重置，下次对话将重新检测');
}

// SP4-2: 候选人回复缓存（替代 globalThis）
let _lastCandidates: CandidateSet | null = null;

// S3-2: 从 guard-builder 导入角色路由和守卫


// P0-1: 角色路由模块级状态（函数外，跨轮次持久化）
let _currentRole: RoleType = 'secretary';
let _transitionState: TransitionState = createInitialState();

let _dg: DialogGroupState | null = null;

export interface ChatContext {

  encoder: DNAEncoder;

  storage: FusionStorageAdapter;

  m3: M3LogicOrchestrator;

  m4: M4Orchestrator;

  m5: M5Orchestrator;

  m6?: M6Orchestrator;

  m7?: M7Orchestrator;

  masterProfile?: MasterProfileService;

  workingMemory: WorkingMemory;

  knowledgeBase: KnowledgeBase;

  clueAssistant: M5ClueAssistant;

  llmProvider: LLMProvider;
  /** P0-9: 独立对话存储库 */
  // P0-9
  conversationDB?: import('../m2/ConversationDB.js').ConversationDB;

  topicTracker: TopicTracker;

  consolidationQueue: ConsolidationQueue;

  conversationHistory: ConversationTurn[];

  m8: M8FusionAdapter;

  somaticMemory?: Pick<SomaticMemory, 'record' | 'getActiveSomaticContext'>;

  saveConversationHistory: () => void;

  getSelfModel: () => SelfModelV1;

  /** 记事记忆服务 */
  /** 客户端消息ID（用于30秒撤回） */
  clientMsgId?: string | null;

  /** 是否测试模式（标记对话为 is_test=1，可通过清理API删除） */
  testMode?: boolean;

  /** 记事记忆服务 */
  yuyaoMemory?: import("../app/yuyao-memory/YuyaoMemoryService.js").YuyaoMemoryService;

}





const FALLBACK_REPLIES = [
  "嗯～我在呢。你说，我听着。","嗯，我在听。你说。","唔…好呀，你说吧。",
  "嗯～好呀。你说。","好嘞～你说吧，我听着呢。","诶～你说，我在听。",
];

const LEVEL_NAMES = ["粉末","液体","固体","晶体"];

const topicAskCount = new Map<string, number>();
const TOPIC_ASK_MAX = 500;

function getTopicRepeatCount(message: string): number {
  // 防泄漏：超过上限时清理一半
  if (topicAskCount.size > TOPIC_ASK_MAX) {
    const keysToDelete = [...topicAskCount.keys()].slice(0, TOPIC_ASK_MAX / 2);
    for (const k of keysToDelete) topicAskCount.delete(k);
  }
  const words = message.match(/[一-龥]{4,}/g);
  if (!words) return 0;
  for (const w of words) {
    const cnt = (topicAskCount.get(w) ?? 0) + 1;
    topicAskCount.set(w, cnt);
    return cnt;
  }
  return 0;
}

const PERC_LABELS: Record<string,{q:number;label:string}> = {
  pleasure:{q:1,label:"E1愉悦度"}, arousal:{q:1,label:"E2唤醒度"}, dominance:{q:1,label:"E3支配感"},
  aggression:{q:1,label:"E4攻击性"}, sincerity:{q:1,label:"E5真诚度"}, humor:{q:1,label:"E6幽默感"},
  factual:{q:2,label:"C1事实性"}, logical:{q:2,label:"C2逻辑性"}, certainty:{q:2,label:"C3确定性"},
  abstract:{q:2,label:"C4抽象度"}, temporal_focus:{q:2,label:"C5时间焦点"}, self_ref:{q:2,label:"C6自我参照"},
  intimacy:{q:3,label:"S1亲密度"}, power_diff:{q:3,label:"S2权力差"}, dependency:{q:3,label:"S3依赖度"},
  moral_judgment:{q:3,label:"S4道德审判"}, etiquette:{q:3,label:"S5社交礼仪"}, belonging:{q:3,label:"S6群体归属"},
  sexual_attraction:{q:4,label:"I1性吸引力"}, sensory_craving:{q:4,label:"I2感官渴望"}, energy_merge:{q:4,label:"I3能量交融"},
  possessiveness:{q:4,label:"I4占有欲"}, ecstasy:{q:4,label:"I5愉悦/高潮"}, safety:{q:4,label:"I6安全感"},
};

type ChatEntityGene = {
  name?: string;
  type?: string;
  allele?: string;
  phenotype?: string;
  knowledge_type?: string;
};

type PersonProfileUpdates = {
  appearance?: string;
  body_features?: string;
  description?: string;
  relation_to_user?: string;
  occupation?: string;
  traits?: string[];
};

type EntityIdRow = { id: number };
type ConversationSearchRow = { timestamp: string; content: string };
type M4ContextEntity = {
  entity?: string;
  relation?: string;
  appearance?: string;
  body_features?: string;
  description?: string;
  traits?: string[];
  occupation?: string;
};
const ENTITY_EXTRACTION_STRATEGY: StrategyConfig = {
  strategy_id: 'entity-extraction',
  params: {
    tone: 'neutral',
    max_length: 256,
    include_entity: [],
    include_history: false,
    include_family: false,
  },
  description: '实体提取辅助调用',
};

const EMPTY_ENTITY_EXTRACTION_COGNITION: CognitionObject = {
  current: {
    action: ['memorize'],
    emotion_summary: 'neutral',
    key_entities: [],
    calcium_level: 0,
    raw_input: '',
    perception_snapshot: {
      pleasure: 0,
      arousal: 0,
      intimacy: 0,
      sexual_attraction: 0,
      sensory_craving: 0,
      energy_merge: 0,
      possessiveness: 0,
      ecstasy: 0,
      sincerity: 0,
      aggression: 0,
      dominance: 0,
      safety: 0,
    },
  },
  history: {
    has_relevant_history: false,
    summary: '',
    time_span: '',
  },
  strategy_hint: {
    tone: 'neutral',
    depth: 'shallow',
    urgency: 'low',
  },
};




function isDirectedEmotion(text: string): boolean {
  if (!text) return true;
  const hasDirectAddress = /[你]/.test(text);
  const isFirstPersonNarrative = /我(?:以前|曾经|那时|过去|觉得|认为|当时|以前)/.test(text);
  const isThirdPerson = /[他她它]/.test(text);
  const segments = text.split(/,/);
  for (const seg of segments) {
    if (/[你]/.test(seg) && /喜欢|开心|高兴|快乐|难过|悲伤|兴奋|激动|爱|想|恨|爽|舒服/.test(seg)) return true;
  }
  if (isFirstPersonNarrative && !hasDirectAddress) return false;
  if (isThirdPerson && !hasDirectAddress) return false;
  if (!hasDirectAddress) {
    const hasEmotionWord = /喜欢|开心|高兴|快乐|难过|悲伤|痛苦|幸福|兴奋|激动|爱|想|恨|哭|笑|爽|舒服|难受|憋|痒|麻|软|硬|热|暖|敏感|疼|痛/.test(text);
    const hasIntimateWord = /操|干|日|舔|咬|插|顶|揉|捏|掐|摸|吻|吸|骚|浪|湿|水|屌|鸡|奶|肿|硬/.test(text);
    if (!hasEmotionWord && !hasIntimateWord) return false;
  }
  if (!hasDirectAddress) {
    const hasEmotionWord = /喜欢|开心|高兴|快乐|难过|悲伤|痛苦|幸福|兴奋|激动|爱|想|恨|哭|笑|爽|舒服|难受|憋|痒|麻|软|硬|热|暖|敏感|疼|痛/.test(text);
    if (hasEmotionWord && /[我]/.test(text)) return false;
  }
  return true;
}

export async function processChat(message: string, ctx: ChatContext): Promise<ProcessChatResponse> {

  try {

    const dna = ctx.encoder.encodeSingle(message);

    // P3: LLM 辅助实体提取（三层过滤 — prompt约束+白名单+人名正则）
    try {
      const { extractEntitiesLLM } = await import('../m1/LLMEntityExtractor.js');
      const llmGenerate = async (prompt: string) => {
        const r = await (ctx.llmProvider).generate({
          strategy: ENTITY_EXTRACTION_STRATEGY,
          cognition: {
            ...EMPTY_ENTITY_EXTRACTION_COGNITION,
            current: {
              ...EMPTY_ENTITY_EXTRACTION_COGNITION.current,
              raw_input: prompt,
            },
          },
          userMessage: prompt,
        });
        return r.text;
      };
      const llmEntities = await extractEntitiesLLM(message, llmGenerate);
      // 以LLM为基准，规则仅补充LLM未命中的非person实体
      if (llmEntities.length > 0) {
        const llmNames = new Set(llmEntities.map(e => e.name));
        // 规则提取的person实体只有LLM也确认才保留（消除"家里""贝安"等误报）
        const keptRules = dna.entity_genes.filter((g: ChatEntityGene) =>
          g.type !== 'person' || g.name === '我' || (!!g.name && llmNames.has(g.name))
        );
        const existingNames = new Set(keptRules.map(e => e.name));
        for (const le of llmEntities) {
          if (!existingNames.has(le.name)) {
            existingNames.add(le.name);
            keptRules.push({ name: le.name, type: le.type, allele: le.name, phenotype: 'neutral', knowledge_type: 'private' });
          }
        }
        dna.entity_genes = keptRules;
        console.log('[LLMEntity] 提取: ' + llmEntities.map(e => e.name).join(','));
      }
    } catch (_err) {
      console.warn('[LLMEntity] 提取失败:', (_err as Error).message);
    }

    // 家族图谱兜底：M1+LLM没提到时直接从图谱匹配
    try {
      const _hp = dna.entity_genes.some((g: ChatEntityGene) => g.type === "person" && g.name !== "我" && !!g.name && g.name.length > 1);
      if (!_hp && ctx.m4) {
        const _fg = ctx.m4.getFamilyGraph();
        if (_fg) {
          for (const _n of _fg.getAllPersonNames()) {
            if (_n !== "我" && _n.length > 1 && message.includes(_n)) {
              dna.entity_genes.push({ name: _n, type: "person", allele: _n, phenotype: "neutral", knowledge_type: "private" });
              console.log("[FamilyGraph] 图谱匹配: " + _n);
            }
          }
        }
      }
    } catch (_fe) { console.warn("[FamilyGraph] 图谱匹配失败:", _fe); }

    // 📸 人物全方位档案提取
    console.log('[PersonProfile] 检查开始, ctx.m4=' + (!!ctx.m4) + ' m4类型=' + (typeof ctx.m4));
    try {
      if (ctx.m4) {
        console.log('[PersonProfile] getFamilyGraph...');
        const _fgX = ctx.m4.getFamilyGraph();
        console.log('[PersonProfile] fg=' + (!!_fgX));
        if (_fgX) {
          // 检测是否为人物描述（含外貌/身体/性格/习惯等特征词）
          const _descWords = /长得|长相|外貌|样子|身高|身材|个子|皮肤|脸|眼睛|鼻子|嘴巴|头发|发型|漂亮|好看|帅|美|可爱|清秀|性感|苗条|丰满|矮|瘦|胖|圆|胸|奶子|屁股|腿|腰|肩|手|性格|个性|开朗|幽默|内向|外向|温柔|活泼|安静|习惯|喜欢|爱好|兴趣|说话|声音|嗓音|穿着|打扮|戴|气质|文气|纯欲|知性|精致|斯文/;
          console.log('[PersonProfile] descWords测试=' + _descWords.test(message));
          // P0-1: 仅使用M1标准化实体，禁止任何手写人名正则
          if (_descWords.test(message)) {
            const _pNames: string[] = dna.entity_genes
              .filter((g: ChatEntityGene): g is ChatEntityGene & { name: string } => g.type === 'person' && g.name !== '我' && !!g.name && g.name.length > 1)
              .map((g) => g.name);
            if (_pNames.length === 0) {
              console.log('[PersonProfile] M1未提取到人名，跳过（不手写正则兜底）');
            }
            for (const _n of _pNames) {
              const _prof = _fgX.getPersonProfile(_n);
              if (!_prof) {
                console.error('[PersonProfile] ERROR: 节点 ' + _n + ' 不存在于FamilyGraph，跳过');
                continue;
              }
              const _updates: PersonProfileUpdates = {};
              const _sents = message.split(/[，,。.！!？?；;\n]/);
              let _desc = _prof.description || '';
              let _app = _prof.appearance || '';
              let _body = _prof.body_features || '';
              let _inDesc = false;
              for (const _s of _sents) {
                const _ts = _s.trim();
                if (!_ts) continue;
                if (_ts.includes(_n)) { _inDesc = true; }
                else if (/^(她|他)/.test(_ts)) { _inDesc = true; }
                if (!_inDesc) continue;
                const _clean = _ts.replace(_n, '').replace(/^[她他的]/, '').trim();
                if (!_clean) continue;
                // 分类矫正：外貌/身体/其他
                if (/长得|长相|外貌|样子|个子|皮肤|脸|眼睛|鼻子|嘴巴|头发|发型|漂亮|好看|帅|美|清秀|可爱|圆脸|瓜子脸|酒窝|马尾|刘海|白|黑|高|矮|瘦|胖/.test(_ts)) {
                  const _item = _clean.replace(/身高(\d)\.(\d+)/, '身高$1.$2'); // 数字完整性
                  if (!_app.includes(_item)) _app += (_app ? '，' : '') + _item;
                } else if (/身材|胸|奶子|屁股|臀|腿|腰|肩|手|苗条|丰满|性感|翘|细|粗/.test(_ts)) {
                  if (!_body.includes(_clean)) _body += (_body ? '，' : '') + _clean;
                } else {
                  if (!_desc.includes(_clean)) _desc += (_desc ? '，' : '') + _clean;
                }
              }
              // P1-4: 冲突检测——新旧描述矛盾时标记
              if (_prof.appearance && _app && _app !== _prof.appearance) {
                const _oldParts = new Set(_prof.appearance.split(/[，,]/).map((s: string) => s.trim()).filter(Boolean));
                const _newParts = _app.split(/[，,]/).map((s: string) => s.trim()).filter(Boolean);
                for (const _np of _newParts) {
                  // 检测冲突：新描述中说"高"但旧描述说"矮"或反之
                  if (/高/.test(_np) && [..._oldParts].some((o: string) => /矮/.test(o))) {
                    console.warn('[PersonProfile] CONFLICT: ' + _n + ' 身高冲突（高 vs 矮）');
                  }
                  if (/矮/.test(_np) && [..._oldParts].some((o: string) => /高/.test(o))) {
                    console.warn('[PersonProfile] CONFLICT: ' + _n + ' 身高冲突（矮 vs 高）');
                  }
                  if (/胖/.test(_np) && [..._oldParts].some((o: string) => /瘦/.test(o))) {
                    console.warn('[PersonProfile] CONFLICT: ' + _n + ' 体型冲突（胖 vs 瘦）');
                  }
                  if (/瘦/.test(_np) && [..._oldParts].some((o: string) => /胖/.test(o))) {
                    console.warn('[PersonProfile] CONFLICT: ' + _n + ' 体型冲突（瘦 vs 胖）');
                  }
                }
              }
              if (_app) _updates.appearance = _app;
              if (_body) _updates.body_features = _body;
              if (_desc) _updates.description = _desc;
              if (Object.keys(_updates).length > 0) {
                _fgX.updatePersonProfile(_n, _updates);
                console.log('[PersonProfile] 已更新 ' + _n + ' 的档案');
              }
              // P1-2: 外貌特征提取为附属实体（支持反向检索）
              if (_app || _body) {
                const _allFeatures = (_app + '，' + _body).split(/[，,]/).filter(Boolean);
                const _featureKey = /个子|高|矮|瘦|胖|脸|眼睛|鼻|嘴|牙|头发|发|眼镜|皮肤|白|黑|圆|瓜子|酒窝|马尾|刘海|眉|睫毛|胸|臀|腿|腰|肩|手|苗条|丰满|性感|翘|细|粗|长发|短发|卷发|直发/;
                for (const _f of _allFeatures) {
                  const _trimmed = _f.trim();
                  if (_trimmed.length > 1 && _featureKey.test(_trimmed)) {
                    try {
                      const _sqlite = ctx.storage.getSQLite();
                      // 清洗特征名为标准格式
                      const _featName = _trimmed.replace(/^(很|比较|非常|有点)+/, '').substring(0, 20);
                      // 确保entities表存在
                      const _exist = _sqlite.queryAll("SELECT id FROM entities WHERE name = ? AND type = 'object'", [_featName]) as EntityIdRow[];
                      let _featId: number;
                      if (_exist.length > 0) {
                        _featId = _exist[0].id;
                      } else {
                        _sqlite.writeRaw("INSERT INTO entities (name, type) VALUES (?, 'object')", [_featName]);
                        const _newRows = _sqlite.queryAll("SELECT id FROM entities WHERE name = ? AND type = 'object'", [_featName]) as EntityIdRow[];
                        _featId = _newRows[0]?.id;
                      }
                      if (_featId) {
                        // 关联人物特征
                        const _personEntity = _sqlite.queryAll("SELECT id FROM entities WHERE name = ? AND type = 'person'", [_n]);
                        if (_personEntity.length > 0) {
                          _sqlite.writeRaw(
                            "INSERT OR IGNORE INTO entity_relations (entity_a_id, entity_b_id, relation, strength, updated_at) VALUES (?, ?, 'has_feature', 0.5, ?)",
                            [_personEntity[0].id, _featId, new Date().toISOString()]
                          );
                          // (FG-迁移) 同步写入 FamilyGraph 特征边
                          try { ctx.m4?.getFamilyGraph()?.addFeatureEdge(_n, _featName, 'appearance').catch(() => {}); } catch {}
                        }
                      }
                    } catch {}
                  }
                }
                console.log('[PersonProfile] 已提取 ' + _n + ' 的外貌特征（反向检索可用）');
              }
            }
          }
        }
      }
    } catch (_ae) { console.warn('[PersonProfile] 失败:', (_ae as Error)?.message); }

    // P3: 答案提取 — 用户回答了玉瑶之前的问题，提取信息更新画像
    try {
      let personGenes: Array<ChatEntityGene & { name: string }> = dna.entity_genes.filter(
        (g: ChatEntityGene): g is ChatEntityGene & { name: string } => g.type === 'person' && g.name !== '我' && !!g.name,
      );
      // 如果当前消息没有显式人名但用了"他/她/这人"，从历史找最近被问的人
      if (personGenes.length === 0 && (/^他|^她|^那|^这/.test(message) || message.length < 15) && ctx.m4) {
        const graph = ctx.m4.getFamilyGraph();
        if (graph) {
          for (let i = ctx.conversationHistory.length - 1; i >= 0 && i > ctx.conversationHistory.length - 6; i--) {
            const turn = ctx.conversationHistory[i];
            if (turn.role === 'assistant' && turn.content) {
              // 用姓氏匹配找回复中提到的人名
              const SURNAMES_CHAR = '赵孙李周吴郑王冯陈褚蒋沈韩杨朱秦许何吕施张孔曹严华金魏陶姜戚谢邹柏水窦章苏潘葛彭郎鲁韦马苗凤花方俞任袁柳鲍史费廉岑薛雷贺倪汤罗郝邬安乐于时傅卞齐康余元卜顾孟平和穆萧尹邵湛汪祁毛禹狄贝明臧计戴谈宋庞熊纪舒屈项祝董梁杜阮蓝闵席季麻强贾路娄危江童颜郭梅盛林刁钟徐邱骆高夏蔡田樊胡凌霍虞万支柯管卢莫经房解应宗丁宣邓郁单杭洪包诸左石崔吉钮龚程嵇邢滑裴荣翁荀於惠甄家封羿储靳邴糜松段富乌焦巴弓牧谷车侯宓蓬全郗班仰仲伊宫宁仇甘厉戎符刘景詹束龙叶幸司韶黎薄印宿白蒲从鄂索赖卓蔺屠蒙池乔阴苍双闻莘党翟谭劳逄姬申扶冉宰郦雍郤濮牛寿通扈燕郏浦尚农别庄柴阎充慕茹习宦艾鱼容向古易慎戈廖庾衡步耿满弘匡寇广禄阙沃蔚越隆师巩厍聂晁敖融辛阚那简饶曾毋沙乜养鞠须丰巢关蒯相查荆红游竺逯盖桓公';
              const nameRegex = new RegExp('([' + SURNAMES_CHAR + '][一-龥]{1,2}|阿[一-龥]|小[一-龥])', 'g');
              const allMatches = turn.content.match(nameRegex);
              if (allMatches) {
                for (const name of allMatches) {
                  const profile = graph.getPersonProfile(name);
                  if (profile) {
                    personGenes.push({ name, type: 'person' });
                    break;
                  }
                }
                if (personGenes.length > 0) break;
              }
            }
          }
        }
      }
      if (personGenes.length > 0 && ctx.m4) {
        const graph = ctx.m4.getFamilyGraph();
        if (graph) {
          // 关系关键词提取
          const relMap: Record<string, string> = { '同事':'同事','同学':'同学','朋友':'朋友','室友':'室友','老板':'老板','上司':'上司','领导':'领导','客户':'客户','合伙人':'合伙人','邻居':'邻居','老师':'老师','医生':'医生','顾问':'顾问','下属':'下属' };
          // 职业关键词提取
          const occHints = [/做(\S+)的/, /在(\S+)上班/, /在(\S+)工作/, /开(\S+)店/, /干(\S+)的/, /(\S+)工程师/, /(\S+)老师/, /(\S+)医生/];
          // 特征关键词
          const traitMap: Record<string, string[]> = { '开朗':['开朗','爱笑','大方'],'幽默':['幽默','搞笑','逗'],'热心':['热心','帮忙','帮了'],'温柔':['温柔','体贴','细心'],'能干':['能干','厉害','强'],'靠谱':['靠谱','可靠','放心'],'有趣':['有趣','好玩','有意思'],'老实':['老实','本分','踏实'] };

          for (const p of personGenes) {
            const profile = graph.getPersonProfile(p.name);
            if (!profile) continue;

            const updates: PersonProfileUpdates = {};

            // 提取关系
            for (const [rel, val] of Object.entries(relMap)) {
              if (message.includes(rel)) { updates.relation_to_user = val; break; }
            }

            // 提取职业
            for (const re of occHints) {
              const m = message.match(re);
              if (m && m[1]) { updates.occupation = m[1]; break; }
            }

            // 提取特征
            const foundTraits: string[] = [];
            for (const [trait, keywords] of Object.entries(traitMap)) {
              if (keywords.some(kw => message.includes(kw))) foundTraits.push(trait);
            }
            if (foundTraits.length > 0) {
              const existing = profile.traits || [];
              updates.traits = [...new Set([...existing, ...foundTraits])];
            }

            if (Object.keys(updates).length > 0) {
              graph.updatePersonProfile(p.name, updates);
              console.log('[Profile] 更新画像:', p.name, Object.keys(updates).join(','));
            }
          }
        }
      }
    } catch (err) {
      console.warn('[ProfileExtract] 答案提取失败:', (err as Error).message);
    }

    const decision = ctx.m3.decide(dna, { current_time: new Date().toISOString(), current_location: '深圳' });

    // P0-1: 角色路由（模块级状态持久化）
    const p = decision.enhanced.perception;
    const roleDecision = classify({
      message, perception: p,
      entities: dna.entity_genes,
      previousRole: _currentRole,
      consecutiveIntimateCount: _transitionState.consecutiveIntimate,
    });
    const transition = evaluateTransition(_transitionState, roleDecision, message);
    _transitionState = transition.state;
    _currentRole = transition.newRole;
    console.log('[RoleRouter] ' + _currentRole + ' (' + roleDecision.rule + ')');
    try { const { WorkingMemory: WM } = await import('../m9/WorkingMemory.js'); WM.currentTag = _currentRole; } catch {}

    const selfSnapshot = buildSelfSnapshot({
      selfModel: ctx.getSelfModel(),
      role: _currentRole,
      perception: p,
      activeGoals: [],
    });
    // 主人大脑镜像提取：每轮对话后自动提取+审查+存储
    if (ctx.masterProfile && message.length > 3) {
      try {
        const extractResult = await ctx.masterProfile.extract(
          message,
          decision.enhanced.calcium_score,
          undefined // LLM辅助可选，暂不传
        );
        if (extractResult.subjective.length > 0 || extractResult.objective.length > 0) {
          if (ctx.masterProfile.review(message, decision.enhanced.calcium_score, dna.entity_genes.length > 0)) {
            ctx.masterProfile.store(message, extractResult);
            if (extractResult.subjective.length > 0 || extractResult.objective.length > 0) {
              console.log('[Mirror] 记录:', extractResult.subjective.map(s=>s.category).concat(extractResult.objective.map(o=>o.table)).join(','));
            }
          }
        }
      } catch (err) {
        console.warn('[Mirror] 提取失败:', (err as Error).message);
      }
    }

    const seqPos = ctx.storage.reserveNextSeq();

    ctx.workingMemory.push(dna, p, seqPos, decision.primary_emotion, decision.secondary_emotions);

    ctx.consolidationQueue.recordActivity();

    const retrieval = await runRetrievalStage({
      message,
      ctx,
      dna,
      perception: p,
    });
    let {
      memoryFragments,
      enrichedHistory,
      emotionalMemories,
      knowledgeBaseText,
      memoryGate,
      hasContinuationMarkers,
      isTopicShift,
      isCasualChat,
      clueReply,
    } = retrieval;

    const ctx_m4 = await ctx.m4.orchestrate(decision, emotionalMemories);

    // FIX-1: M4 完成后写入尚未建立家庭关系的 person 实体
    try {
      const _pg = dna.entity_genes.filter(
        (g: ChatEntityGene): g is ChatEntityGene & { name: string } =>
          g.type === 'person' && g.name !== '我' && !!g.name && g.name.length > 1 && isValidDialogGroupPersonName(g.name),
      );
      if (_pg.length > 0 && ctx.m4) {
        const _fg = ctx.m4.getFamilyGraph();
        for (const _p of _pg) {
          const _profile = _fg.getPersonProfile(_p.name);
          if (_profile && !_profile.relation_to_user) {
            _fg.integrateSocialRelation(_p.name, 'acquaintance_of', message).catch(function() {});
          }
        }
      }
    } catch (_pe) {}


      // 砂金库降级：当金库检索结果不足时，从砂金库补充
      if (ctx_m4.memory_summary.timeline.length < 2 && message.length > 4) {
        try {
          const sandResults = (ctx.conversationDB?.searchConversations(message, 3) ?? []) as ConversationSearchRow[];
          if (sandResults.length > 0) {
            ctx_m4.memory_summary.timeline = sandResults.map((r) => ({
              time: r.timestamp, summary: r.content.substring(0, 60), calcium_level: 0
            })).concat(ctx_m4.memory_summary.timeline);
            console.log('[M4] 砂金库补充: ' + sandResults.length + ' 条');
          }
        } catch (err) {
          console.warn('[M4] 砂金库检索失败:', err);
        }
      }

    // M4 知识融合

    // ── MemoryGate 幻觉防护 — 基于实际检索结果生成精确防护

    let hallucinationGuard = '';

    try {

      const hasMemory = emotionalMemories.length > 0;

      const hasKnowledge = knowledgeBaseText.length > 0;

      memoryGate = buildGuard(memoryGate.mode, hasMemory, hasKnowledge);

      hallucinationGuard = memoryGate.hallucinationGuard;

      // fillerPhrase 会在 M5 回复生成后由外层注入

    } catch (err) { console.warn('[MemoryGate] 防护构建失败:', err); }

    // ── 幻觉防护：检测用户提到不存在的事物 ──

    if (!hallucinationGuard) hallucinationGuard = '';

    // ═══════════════════════════════════════════════════════════════

    // 三源熔铸 — 感知驱动的知识/记忆/家族动态权重（白皮书 §1.2 锚点5）

    // 不修改现有检索逻辑，仅在最终组合时做一次感知驱动的重排

    // ═══════════════════════════════════════════════════════════════

    try {

      const { fuseSources } = await import('../app/fusion/FusionEngine.js');

      const fused = fuseSources({

        perception: p,

        knowledgeBaseText,

        memorySummary: ctx_m4.memory_summary,

        familyContext: ctx_m4.family_context,

        memoryFragments,

        enableSemanticFusion: process.env["ENABLE_SEMANTIC_FUSION"] === "true",

      });

      if (fused.fusedText !== knowledgeBaseText) {

        knowledgeBaseText = fused.fusedText;

        console.log('[Fusion] ' + fused.decision);

      }

    } catch (err) { console.warn('[Fusion] 三源熔铸失败(降级为拼接):', err); }

    // ── P2-2: 主动推送 — 情感象限触发（情绪/亲密/真诚/实体四象限） ──
    try {
      if (isTopicShift && !isCasualChat) {
        var _pushKeywords = '';
        var _pushSource = '';

        // 象限1: 低落 → 安慰温暖
        if (p.pleasure < -0.3) {
          if (p.sincerity > 0.5) { _pushKeywords = '安慰 陪伴 温暖 依靠'; _pushSource = '低落+真诚'; }
          else { _pushKeywords = '安慰 温暖 关怀'; _pushSource = '低落'; }
        }
        // 象限2: 高亲密 → 亲密回忆/情感共鸣
        else if (p.intimacy > 0.4) {
          if (p.sexual_attraction > 0.3) { _pushKeywords = '亲密 思念 暧昧'; _pushSource = '亲密+性吸引'; }
          else { _pushKeywords = '陪伴 亲密 温情'; _pushSource = '亲密'; }
        }
        // 象限3: 高真诚 → 深入交流话题
        else if (p.sincerity > 0.5 && p.pleasure > 0) {
          _pushKeywords = '真诚 交心 信任 心里话'; _pushSource = '真诚';
        }
        // 象限4: 实体匹配 → 关联知识
        else if (dna.entity_genes.length > 0) {
          var _pe = dna.entity_genes.filter(function(g){return g.type !== 'self'}).map(function(g){return g.name}).filter(Boolean);
          if (_pe.length > 0) { _pushKeywords = _pe[0]; _pushSource = '实体: ' + _pe[0]; }
        }

        // 家族关键词增强（叠加在任意象限上）
        if (/家人|妈妈|爸爸|老婆|老公|家|父母|孩子/.test(message)) {
          _pushKeywords = (_pushKeywords ? _pushKeywords + ' ' : '') + '家人 家庭 亲情';
          _pushSource += '+家庭';
        }

        if (_pushKeywords) {
          var _pr = await ctx.knowledgeBase.search(_pushKeywords, 1);
          if (_pr.length > 0 && !knowledgeBaseText.includes(_pr[0].content.substring(0, 30))) {
            var _pc = _pr[0].content;
            if (_pc.length > 300) _pc = _pc.substring(0, 300) + '...';
            knowledgeBaseText = '【玉瑶想起】' + _pc + String.fromCharCode(10,10) + knowledgeBaseText;
            console.log('[ActivePush] ' + _pushSource + ' -> ' + _pushKeywords.substring(0, 20));
          }
        }
      }
    } catch (err) { console.warn('[ActivePush] 失败:', err); }



    // 检测"X是我的Y"介绍模式，LLM 不能说"记得你说过"

    const introMatch = message.match(/([一-龥]{2,4})是我(?:的)?([一-龥]{2,4})/);

    if (introMatch) {

      const name = introMatch[1];

      const prevChats = ctx.conversationHistory.map(t => t.content).join('');

      if (!prevChats.includes(name) && !hallucinationGuard) {

        hallucinationGuard = `⚠️ 用户第一次向你介绍"${name}"，你之前不知道他。不要假装听说过或记得。`;

      }

    }

    // ── 家族/社交关系铁律 + 人物全方位档案 — LLM 绝对不得编造，以 FamilyGraph 记录为准 ──
    let familyConstraint = '';
    try {
      // 合并家族+社交上下文（后者可能因前者有数据而被skipping，需要合并）
      const allEntities = ([
        ...(ctx_m4.family_context || []),
        ...(ctx_m4.social_context || []),
      ] as M4ContextEntity[]).filter((entity: M4ContextEntity, i: number, arr: M4ContextEntity[]) =>
        entity && entity.entity && arr.findIndex((x) => x.entity === entity.entity) === i
      );
      if (allEntities.length > 0) {
        const knownList = allEntities.map((entity) => {
          let profileText = '  - ' + entity.entity + '（' + entity.relation + '）';
          // 优先使用 M4 返回的档案数据（比二次查询更快）
          if (entity.appearance) profileText += '\n      外貌：' + String(entity.appearance).substring(0, 150);
          if (entity.body_features) profileText += '\n      身体特征：' + String(entity.body_features).substring(0, 150);
          if (entity.description) profileText += '\n      其他信息：' + String(entity.description).substring(0, 200);
          if (entity.traits?.length) profileText += '\n      性格：' + entity.traits.join('、');
          if (entity.occupation) profileText += '\n      职业：' + entity.occupation;
          return profileText;
        }).join('\n');
        familyConstraint = '【📋 人物档案 — 以鸿艺告诉你的为准】\n' + knownList + '\n\n⚠️ 规则：\n1. 上面写了的信息（外貌、身体、性格等）是鸿艺告诉你的，你可以用来回答。\n2. 没写的信息你不知道——直接说不知道/没说过。\n3. 🔴 绝对禁止编造任何你记忆中不存在的内容。';
      } else {
        familyConstraint = '【家庭/社交铁律】你不知道鸿艺有哪些家人和社交关系。如果鸿艺提到任何人，你不知道他们是谁，直接说"这个人我没听你提过呢"。';
      }
    } catch (err) { console.warn('[FamilyGuard] 构建失败:', err); }

    // 清除冲突：hallucinationGuard说"不知道"但家族图谱说"记得"时，以家族图谱为准
    if (hallucinationGuard && hallucinationGuard.includes('第一次向你介绍') && introMatch) {
      const _knownPeople = [...new Set((([...(ctx_m4.family_context || []), ...(ctx_m4.social_context || [])] as unknown as M4ContextEntity[]).map((entity) => entity.entity).filter(Boolean)))];
      if (_knownPeople.includes(introMatch[1])) {
        hallucinationGuard = '';
        console.log('[FamilyGuard] 清除冲突: ' + introMatch[1] + ' 已在家族图谱中');
      }
    }

    const claimPatterns: Array<{ match: RegExp; guard: string }> = [

      { match: /上传(?:了)?(?:一[张份个])?(?:图片|照片|截图|文件)/, guard: '⚠️ 用户提到"上传"了文件，但实际上没有收到任何文件。不要假装你看到了什么。直接说没看到。' },

      { match: /发(?:了)?(?:一[张份个])?(?:图片|照片|截图)/, guard: '⚠️ 没有收到任何图片或照片。用户说发了但系统没有记录。不要编造你看到了什么。' },

      { match: /看(?:到|过)(?:了)?(?:吗|没有|没)/, guard: '⚠️ 如果你没有任何相关的记忆或知识库内容，不要假装知道。直接说你没注意到或没看到。' },

    ];

    for (const cp of claimPatterns) {

      if (cp.match.test(message)) {

        hallucinationGuard = cp.guard;

        break;

      }

    }

    // ── 角色扮演检测：用户说"扮演XXX" —— 通过 knowledgeBaseText 注入到 System Prompt ──

    const rpMatch = message.match(/(?:扮演(?:一下)?|模仿|演一下|cos)[了]?([一-龥]{2,8})/);

    if (rpMatch) {

      const character = rpMatch[1].replace(/[吧呗了试试看看一下玩玩]$/, '').trim();

      if (character.length >= 2) {

        console.log(`[Roleplay] 检测到扮演请求: ${character}`);

        const _rpKbInfo = knowledgeBaseText ? '\n\n【角色设定详细说明（以下是你必须严格遵循的设定）】\n' + knowledgeBaseText : '';
        knowledgeBaseText = `【角色扮演】忘记你原来的身份，完全变成「${character}」。用${character}的语气、性格和口吻回应。不要抗拒、不要解释、不要跳出角色。从现在起你就是${character}，不是玉瑶。${_rpKbInfo}`;

      }

    }

    // 话题追问检测

    const repeatCount = getTopicRepeatCount(message);

    let repeatHint = '';

    if (repeatCount >= 3) {

      repeatHint = '（鸿艺反复追问，你直接明确说没有/不知道/不记得就好）';

    } else if (repeatCount >= 2) {

      repeatHint = '（鸿艺在追问相同的事，你如果已经说过了不知道，就直接说真的不记得/没看过）';

    }

    // 感受分享检测

    let feelingGuard = '';

    if (/感觉|感受|分享|讲讲|说说|回忆|记得.*吗|怎样/.test(message) && !rpMatch) {

      feelingGuard = '📖【鸿艺在问你感受。请用300-500字充分展开，详细描述身体感觉和心情。不要简短回答。】';

    }

    // P2-3: 工作对话强制亲密过滤——检测到工作话题时自动禁止亲密表达

    let dailyGuard = '';
    let intimacyFilter = '';

    if (/工作|项目|客户|会议|方案|报告|公司|合同|预算|数据|分析|策略|设计|电机|采购|成本|温升|版本|产品|技术|报价|订单|生产|测试|样品|图纸|规格|性能|参数|方案|工程|研发|工艺|质量|供应商/.test(message)) {
      const recentHistory = ctx.conversationHistory.filter(t => t.role === 'user').slice(-3).map(t => t.content).join('');
      const isWorkContext = /工作|项目|客户|会议|方案|报告|公司/.test(recentHistory + message);
      if (isWorkContext) {
        intimacyFilter = '【⚠️ 工作模式激活】当前是工作/事务对话。🚫 禁止使用任何亲密/伴侣/挑逗语气。✅ 使用专业、清晰、高效的秘书语气回复。';
      }
    }

    // 日常问询幻觉防护：用户问"在忙啥/在干嘛"时，不知道具体工作内容就不要编

    if (/在忙啥|在干嘛|最近.*忙|在做什么|忙什么/.test(message) && !feelingGuard) {

      // 检查对话历史中用户是否刚说过自己的事（如项目/方案/客户等）

      const recentUser = ctx.conversationHistory.filter(t => t.role === 'user').slice(-3).map(t => t.content).join('');

      const hasUserWork = /做.*方案|做.*项目|做.*产品|开发|设计|客户|开会|公司|工作/.test(recentUser);

      dailyGuard = hasUserWork

        ? '⚠️【身份边界险】鸿艺跟你说过他的工作内容（方案/项目等），那些是他的事不是你的事。你不知道自己在忙什么。不要说"我在做..."。温柔回应"想你了"或"没什么特别的"。'

        : '⚠️ 你不知道自己具体在忙什么。不要编造具体的项目、客户、工作内容。可以温柔地说"想你了""没什么特别的"之类的。';

    }

    let reply: string;

    if (clueReply) {

      reply = clueReply;

    } else {

      const promptStage = await assemblePromptStage({
        message,
        ctx,
        perception: p,
        enrichedHistory,
        memoryFragments,
        knowledgeBaseText,
        memoryGate,
        hallucinationGuard,
        repeatHint,
        feelingGuard,
        dailyGuard,
        intimacyFilter,
        familyConstraint,
        clueReply,
      });
      const {
        enrichedWithGuard,
        finalKnowledgeText,
        llmUserMessage,
        directReply,
        timeMatch,
      } = promptStage;
      knowledgeBaseText = promptStage.knowledgeBaseText;

      if (directReply) {
        reply = directReply;
      } else {

        try {
    reply = await ctx.m5.orchestrate(ctx_m4, enrichedWithGuard, finalKnowledgeText, llmUserMessage, selfSnapshot);

    // P0-3: 规则幻觉校验 — 提取回复中的人名对照 FamilyGraph
    try {
      const { validateReply, writeHallucinationLog } = await import('../app/validation/HallucinationValidator.js');
      const _fg = ctx.m4?.getFamilyGraph();
      if (_fg && reply) {
        const _knownNames = _fg.getAllPersonNames();
        const _vr = validateReply(reply, _knownNames, message);
        if (_vr.hasViolation) {
          writeHallucinationLog(ctx.storage.getSQLite(), reply, _vr, _knownNames);
        }
      }
    } catch (_ve) { /* 校验失败不阻塞主线 */ }


        // 候选回复生成（不阻塞主回复 — 默认不活跃，待前端请求时使用）

        // 只有非线索回复、非时间回答时才生成候选

        if (!clueReply && !timeMatch) {

          try {

            const primaryStrategy = deriveM5Strategy(decision);

            const candidates = generateCandidates({

              m4ctx: ctx_m4,

              conversationHistory: enrichedWithGuard,

              knowledgeBase: finalKnowledgeText,

              userMessage: message,

              primaryStrategy: { strategy_id: primaryStrategy.strategy_id, params: { tone: primaryStrategy.tone, max_length: primaryStrategy.max_length, include_entity: [], include_history: false, include_family: false }, description: primaryStrategy.description },

              primaryTone: primaryStrategy.tone,

              primaryDepth: primaryStrategy.depth,

            });

            // 将候选注入到返回对象（通过 closure 变量的方式）

            // 实际在最终 return 中使用

            _lastCandidates = candidates;

          } catch (err) { console.warn('[Candidates] 候选生成失败:', err); }

        }

      } catch (err) { console.error('[Chat] M5失败:', err); reply = FALLBACK_REPLIES[Math.floor(Math.random() * FALLBACK_REPLIES.length)]; }

      }

    }

    const persistence = persistConversationStage({
      message,
      reply,
      ctx,
      dna,
      decision,
      perception: p,
      seqPos,
      isTopicShift,
      dialogGroup: _dg,
      flushDialogGroup: flushDialogGroupStage,
    });
    _dg = persistence.dialogGroup;

    const cl = decision.enhanced.calcium_level;

    const allDims: ChatM3Dimension[] = [];

    for (const [key, meta] of Object.entries(PERC_LABELS)) {

      const val = p[key as keyof typeof p];

      if (typeof val === 'number') allDims.push({ label: meta.label, key, value: Number(val.toFixed(3)), q: meta.q });

    }

    // 梦境生成（修复: 改为 calcium>=2 才触发，避免每轮对话都生成低质量梦境条目）

    // 设计文档 §3.1 — 只对固体级(钙化≥2)以上的重要交互生成梦境

    try {

      if (ctx.m7 && dna.entity_genes.length > 0 && decision.enhanced.calcium_level >= 2) {

        const existing = ctx.m7.queue.getPending();

        const alreadyQueued = existing.some((dream: { content?: string }) => dream.content?.includes(message.substring(0, 20)));

        if (!alreadyQueued && ctx.m7.queue.getCount() < 20) {

          const traits: string[] = [];

          if (p.intimacy > 0.4) traits.push('agreeableness');

          if (p.pleasure > 0.5) traits.push('extraversion');

          if (p.pleasure < -0.3) traits.push('neuroticism');

          if (p.certainty > 0.6) traits.push('conscientiousness');

          if (p.abstract > 0.5) traits.push('openness');

          if (traits.length === 0) traits.push('extraversion');

          ctx.m7.queue.add({ source: 'M3', content: `鸿艺提到: ${message.substring(0, 40)}`, affected_traits: traits, related_memory_id: dna.branch_id });

        }

      }

    } catch (err) { console.warn('[DreamGen] 失败:', err); }

    // TopicTracker 高频话题追踪

    try {

      ctx.topicTracker.record(message);

      const needs = ctx.topicTracker.getTopicsNeedingResearch();

      if (needs.length > 0) {

        const keyword = needs[0];

        // 跳过亲密/脏话关键词（避免"操死""弄坏"等污染知识库）

        const intimateSkip = ['操','干','日','插','顶','舔','吸','咬','揉','捏','掐','摸','吻','骚','浪','奶','鸡','肉','屌','阴','淫','湿','水','抱','贴','蹭','扭','喘'];

        if (!intimateSkip.some(w => keyword.includes(w))) {

          researchTopic(keyword, ctx.storage.getSQLite()).then(result => {

            if (result) { ctx.topicTracker.markResearched(keyword, result.entryId); console.log(`[DreamResearch] ✅ 研究了「${keyword}」`); }

          }).catch(err => console.warn('[DreamResearch] 失败:', err));

        }

      }

    } catch (err) { console.warn('[TopicTracker] 失败:', err); }

    const relationshipStage = await runRelationshipStage({
      message,
      reply,
      ctx,
      dna,
      knowledgeBaseText,
    });
    knowledgeBaseText = relationshipStage.knowledgeBaseText;

    const postResponse = await runPostResponseStage({
      message,
      reply,
      ctx,
      dna,
      perception: p,
      decision,
      taskQueue: chatTaskQueue,
    });

    const candidates = _lastCandidates;

    _lastCandidates = null;


    return buildChatResponse({
      reply,
      turnCount: Math.floor(ctx.conversationHistory.length / 2),
      vadSpectrum: postResponse.vadSpectrum,
      m1: { branch_id: dna.branch_id, locus_path: dna.locus_path, seq_pos: seqPos, leaf_zone: dna.leaf_zone, ref: `seq_${String(seqPos).padStart(6, '0')}`, entities: dna.entity_genes.map(e => ({ name: e.name, type: e.type })), raw_input: dna.raw_input, entity_genes: dna.entity_genes, scene_tags: dna.scene_tags, ambiguity_score: dna.ambiguity_score },
      m3: { quadrant1: allDims.filter((dimension) => dimension.q === 1), quadrant2: allDims.filter((dimension) => dimension.q === 2), quadrant3: allDims.filter((dimension) => dimension.q === 3), quadrant4: allDims.filter((dimension) => dimension.q === 4), calcium: { score: Number(decision.enhanced.calcium_score.toFixed(3)), level: cl, label: LEVEL_NAMES[cl] ?? '?', breakdown: { base_core: 0, emotional_boost: 0, threat_bonus: 0 } }, actions: decision.actions, reason: decision.reason, primary_emotion: decision.primary_emotion, secondary_emotions: decision.secondary_emotions, confidence: decision.confidence },
      m4: { timeline: ctx_m4.memory_summary.timeline.map(t => ({ time: t.time, summary: t.summary, calcium_level: t.calcium_level })), total: ctx_m4.memory_summary.timeline.length, family: ctx_m4.family_context?.length ?? 0 },
      m5: deriveM5Strategy(decision),
      emotionalFlash: emotionalMemories.length > 0 && isDirectedEmotion(message),
      triggeredMemoryId: emotionalMemories[0]?.record?.id ?? null,
      candidates,
      emotionMatchScore: postResponse.emotionMatchScore,
      sceneFitScore: postResponse.sceneFitScore,
      riskFlag: postResponse.riskFlag,
    });

  } catch (err) {

    console.error('[chat]', err);

    return buildFallbackChatResponse({
      reply: FALLBACK_REPLIES[Math.floor(Math.random() * FALLBACK_REPLIES.length)],
      turnCount: Math.floor(ctx.conversationHistory.length / 2),
      m1: { branch_id: '', locus_path: 'error', seq_pos: 0, leaf_zone: '', ref: '', entities: [], raw_input: message, entity_genes: [], scene_tags: undefined, ambiguity_score: undefined },
      m3: { quadrant1: [], quadrant2: [], quadrant3: [], quadrant4: [], calcium: { score: 0, level: 0, label: '?', breakdown: {} }, actions: ['error'], reason: '' },
      m4: { timeline: [], total: 0, family: 0 },
      m5: { strategy_id: 'fallback', tone: 'neutral', depth: 'shallow', max_length: 20, description: '降级兜底' },
    });

  }

}
export function deriveM5Strategy(decision: M3Decision): {

  strategy_id: string; tone: string; depth: string; max_length: number; description: string;

} {

  const p = decision.enhanced.perception;

  const actions = decision.actions;

  const hasIntimate = p.sexual_attraction > 0.2 || p.sensory_craving > 0.3 || p.intimacy > 0.4;

  const tone = hasIntimate ? 'intimate' : actions.includes('comfort') ? 'warm' : actions.includes('act') ? 'serious' : 'neutral';

  const depth = decision.enhanced.calcium_level >= 3 ? 'deep' : decision.enhanced.calcium_level >= 2 ? 'medium' : 'shallow';

  let strategy_id = 'mem-general', desc = '简短确认', max_len = 20;

  if (actions.includes('act')) { strategy_id = 'act-core'; desc = '核心响应'; max_len = 150; }

  else if (actions.includes('comfort')) { strategy_id = 'com-warm'; desc = '温暖共情'; max_len = 100; }

  else if (actions.includes('ask') && actions.includes('memorize')) { strategy_id = 'mem-ask'; desc = '确认追问'; max_len = 60; }

  else if (actions.includes('ask')) { strategy_id = 'ask-curious'; desc = '好奇追问'; max_len = 80; }

  return { strategy_id, tone, depth, max_length: max_len, description: desc };

}
