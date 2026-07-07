import { buildDossierFromFlat } from './FamilyGraphProfileHelpers.js';
import {
  extractAppearance,
  extractBirthYearFromAge,
  extractInterestCandidates,
  extractNewTraits,
  extractOccupation,
  extractPendingProfileItems,
  extractPhoneNumber,
  extractRelationNote,
} from './FamilyGraphProfileExtractionHelpers.js';
import {
  ensureStructuredFamilyNetwork,
  extractFamilyMembersFromText,
  mergeFamilyNetworkMembers,
} from './FamilyNetworkParser.js';
import {
  appendMemoryAnchor,
  migrateProfileToDossier,
  removeExpiredPendingItems,
} from './FamilyGraphProfileMutationHelpers.js';
import type { FamilyNodeRow } from './FamilyGraphQueryHelpers.js';
import type { PersonDossier, PersonProfile } from './FamilyGraphProfileHelpers.js';

export type PendingItemInput = {
  field: string;
  value: string;
  source: string;
};

export interface ProfileOrchestrationContext {
  findFirstPersonNode(personName: string): FamilyNodeRow | null;
  findPersonNodes(): FamilyNodeRow[];
  writeNodeProperties(nodeId: string, properties: unknown, updatedAt: string): void;
  markDirty(immediate?: boolean): void;
  getPersonProfile(personName: string): PersonProfile | null;
  getFullProfile(personName: string): PersonDossier | null;
  updatePersonProfile(personName: string, updates: Partial<PersonProfile>): Promise<void>;
  addPendingItems(personName: string, items: PendingItemInput[]): Promise<void>;
}

export async function addMemoryAnchorWithContext(
  ctx: ProfileOrchestrationContext,
  personName: string,
  diamondId: string,
): Promise<void> {
  const node = ctx.findFirstPersonNode(personName);
  if (!node) return;

  const result = appendMemoryAnchor(node.properties, diamondId);
  if (!result.changed) return;
  const updatedAt = new Date().toISOString();
  ctx.writeNodeProperties(node.id, result.properties, updatedAt);
  ctx.markDirty(true);
}

export async function migrateProfilesToDossierWithContext(
  ctx: ProfileOrchestrationContext,
): Promise<{ total: number; migrated: number; errors: number }> {
  const persons = ctx.findPersonNodes();
  let migrated = 0;
  let errors = 0;
  for (const node of persons) {
    try {
      const result = migrateProfileToDossier(node.name, node.properties);
      if (!result.changed) continue;
      ctx.writeNodeProperties(node.id, result.properties, new Date().toISOString());
      migrated++;
    } catch {
      errors++;
    }
  }
  if (migrated > 0) {
    ctx.markDirty(true);
    console.log(`[FamilyGraph] dossier 迁移: ${migrated} 人升级, ${errors} 错误`);
  }
  return { total: persons.length, migrated, errors };
}

export function cleanExpiredPendingItemsWithContext(ctx: ProfileOrchestrationContext): number {
  const cutoff = new Date(Date.now() - 30 * 86400000).toISOString();
  const persons = ctx.findPersonNodes();
  let total = 0;
  for (const node of persons) {
    try {
      const result = removeExpiredPendingItems(node.properties, cutoff);
      if (result.removedCount <= 0) continue;
      total += result.removedCount;
      ctx.writeNodeProperties(node.id, result.properties, new Date().toISOString());
    } catch {
      // skip bad row
    }
  }
  if (total > 0) {
    ctx.markDirty();
    console.log(`[FamilyGraph] 清理 ${total} 条过期 pending`);
  }
  return total;
}

