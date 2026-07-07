export type RoleplayFactPredicate =
  | 'mother'
  | 'father'
  | 'elder_sister'
  | 'younger_sister'
  | 'elder_brother'
  | 'younger_brother'
  | 'cousin'
  | 'older_male_cousin'
  | 'younger_male_cousin'
  | 'older_female_cousin'
  | 'younger_female_cousin'
  | 'aunt'
  | 'uncle'
  | 'maternal_aunt'
  | 'paternal_aunt'
  | 'maternal_uncle'
  | 'paternal_uncle'
  | 'wife'
  | 'husband'
  | 'friend'
  | 'colleague'
  | 'profile_note';

type SQLiteLike = {
  writeRaw: (sql: string, params?: unknown[] | unknown, ...rest: unknown[]) => void;
  queryAll: <T = any>(sql: string, params?: unknown[] | unknown, ...rest: unknown[]) => T[];
};

export interface RoleplayFactRecordInput {
  sessionId: string;
  roleplayName: string;
  subjectName: string;
  predicate: RoleplayFactPredicate;
  objectName?: string | null;
  valueText?: string | null;
  sourceMessage: string;
  confidence?: number;
  scope?: 'taixu_confirmed' | 'roleplay_observed';
}

export interface RoleplayFactRecord {
  roleplay_name: string;
  subject_name: string;
  predicate: RoleplayFactPredicate;
  object_name: string | null;
  value_text: string | null;
  confidence: number;
  source_message: string;
  scope: string;
  updated_at: string;
}

function uid(): string {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function ensureRoleplayFactSchema(sqlite: SQLiteLike): void {
  sqlite.writeRaw(`CREATE TABLE IF NOT EXISTS roleplay_facts (
    id TEXT PRIMARY KEY,
    session_id TEXT,
    roleplay_name TEXT NOT NULL,
    subject_name TEXT NOT NULL,
    predicate TEXT NOT NULL,
    object_name TEXT,
    value_text TEXT,
    scope TEXT DEFAULT 'roleplay_observed',
    confidence REAL DEFAULT 0.8,
    source_message TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`);
  try {
    sqlite.writeRaw('CREATE INDEX IF NOT EXISTS idx_roleplay_facts_role ON roleplay_facts(roleplay_name, subject_name, predicate)');
  } catch {}
}

export function upsertRoleplayFact(sqlite: SQLiteLike, input: RoleplayFactRecordInput): void {
  ensureRoleplayFactSchema(sqlite);
  const now = new Date().toISOString();
  const roleplayName = input.roleplayName.trim();
  const subjectName = input.subjectName.trim();
  const predicate = input.predicate;
  const objectName = input.objectName?.trim() || null;
  const valueText = input.valueText?.trim() || null;
  if (!roleplayName || !subjectName || !predicate) return;

  const existing = sqlite.queryAll<{ id: string }>(
    `SELECT id FROM roleplay_facts
      WHERE roleplay_name = ?
        AND subject_name = ?
        AND predicate = ?
        AND COALESCE(object_name, '') = COALESCE(?, '')
        AND COALESCE(value_text, '') = COALESCE(?, '')
      LIMIT 1`,
    [roleplayName, subjectName, predicate, objectName, valueText],
  );

  if (existing.length > 0) {
    sqlite.writeRaw(
      `UPDATE roleplay_facts
          SET confidence = MAX(confidence, ?),
              source_message = ?,
              scope = ?,
              updated_at = ?
        WHERE id = ?`,
      [
        input.confidence ?? 0.85,
        input.sourceMessage,
        input.scope || 'roleplay_observed',
        now,
        existing[0].id,
      ],
    );
    return;
  }

  sqlite.writeRaw(
    `INSERT INTO roleplay_facts (
      id, session_id, roleplay_name, subject_name, predicate, object_name,
      value_text, scope, confidence, source_message, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      uid(),
      input.sessionId,
      roleplayName,
      subjectName,
      predicate,
      objectName,
      valueText,
      input.scope || 'roleplay_observed',
      input.confidence ?? 0.85,
      input.sourceMessage,
      now,
      now,
    ],
  );
}

export function listRoleplayFacts(sqlite: SQLiteLike, roleplayName: string): RoleplayFactRecord[] {
  ensureRoleplayFactSchema(sqlite);
  return sqlite.queryAll<RoleplayFactRecord>(
    `SELECT roleplay_name, subject_name, predicate, object_name, value_text, confidence, source_message, scope, updated_at
       FROM roleplay_facts
      WHERE roleplay_name = ?
      ORDER BY updated_at DESC
      LIMIT 200`,
    [roleplayName],
  );
}
