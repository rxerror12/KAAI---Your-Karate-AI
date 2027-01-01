/**
 * LOCKED OPERATOR PORTAL MYSQL API — routes strictly via mysqlApi.ts (`list_users`, `get_user`, `save_user`, `set_freeze`).
 */
import type { User } from 'firebase/auth';
import { createAuthUserWithoutSignOut } from './firebase';
import {
  mysqlApiGet,
  mysqlApiPost,
  parseMaybeJson,
  parseMysqlBool,
  parseMysqlTimestamp,
} from './mysqlApi';
import {
  deleteAllUserCloudData,
  deleteTournamentFromCloud,
  listCloudTournaments,
  type CloudTournamentSummary,
} from './firestoreSync';
import {
  encodeOperatorNoteField,
  parseOperatorNoteField,
  type WorkspaceRole,
} from '../utils/workspaceRoles';

export type OperatorRole = 'super_admin' | 'moderator' | 'dev';

export interface OperatorRecord {
  uid: string;
  role: OperatorRole;
  active: boolean;
  email?: string;
  displayName?: string;
  updatedAt?: number;
}

export interface ManagedUserRecord {
  uid: string;
  displayIdentifier: string;
  suspended: boolean;
  operatorNote: string;
  workspaceRole: WorkspaceRole;
  workspaceOwnerUid: string;
  parentUid: string | null;
  assignedTatami: string | null;
  workspaceActive: boolean;
  updatedAtIso: string | null;
  tournaments: CloudTournamentSummary[];
  tournamentLoadError?: string;
}

export interface OperatorAuditLogEntry {
  id: string;
  actorUid: string;
  actorEmail?: string;
  actorRole?: OperatorRole;
  action: string;
  targetUid?: string;
  targetTournamentId?: string;
  detail?: string;
  timestamp: number;
}

export const MAIN_OPERATOR_EMAIL = 'kaai.karate@gmail.com';

const VALID_ROLES = new Set<OperatorRole>(['super_admin', 'moderator', 'dev']);
const SAFE_ID_RE = /^[a-zA-Z0-9_\-]+$/;
const OPERATOR_AUDIT_LOCAL_KEY = 'kaai_operator_audit_logs_v1';

export function isMainOperatorEmail(email: string | null | undefined): boolean {
  return typeof email === 'string' && email.trim().toLowerCase() === MAIN_OPERATOR_EMAIL;
}

export function isOperatorRoleAllowed(
  record: Partial<OperatorRecord> | null | undefined,
): record is OperatorRecord {
  if (!record || record.active !== true) return false;
  return typeof record.role === 'string' && VALID_ROLES.has(record.role as OperatorRole);
}

export function formatOperatorRoleLabel(role: OperatorRole): string {
  if (role === 'super_admin') return 'Super Admin';
  if (role === 'moderator') return 'Moderator';
  return 'Developer';
}

export function canManageOperators(record: Partial<OperatorRecord> | null | undefined): boolean {
  return isOperatorRoleAllowed(record) && record.role === 'super_admin';
}

export function isValidFirestoreId(raw: string): boolean {
  const trimmed = raw.trim();
  return trimmed.length >= 1 && trimmed.length <= 128 && SAFE_ID_RE.test(trimmed);
}

function makeAuditLogId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `log_${Date.now()}_${rand}`.slice(0, 120);
}

function readLocalAuditLogs(): OperatorAuditLogEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OPERATOR_AUDIT_LOCAL_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OperatorAuditLogEntry[]) : [];
  } catch {
    return [];
  }
}

function writeLocalAuditLogs(entries: OperatorAuditLogEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      OPERATOR_AUDIT_LOCAL_KEY,
      JSON.stringify(entries.slice(0, 200)),
    );
  } catch {
    // ignore quota errors
  }
}

async function fetchUserRecord(uid: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await mysqlApiGet<Record<string, unknown>>('get_user', { uid });
    if (!res || typeof res !== 'object') return null;
    if (res.user && typeof res.user === 'object') return res.user as Record<string, unknown>;
    if (res.data && typeof res.data === 'object') return res.data as Record<string, unknown>;
    return res;
  } catch {
    return null;
  }
}

export async function checkUserSuspendedStatus(
  uid: string,
): Promise<{ suspended: boolean; operatorNote: string }> {
  const data = await fetchUserRecord(uid);
  if (!data) return { suspended: false, operatorNote: '' };
  const parsed = parseOperatorNoteField(data.operatorNote);
  return {
    suspended: parseMysqlBool(data.suspended, false),
    operatorNote: parsed.cleanNote,
  };
}