export async function extractProfileFromTextWithContext(
  ctx: ProfileOrchestrationContext,
  personName: string,
  conversationText: string,
): Promise<number> {
  const profile = ctx.getPersonProfile(personName);
  if (!profile || !conversationText) return 0;

  let extracted = 0;
  const sourcePreview = conversationText.substring(0, 80);
  const profileUpdates: Partial<PersonProfile> = {};
  const pendingItems: PendingItemInput[] = [];

  const queuePendingItem = (field: string, value: string): void => {
    pendingItems.push({ field, value, source: sourcePreview });
  };

  const occupation = extractOccupation(conversationText, personName);
  if (occupation && !profile.occupation) {
    profileUpdates.occupation = occupation;
    extracted++;
  }

  const newTraits = extractNewTraits(conversationText, profile.traits || []);
  if (newTraits.length > 0) {
    profileUpdates.traits = [...(profile.traits || []), ...newTraits];
    extracted += newTraits.length;
  }

  const note = extractRelationNote(conversationText, personName);
  if (note) {
    if (!profile.relation_to_user) {
      profileUpdates.relation_to_user = note;
      extracted++;
    } else if (profile.relation_to_user !== note) {
      queuePendingItem('relationMap.relationToUser', note);
      extracted++;
    }
  }

  const interests = extractInterestCandidates(conversationText, profile.interests || []);
  if (interests.length > 0) {
    profileUpdates.interests = [...(profile.interests || []), ...interests];
    extracted += interests.length;
  }

  const desc = extractAppearance(conversationText, personName);
  if (desc) {
    if (!profile.appearance && !profile.dossier?.imageTraits?.looks) {
      profileUpdates.appearance = desc;
      extracted++;
    } else if (profile.appearance && profile.appearance !== desc) {
      queuePendingItem('appearance', desc);
      extracted++;
    }
  }

  const phone = extractPhoneNumber(conversationText);
  if (phone && profile.dossier?.contact?.phone !== phone) {
    const dossier = profileUpdates.dossier ?? ctx.getFullProfile(personName) ?? buildDossierFromFlat(profile, {});
    dossier.contact.phone = phone;
    profileUpdates.dossier = dossier;
    extracted++;
  }

  const wechatMatch = conversationText.match(/(?:微信|WeChat|wx)(?:\s*[:：]?\s*)([a-zA-Z0-9_]{4,30})/);
  if (wechatMatch) {
    queuePendingItem('contact.wechat', wechatMatch[1]);
    extracted++;
  }

  const birthYear = extractBirthYearFromAge(conversationText, new Date().getFullYear());
  if (birthYear !== null) {
    queuePendingItem('basicInfo.birthYear', String(birthYear));
    extracted++;
  }

  const familyMembers = extractFamilyMembersFromText(conversationText, personName);
  if (familyMembers.length > 0) {
    const dossier = profileUpdates.dossier ?? ctx.getFullProfile(personName) ?? buildDossierFromFlat(profile, {});
    const familyNetwork = ensureStructuredFamilyNetwork(dossier.familyNetwork);
    familyNetwork.extendedMembers = mergeFamilyNetworkMembers(familyNetwork.extendedMembers, familyMembers);

    const rawFragments = familyMembers.map((member) => `${member.relation}${member.name}`);
    const existingExtended = familyNetwork.extended ? familyNetwork.extended.split(/[、，,；;]/).map((item) => item.trim()).filter(Boolean) : [];
    for (const fragment of rawFragments) {
      if (!existingExtended.includes(fragment)) existingExtended.push(fragment);
    }
    familyNetwork.extended = existingExtended.length > 0 ? existingExtended.join('、') : familyNetwork.extended;
    dossier.familyNetwork = familyNetwork;
    profileUpdates.dossier = dossier;
    extracted += familyMembers.length;
  }

  for (const pending of extractPendingProfileItems(conversationText, personName)) {
    queuePendingItem(pending.field, pending.value);
    extracted++;
  }

  if (Object.keys(profileUpdates).length > 0) {
    await ctx.updatePersonProfile(personName, profileUpdates);
  }
  if (pendingItems.length > 0) {
    await ctx.addPendingItems(personName, pendingItems);
  }

  return extracted;
}
