// M6 PreferenceManager — 偏好增删改 + 强度衰减
// Ref: docs/M6-design-v1.md §3.2

import type { Preference, MutationProvenance } from './types/index.js';
import { SelfModelManager } from './SelfModelManager.js';

export class PreferenceManager {
  private manager: SelfModelManager;

  constructor(manager: SelfModelManager) {
    this.manager = manager;
  }

  /** 记录提及，自动新增/强化（仅偏好句式才记入偏好） */
  recordMention(name: string, e1Pleasure: number, sourceMessage?: string): void {
    const prefs = this.manager.getPreferences();
    const existing = prefs.find(p => p.name === name);
    const now = new Date().toISOString();
    const provenance: MutationProvenance = {
      source: 'conversation',
      recorded_at: now,
      source_message: sourceMessage,
      trigger_event: sourceMessage?.substring(0, 120),
      confidence: this.estimateConfidence(e1Pleasure, sourceMessage),
    };

    // 检测是否为偏好句式（"我喜欢XX""我讨厌XX"等），非偏好句式只计数不记偏好
    const isPositiveExpression = sourceMessage
      ? /我喜欢|我超爱|我最爱|我最喜欢|我爱/.test(sourceMessage)
      : false;
    const isNegativeExpression = sourceMessage
      ? /我讨厌|我不喜欢|我受不了|我恐[惧怕]|我恨/.test(sourceMessage)
      : false;
    const isStrongNegativeExpression = sourceMessage
      ? /我讨厌|我受不了|我恐[惧怕]|我恨/.test(sourceMessage)
      : false;
    const isPreferenceExpression = isPositiveExpression || isNegativeExpression;

    if (existing) {
      existing.mentionCount++;
      existing.lastMentioned = now;
      // 仅偏好句式才增减强度
      if (isPositiveExpression && e1Pleasure > 0.5) {
        existing.strength = Math.min(1, existing.strength + 0.1);
        existing.type = 'like';
        existing.last_provenance = provenance;
      } else if (isNegativeExpression && e1Pleasure < -0.3) {
        if (existing.type === 'like' && existing.strength >= 0.5 && !isStrongNegativeExpression) {
          this.manager.quarantinePreferenceMutation({
            name,
            attempted_type: 'dislike',
            reason: 'conflicts_with_existing_like_without_strong_evidence',
            created_at: now,
            source_message: sourceMessage,
            e1_pleasure: e1Pleasure,
            existing_type: existing.type,
            existing_strength: existing.strength,
            provenance,
          });
          this.manager.addPreference(existing, { reason: 'mention_count_updated_after_quarantine', provenance: existing.last_provenance });
          return;
        }
        existing.strength = Math.min(1, existing.strength + 0.1);
        existing.type = 'dislike';
        existing.last_provenance = provenance;
      }
      this.manager.addPreference(existing, { reason: 'preference_mention_update', provenance: existing.last_provenance });
      return;
    }

    // 新建偏好：仅偏好句式才创建，普通提及不建
    if (!isPreferenceExpression) return;

    if (isNegativeExpression && (!isStrongNegativeExpression || e1Pleasure > -0.5)) {
      this.manager.quarantinePreferenceMutation({
        name,
        attempted_type: 'dislike',
        reason: 'dislike_requires_stronger_evidence',
        created_at: now,
        source_message: sourceMessage,
        e1_pleasure: e1Pleasure,
        provenance,
      });
      return;
    }

    const type = e1Pleasure > 0 ? 'like' : 'dislike';
    const pref: Preference = {
      name, type, strength: 0.5, mentionCount: 1,
      lastMentioned: now, source_entities: [], last_provenance: provenance,
    };
    this.manager.addPreference(pref, { reason: 'new_preference_from_conversation', provenance });
  }

  /** 偏好强度衰减（30天未提及 → 衰减20%） */
  applyDecay(): void {
    const now = Date.now();
    const prefs = this.manager.getPreferences();
    for (const p of prefs) {
      const daysSince = (now - new Date(p.lastMentioned).getTime()) / (1000 * 86400);
      if (daysSince >= 30) {
        p.strength *= 0.8;
        if (p.strength < 0.1) {
          this.manager.removePreference(p.name);
          continue;
        }
        this.manager.addPreference(p, {
          reason: 'preference_decay',
          provenance: { source: 'decay', recorded_at: new Date().toISOString(), confidence: 1 },
        });
      }
    }
  }

  /** 获取活跃偏好（强度≥0.1） */
  getActive(): Preference[] {
    return this.manager.getPreferences().filter(p => p.strength >= 0.1);
  }

  private estimateConfidence(e1Pleasure: number, sourceMessage?: string): number {
    let confidence = Math.min(1, Math.abs(e1Pleasure));
    if (sourceMessage && /我最喜欢|我最爱|我讨厌|我受不了|我恨/.test(sourceMessage)) confidence += 0.2;
    return Math.min(1, Number(confidence.toFixed(2)));
  }
}