export async function getOperatorRecord(uid: string): Promise<OperatorRecord | null> {
  if (!isValidFirestoreId(uid)) return null;
  const data = await fetchUserRecord(uid);
  if (!data) return null;
  const role = (data.operatorRole ?? data.role) as OperatorRole;
  const active =
    parseMysqlBool(data.operatorActive, false) || parseMysqlBool(data.active, false);
  if (!VALID_ROLES.has(role) || !active) return null;
  const updatedAt = parseMysqlTimestamp(data.updatedAt ?? data.updated_at, 0);
  return {
    uid,
    role,
    active: true,
    ...(typeof data.email === 'string' ? { email: data.email } : {}),
    ...(typeof data.displayName === 'string' ? { displayName: data.displayName } : {}),
    ...(updatedAt > 0 ? { updatedAt } : {}),
  };
}

export async function bootstrapMainOperator(user: User): Promise<OperatorRecord> {
  if (!isMainOperatorEmail(user.email)) {
    throw new Error(`Only ${MAIN_OPERATOR_EMAIL} can activate the main Super Admin account.`);
  }
  if (!user.emailVerified) {
    throw new Error(`Verify ${MAIN_OPERATOR_EMAIL} first, then click Activate Main Super Admin.`);
  }
  const record: OperatorRecord = {
    uid: user.uid,
    role: 'super_admin',
    active: true,
    email: MAIN_OPERATOR_EMAIL,
    displayName: 'KAAI Main Operator',
    updatedAt: Date.now(),
  };
  await mysqlApiPost('save_user', {
    uid: user.uid,
    displayIdentifier: MAIN_OPERATOR_EMAIL,
    email: MAIN_OPERATOR_EMAIL,
    displayName: record.displayName,
    operatorRole: record.role,
    operatorActive: true,
    updatedAt: record.updatedAt,
  });
  return record;
}

export async function logOperatorAction(
  actor: { user: User; record: OperatorRecord },
  action: string,
  details?: {
    targetUid?: string;
    targetTournamentId?: string;
    detail?: string;
  },
): Promise<void> {
  const entry: OperatorAuditLogEntry = {
    id: makeAuditLogId(),
    actorUid: actor.user.uid,
    actorRole: actor.record.role,
    action: action.trim().slice(0, 80) || 'operator_action',
    timestamp: Date.now(),
    ...(actor.user.email || actor.record.email
      ? { actorEmail: (actor.user.email || actor.record.email || '').trim().slice(0, 254) }
      : {}),
    ...(details?.targetUid && isValidFirestoreId(details.targetUid)
      ? { targetUid: details.targetUid.trim().slice(0, 128) }
      : {}),
    ...(details?.targetTournamentId && isValidFirestoreId(details.targetTournamentId)
      ? { targetTournamentId: details.targetTournamentId.trim().slice(0, 128) }
      : {}),
    ...(details?.detail ? { detail: details.detail.trim().slice(0, 300) } : {}),
  };
  writeLocalAuditLogs([entry, ...readLocalAuditLogs()]);
}

function extractUserRows(res: unknown): Array<Record<string, unknown>> {
  const candidate = Array.isArray(res)
    ? res
    : res && typeof res === 'object'
      ? ((res as { users?: unknown; data?: unknown }).users ??
          (res as { data?: unknown }).data ??
          [])
      : [];
  const parsed = parseMaybeJson<unknown>(candidate, []);
  return Array.isArray(parsed)
    ? parsed.filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
    : [];
}

function toIsoTimestamp(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) {
    const num = Number(value);
    if (Number.isFinite(num) && num > 0) return new Date(num).toISOString();
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? value : d.toISOString();
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value).toISOString();
  }
  return null;
}

