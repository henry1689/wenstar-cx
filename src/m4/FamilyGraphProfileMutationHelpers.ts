import {
  buildDossierFromFlat,
  calcProfileCompleteness,
  PROFILE_CONFLICT_PAIRS,
} from './FamilyGraphProfileHelpers.js';
import { ensureStructuredFamilyNetwork } from './FamilyNetworkParser.js';
import type {
  PendingItem,
  PersonDossier,
  PersonProfile,
  PersonProfileConflict,
} from './FamilyGraphProfileHelpers.js';

type PendingItemInput = Pick<PendingItem, 'field' | 'value' | 'source'>;

export function readPersonProfile(
  personName: string,
  rawProperties?: string | null,
): PersonProfile {
  const props: Partial<PersonProfile> = rawProperties ? JSON.parse(rawProperties) as Partial<PersonProfile> : {};
  return {
    name: personName,
    relation_to_user: '',
    last_mentioned: '',
    mention_count: 0,
    ...props,
  };
}

export function mergePersonProfileUpdate(
  personName: string,
  rawProperties: string | null | undefined,
  updates: Partial<PersonProfile>,
  nowIso: string,
): PersonProfile {
  const existing = readPersonProfile(personName, rawProperties);
  const merged: PersonProfile = {
    ...existing,
    ...updates,
    name: personName,
    relation_to_user: updates.relation_to_user ?? (existing.relation_to_user || ''),
    last_mentioned: nowIso,
    mention_count: (existing.mention_count || 0) + 1,
  };
  merged.mention_count = (existing.mention_count || 0) + 1;

  const conflictFields: Array<'appearance' | 'body_features' | 'description' | 'occupation'> = [
    'appearance',
    'body_features',
    'description',
    'occupation',
  ];
  const existingConflicts: PersonProfileConflict[] = existing.conflicts ? [...existing.conflicts] : [];
  for (const field of conflictFields) {
    const oldVal = existing[field] || '';
    const newVal = updates[field] || '';
    if (!oldVal || !newVal || oldVal === newVal) continue;
    const hasConflict = PROFILE_CONFLICT_PAIRS.some(([a, b]) => a.test(oldVal) && b.test(newVal));
    if (!hasConflict) continue;
    existingConflicts.push({ field, oldValue: oldVal, newValue: newVal, timestamp: nowIso });
    merged[field] = oldVal;
    merged.conflicts = existingConflicts;
    merged.conflict = true;
  }

  if (!merged.dossier) {
    merged.dossier = buildDossierFromFlat(merged, existing);
  }
  if (merged.dossier.familyNetwork) {
    merged.dossier.familyNetwork = ensureStructuredFamilyNetwork(merged.dossier.familyNetwork);
  }
  if (updates.appearance && merged.dossier.imageTraits) {
    merged.dossier.imageTraits.looks = merged.dossier.imageTraits.looks || updates.appearance;
  }
  if (updates.body_features && merged.dossier.imageTraits) {
    merged.dossier.imageTraits.bodyFeatures = merged.dossier.imageTraits.bodyFeatures || updates.body_features;
  }
  if (updates.style && merged.dossier.imageTraits) {
    merged.dossier.imageTraits.style = merged.dossier.imageTraits.style || updates.style;
  }
  if (updates.voice && merged.dossier.imageTraits) {
    merged.dossier.imageTraits.voice = merged.dossier.imageTraits.voice || updates.voice;
  }
  if (updates.traits && merged.dossier.personalityPrefs) {
    for (const trait of updates.traits) {
      if (!merged.dossier.personalityPrefs.traits.includes(trait)) {
        merged.dossier.personalityPrefs.traits.push(trait);
      }
    }
  }
  if (updates.interests && merged.dossier.personalityPrefs) {
    for (const interest of updates.interests) {
      if (!merged.dossier.personalityPrefs.interests.includes(interest)) {
        merged.dossier.personalityPrefs.interests.push(interest);
      }
    }
  }
  if (updates.occupation && merged.dossier.basicInfo) {
    merged.dossier.basicInfo.education = merged.dossier.basicInfo.education || updates.occupation;
  }
  if (updates.relation_to_user && merged.dossier.relationMap) {
    merged.dossier.relationMap.relationToUser = updates.relation_to_user;
  }

  merged.completeness = calcProfileCompleteness(merged);
  return merged;
}

