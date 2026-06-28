import { describe, expect, it } from 'vitest';
import { executePostProcess } from '../post-process.js';
import { assemblePromptStage } from '../prompt-stage.js';
import { flushDialogGroupStage, isValidDialogGroupPersonName } from '../dialog-group-stage.js';
import { persistConversationStage } from '../persistence-stage.js';
import { runPostResponseStage } from '../post-response-stage.js';
import { buildChatResponse, buildFallbackChatResponse } from '../response-stage.js';
import { runRelationshipStage } from '../relationship-stage.js';
import { runRetrievalStage } from '../retrieval-stage.js';

describe('[Chat守卫] stage 导出完整性', () => {
  it('保留 retrieval/prompt/persistence/relationship/post-response/dialog-group/response 阶段入口', () => {
    expect(typeof runRetrievalStage).toBe('function');
    expect(typeof assemblePromptStage).toBe('function');
    expect(typeof persistConversationStage).toBe('function');
    expect(typeof runRelationshipStage).toBe('function');
    expect(typeof runPostResponseStage).toBe('function');
    expect(typeof executePostProcess).toBe('function');
    expect(typeof flushDialogGroupStage).toBe('function');
    expect(typeof buildChatResponse).toBe('function');
    expect(typeof buildFallbackChatResponse).toBe('function');
  });

  it('保留对话组人物名过滤辅助函数', () => {
    expect(isValidDialogGroupPersonName('小雅')).toBe(true);
    expect(isValidDialogGroupPersonName('工作')).toBe(false);
    expect(isValidDialogGroupPersonName('abc')).toBe(false);
  });
});