export async function listAllUsersWithTournaments(): Promise<ManagedUserRecord[]> {
  const res = await mysqlApiGet<unknown>('list_users', {});
  const rows = extractUserRows(res);
  const validRows = rows
    .map((row) => ({
      row,
      uid: String(row.uid ?? row.id ?? '').trim(),
    }))
    .filter(({ uid }) => isValidFirestoreId(uid));

  const users = await Promise.all(
    validRows.map(async ({ row, uid }): Promise<ManagedUserRecord> => {
      let tournaments: CloudTournamentSummary[] = [];
      let tournamentLoadError: string | undefined;
      try {
        tournaments = await listCloudTournaments(uid);
      } catch (err) {
        tournamentLoadError =
          err instanceof Error ? err.message : 'Unable to load tournaments for this user.';
      }
      const parsedNote = parseOperatorNoteField(row.operatorNote);
      const displayIdentifier = String(
        row.displayIdentifier ?? row.email ?? row.displayName ?? uid,
      ).trim();
      return {
        uid,
        displayIdentifier: displayIdentifier || uid,
        suspended: parseMysqlBool(row.suspended, false),
        operatorNote: parsedNote.cleanNote,
        workspaceRole: parsedNote.meta?.workspaceRole ?? 'organizer',
        workspaceOwnerUid: parsedNote.meta?.workspaceOwnerUid ?? uid,
        parentUid: parsedNote.meta?.parentUid ?? null,
        assignedTatami: parsedNote.meta?.assignedTatami ?? null,
        workspaceActive: parsedNote.meta?.active ?? true,
        updatedAtIso: toIsoTimestamp(row.updatedAt ?? row.updated_at ?? row.updatedAtIso),
        tournaments,
        ...(tournamentLoadError ? { tournamentLoadError } : {}),
      };
    }),
  );

  return users.sort((a, b) => {
    const ta = a.updatedAtIso ? Date.parse(a.updatedAtIso) : 0;
    const tb = b.updatedAtIso ? Date.parse(b.updatedAtIso) : 0;
    return tb - ta || a.displayIdentifier.localeCompare(b.displayIdentifier);
  });
}

export async function setUserSuspended(
  actor: { user: User; record: OperatorRecord },
  targetUid: string,
  suspended: boolean,
  operatorNote?: string,
): Promise<void> {
  const existing = await fetchUserRecord(targetUid);
  const parsed = parseOperatorNoteField(existing?.operatorNote);
  const nextCleanNote =
    typeof operatorNote === 'string' ? operatorNote.trim().slice(0, 220) : parsed.cleanNote;
  const encodedNote = encodeOperatorNoteField(parsed.meta, nextCleanNote);
  await mysqlApiPost('save_user', {
    uid: targetUid,
    suspended,
    operatorNote: encodedNote,
    updatedAt: Date.now(),
  });
  await logOperatorAction(actor, suspended ? 'suspend_user' : 'unsuspend_user', {
    targetUid,
    detail: operatorNote?.trim()
      ? `${suspended ? 'Suspended' : 'Restored'} account: ${operatorNote.trim().slice(0, 180)}`
      : suspended
        ? 'Suspended user account'
        : 'Restored user account',
  });
}

export async function saveUserOperatorNote(
  actor: { user: User; record: OperatorRecord },
  targetUid: string,
  operatorNote: string,
): Promise<void> {
  const cleanNote = operatorNote.trim().slice(0, 220);
  const existing = await fetchUserRecord(targetUid);
  const parsed = parseOperatorNoteField(existing?.operatorNote);
  const encodedNote = encodeOperatorNoteField(parsed.meta, cleanNote);
  await mysqlApiPost('save_user', {
    uid: targetUid,
    operatorNote: encodedNote,
    updatedAt: Date.now(),
  });
  await logOperatorAction(actor, 'update_user_note', {
    targetUid,
    detail: cleanNote ? `Updated note: ${cleanNote.slice(0, 180)}` : 'Cleared moderation note',
  });
}

export async function setTournamentFrozenByOperator(
  actor: { user: User; record: OperatorRecord },
  ownerUid: string,
  tournamentId: string,
  frozen: boolean,
  tournamentName: string,
): Promise<void> {
  await mysqlApiPost('set_freeze', {
    uid: ownerUid,
    tournamentId,
    isFrozen: frozen,
    frozen,
    frozenAt: frozen ? new Date().toISOString() : '',
    updatedAt: Date.now(),
  });
  await logOperatorAction(actor, frozen ? 'freeze_tournament' : 'unfreeze_tournament', {
    targetUid: ownerUid,
    targetTournamentId: tournamentId,
    detail: `${frozen ? 'Froze' : 'Unfroze'} "${tournamentName.slice(0, 120)}"`,
  });
}

export async function deleteTournamentByOperator(
  actor: { user: User; record: OperatorRecord },
  ownerUid: string,
  tournamentId: string,
  tournamentName: string,
): Promise<void> {
  await deleteTournamentFromCloud(ownerUid, tournamentId);
  await logOperatorAction(actor, 'delete_tournament', {
    targetUid: ownerUid,
    targetTournamentId: tournamentId,
    detail: `Deleted tournament "${tournamentName.slice(0, 120)}"`,
  });
}