export function appendMemoryAnchor(
  rawProperties: string | null | undefined,
  diamondId: string,
): { changed: boolean; properties: Record<string, unknown>; dossier: PersonDossier } {
  const properties = rawProperties ? JSON.parse(rawProperties) as Record<string, unknown> : {};
  const dossier = (properties.dossier as PersonDossier | undefined) || buildDossierFromFlat(properties as Partial<PersonProfile>, properties as Partial<PersonProfile>);
  const anchors = dossier.memoryAnchors || { diamondIds: [] };
  if (anchors.diamondIds.includes(diamondId)) {
    return { changed: false, properties, dossier };
  }
  anchors.diamondIds.push(diamondId);
  if (anchors.diamondIds.length > 5) {
    anchors.diamondIds = anchors.diamondIds.slice(-5);
  }
  dossier.memoryAnchors = anchors;
  properties.dossier = dossier;
  return { changed: true, properties, dossier };
}

export function ensureFullProfile(profile: PersonProfile): PersonDossier {
  const dossier = profile.dossier ?? buildDossierFromFlat(profile, {});
  if (dossier.familyNetwork) {
    dossier.familyNetwork = ensureStructuredFamilyNetwork(dossier.familyNetwork);
  }
  return dossier;
}

export function migrateProfileToDossier(
  nodeName: string | undefined,
  rawProperties: string | null | undefined,
): { changed: boolean; properties: Record<string, unknown> } {
  const properties = rawProperties ? JSON.parse(rawProperties) as Record<string, unknown> : {};
  if (properties.dossier) {
    return { changed: false, properties };
  }
  const profile: Partial<PersonProfile> = { ...properties, name: nodeName };
  properties.dossier = buildDossierFromFlat(profile, properties as Partial<PersonProfile>);
  if ((properties.dossier as PersonDossier).familyNetwork) {
    (properties.dossier as PersonDossier).familyNetwork = ensureStructuredFamilyNetwork((properties.dossier as PersonDossier).familyNetwork);
  }
  properties.completeness = calcProfileCompleteness({ ...profile, dossier: properties.dossier as PersonDossier } as PersonProfile);
  return { changed: true, properties };
}

export function appendPendingItems(
  rawProperties: string | null | undefined,
  items: PendingItemInput[],
  timestamp: string,
): Record<string, unknown> {
  const properties = rawProperties ? JSON.parse(rawProperties) as Record<string, unknown> : {};
  const pendingItems: PendingItem[] = items.map((item) => ({
    field: item.field,
    value: item.value,
    source: item.source.substring(0, 80),
    timestamp,
    confirmed: false,
  }));
  const existing = Array.isArray(properties.pendingItems) ? properties.pendingItems as PendingItem[] : [];
  properties.pendingItems = [...existing, ...pendingItems];
  return properties;
}

export function removeExpiredPendingItems(
  rawProperties: string | null | undefined,
  cutoffIso: string,
): { removedCount: number; properties: Record<string, unknown> } {
  const properties = rawProperties ? JSON.parse(rawProperties) as Record<string, unknown> : {};
  const items: PendingItem[] = Array.isArray(properties.pendingItems) ? properties.pendingItems as PendingItem[] : [];
  const filtered = items.filter((item) => item.timestamp >= cutoffIso || item.confirmed);
  properties.pendingItems = filtered;
  return {
    removedCount: items.length - filtered.length,
    properties,
  };
}
