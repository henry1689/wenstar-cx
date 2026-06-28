import {
  appendPendingItems,
  ensureFullProfile,
  mergePersonProfileUpdate,
  readPersonProfile,
} from './FamilyGraphProfileMutationHelpers.js';
import type { FamilyNodeRow } from './FamilyGraphQueryHelpers.js';
import type { PendingItem, PersonDossier, PersonProfile } from './FamilyGraphProfileHelpers.js';

type PendingItemInput = Pick<PendingItem, 'field' | 'value' | 'source'>;

export interface ProfileStateContext {
  findFirstPersonNode(personName: string): FamilyNodeRow | null;
  writeNodeProperties(nodeId: string, properties: unknown, updatedAt: string): void;
  markDirty(immediate?: boolean): void;
}

export function getPersonProfileWithContext(
  ctx: ProfileStateContext,
  personName: string,
): PersonProfile | null {
  const node = ctx.findFirstPersonNode(personName);
  if (!node) return null;
  return readPersonProfile(personName, node.properties);
}

export async function updatePersonProfileWithContext(
  ctx: ProfileStateContext,
  personName: string,
  updates: Partial<PersonProfile>,
): Promise<void> {
  const node = ctx.findFirstPersonNode(personName);
  if (!node) return;

  const nowIso = new Date().toISOString();
  const merged = mergePersonProfileUpdate(personName, node.properties, updates, nowIso);
  ctx.writeNodeProperties(node.id, merged, nowIso);
  ctx.markDirty(true);
}

export function getFullProfileWithContext(
  ctx: ProfileStateContext,
  personName: string,
): PersonDossier | null {
  const profile = getPersonProfileWithContext(ctx, personName);
  if (!profile) return null;
  return ensureFullProfile(profile);
}

export async function addPendingItemsWithContext(
  ctx: ProfileStateContext,
  personName: string,
  items: PendingItemInput[],
): Promise<void> {
  if (items.length === 0) return;
  const personNode = ctx.findFirstPersonNode(personName);
  if (!personNode) return;

  const timestamp = new Date().toISOString();
  const properties = appendPendingItems(personNode.properties, items, timestamp);
  ctx.writeNodeProperties(personNode.id, properties, new Date().toISOString());
  ctx.markDirty();
}