export async function wipeUserAccountData(
  actor: { user: User; record: OperatorRecord },
  targetUid: string,
  targetLabel: string,
): Promise<{ deletedTournaments: number }> {
  const result = await deleteAllUserCloudData(targetUid);
  await logOperatorAction(actor, 'wipe_user_data', {
    targetUid,
    detail: `Wiped ${result.deletedTournaments} tournament(s) for ${targetLabel.slice(0, 120)}`,
  });
  return result;
}

export async function listOperators(): Promise<OperatorRecord[]> {
  const res = await mysqlApiGet<unknown>('list_users', {});
  const rows = extractUserRows(res);
  const operators: OperatorRecord[] = [];
  for (const row of rows) {
    const uid = String(row.uid ?? row.id ?? '').trim();
    if (!isValidFirestoreId(uid)) continue;
    const role = (row.operatorRole ?? row.role) as OperatorRole;
    if (!VALID_ROLES.has(role)) continue;
    const active =
      parseMysqlBool(row.operatorActive, false) || parseMysqlBool(row.active, false);
    const rawUpdated = parseMysqlTimestamp(row.updatedAt ?? row.updated_at, 0);
    operators.push({
      uid,
      role,
      active,
      ...(typeof row.email === 'string' && row.email.trim() ? { email: row.email.trim() } : {}),
      ...(typeof row.displayName === 'string' && row.displayName.trim()
        ? { displayName: row.displayName.trim() }
        : {}),
      ...(rawUpdated > 0 ? { updatedAt: rawUpdated } : {}),
    });
  }
  return operators.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

export async function upsertOperator(
  actor: { user: User; record: OperatorRecord },
  targetUid: string,
  input: {
    role: OperatorRole;
    active: boolean;
    email?: string;
    displayName?: string;
  },
): Promise<void> {
  const cleanUid = targetUid.trim();
  if (!isValidFirestoreId(cleanUid)) {
    throw new Error('Enter a valid Firebase User UID (letters, numbers, hyphens, underscores).');
  }
  const cleanEmail = input.email?.trim().slice(0, 254);
  const cleanName = input.displayName?.trim().slice(0, 120);

  await mysqlApiPost('save_user', {
    uid: cleanUid,
    operatorRole: input.role,
    operatorActive: input.active,
    ...(cleanEmail ? { email: cleanEmail, displayIdentifier: cleanEmail } : {}),
    ...(cleanName ? { displayName: cleanName } : {}),
    updatedAt: Date.now(),
  });
  await logOperatorAction(actor, 'upsert_operator', {
    targetUid: cleanUid,
    detail: `Set ${cleanEmail || cleanUid} to ${input.role} (${input.active ? 'active' : 'inactive'})`,
  });
}

export async function createOperatorWithLogin(
  actor: { user: User; record: OperatorRecord },
  input: {
    email: string;
    password: string;
    role: OperatorRole;
    displayName?: string;
    sendVerification?: boolean;
  },
): Promise<{ uid: string; email: string; verificationSent: boolean }> {
  const cleanEmail = input.email.trim().toLowerCase();
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Enter a valid email address for the new operator.');
  }
  if (input.password.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  const created = await createAuthUserWithoutSignOut(cleanEmail, input.password, {
    sendVerification: input.sendVerification,
  });

  await upsertOperator(actor, created.uid, {
    role: input.role,
    active: true,
    email: created.email,
    displayName: input.displayName,
  });

  return created;
}

export async function removeOperator(
  actor: { user: User; record: OperatorRecord },
  targetUid: string,
  targetLabel?: string,
): Promise<void> {
  if (targetUid === actor.user.uid) {
    throw new Error('You cannot remove your own operator account.');
  }
  await mysqlApiPost('save_user', {
    uid: targetUid,
    operatorActive: false,
    updatedAt: Date.now(),
  });
  await logOperatorAction(actor, 'remove_operator', {
    targetUid,
    detail: `Removed operator access for ${(targetLabel || targetUid).slice(0, 120)}`,
  });
}

export async function listOperatorAuditLogs(maxEntries = 100): Promise<OperatorAuditLogEntry[]> {
  return readLocalAuditLogs().slice(0, Math.min(Math.max(maxEntries, 1), 200));
}

export { listCloudTournaments };
