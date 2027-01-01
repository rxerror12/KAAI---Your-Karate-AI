/**
 * LOCKED MYSQL TOURNAMENT SYNC — DO NOT REINTRODUCE `firebase/firestore`.
 * All cloud tournament persistence routes strictly through mysqlApi.ts (`api.php`)
 * and shields custom-coded KAAI brackets/divisions/athletes from MySQL/PHP quirks.
 */
import type { User } from 'firebase/auth';
import type {
  Athlete,
  Bout,
  Bracket,
  Division,
  KataJudgingMode,
  KataPoolScoreEntry,
  TournamentState,
} from '../types';
import { computeBracketPodium } from '../utils/tournament';
import { formatFallbackIdentifier, handleFirestoreError, OperationType } from './firebase';
import {
  mysqlApiGet,
  mysqlApiPost,
  parseMaybeJson,
  parseMysqlBool,
  parseMysqlNumber,
  parseMysqlObject,
  parseMysqlTimestamp,
} from './mysqlApi';
import { getActiveWorkspaceOwnerUid } from '../utils/workspaceRoles';

const ID_SAFE_RE = /[^a-zA-Z0-9_\-]/g;

export type KataScoringType = 'pool_top4' | 'points_1v1' | 'flags_1v1';

export function kataModeToScoringType(mode: KataJudgingMode | undefined): KataScoringType {
  if (mode === 'points') return 'points_1v1';
  if (mode === 'flags') return 'flags_1v1';
  return 'pool_top4';
}

export function scoringTypeToKataMode(scoringType: unknown): KataJudgingMode {
  if (scoringType === 'points_1v1' || scoringType === 'points') return 'points';
  if (scoringType === 'flags_1v1' || scoringType === 'flags') return 'flags';
  return 'pool';
}

export interface CloudTournamentSummary {
  id: string;
  name: string;
  divisionCount: number;
  athleteCount: number;
  bracketCount: number;
  kataScoringType: KataScoringType;
  repechageEnabled: boolean;
  isFrozen: boolean;
  frozenAt: string | null;
  updatedAtIso: string | null;
}

export interface LoadedCloudTournament {
  id: string;
  name: string;
  state: TournamentState;
  kataScoringType: KataScoringType;
  repechageEnabled: boolean;
  isFrozen: boolean;
  frozenAt: string | null;
  initialized: boolean;
  lastUpdated: number;
}

export function isQuotaOrNetworkError(error: unknown): boolean {
  if (!error) return false;
  const code = String((error as { code?: unknown }).code ?? '').toLowerCase();
  const msg = String(error instanceof Error ? error.message : error).toLowerCase();
  if (
    code.includes('resource-exhausted') ||
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('failed-precondition')
  ) {
    return true;
  }
  return (
    msg.includes('resource-exhausted') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('bandwidth') ||
    msg.includes('509') ||
    msg.includes('limit exceeded') ||
    msg.includes('offline') ||
    msg.includes('network') ||
    msg.includes('unavailable') ||
    msg.includes('failed to fetch') ||
    msg.includes('failed to get document') ||
    msg.includes('client is offline')
  );
}

export function isQuotaExceededError(error: unknown): boolean {
  if (!error) return false;
  const code = String((error as { code?: unknown }).code ?? '').toLowerCase();
  const msg = String(error instanceof Error ? error.message : error).toLowerCase();
  return (
    code.includes('resource-exhausted') ||
    msg.includes('resource-exhausted') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('bandwidth') ||
    msg.includes('509')
  );
}

export function formatCloudSyncError(error: unknown): string {
  if (isQuotaExceededError(error)) {
    return 'Cloud quota exceeded — saved to local backup. Will sync once quota resets.';
  }
  if (isQuotaOrNetworkError(error)) {
    return 'Offline or MySQL API unreachable — saved to local backup. Will sync when online.';
  }
  if (error instanceof Error && error.message.trim()) {
    try {
      const parsed = JSON.parse(error.message) as { error?: string };
      if (parsed?.error) return `Cloud sync failed (${parsed.error}) — saved locally.`;
    } catch {
      // Not JSON error payload
    }
    return `Cloud sync failed: ${error.message}`;
  }
  return 'Cloud sync failed — saved to local backup.';
}

function safeId(raw: string, fallbackPrefix: string, index: number): string {
  const cleaned = String(raw || '').replace(ID_SAFE_RE, '-').slice(0, 120);
  return cleaned.length > 0 ? cleaned : `${fallbackPrefix}-${index}`;
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

function toIsoStringSafe(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string' && raw.trim()) return raw.trim();
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return new Date(raw).toISOString();
  }
  if (typeof raw === 'object' && typeof (raw as { toDate?: () => Date }).toDate === 'function') {
    try {
      return (raw as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return null;
    }
  }
  return null;
}

function normalizeKataScoringType(raw: unknown): KataScoringType {
  if (raw === 'points_1v1' || raw === 'points') return 'points_1v1';
  if (raw === 'flags_1v1' || raw === 'flags') return 'flags_1v1';
  return 'pool_top4';
}

export async function saveUserDisplayIdentifier(
  user: User,
  rawIdentifier: string,
): Promise<string> {
  const clean = rawIdentifier.trim().slice(0, 254) || formatFallbackIdentifier(user.email);
  const path = `users/${user.uid}`;
  try {
    await mysqlApiPost('save_user', {
      uid: user.uid,
      displayIdentifier: clean,
      email: user.email ?? '',
      updatedAt: Date.now(),
    });
    return clean;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function getUserDisplayIdentifier(user: User): Promise<string> {
  const path = `users/${user.uid}`;
  try {
    const res = await mysqlApiGet<Record<string, unknown>>('get_user', { uid: user.uid });
    const userObj =
      (res?.user && typeof res.user === 'object'
        ? (res.user as Record<string, unknown>)
        : res?.data && typeof res.data === 'object'
          ? (res.data as Record<string, unknown>)
          : res) ?? {};
    const val = userObj.displayIdentifier ?? userObj.display_identifier;
    if (typeof val === 'string' && val.trim().length > 0 && !val.includes('@phone.kaai.local')) {
      return val.trim();
    }
    return formatFallbackIdentifier(user.email);
  } catch (error) {
    if (isQuotaOrNetworkError(error)) {
      return formatFallbackIdentifier(user.email);
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listCloudTournaments(uid: string): Promise<CloudTournamentSummary[]> {
  const path = `users/${uid}/tournaments`;
  try {
    const res = await mysqlApiGet<unknown>('list_tournaments', { uid });
    const rawList: Array<Record<string, unknown>> = Array.isArray(res)
      ? (res as Array<Record<string, unknown>>)
      : res && typeof res === 'object'
        ? ((res as { tournaments?: unknown; data?: unknown }).tournaments as Array<
            Record<string, unknown>
          >) ??
          ((res as { data?: unknown }).data as Array<Record<string, unknown>>) ??
          []
        : [];

    const items = (Array.isArray(rawList) ? rawList : []).map((data) => {
      const id = String(data.id ?? data.tournamentId ?? data.tournament_id ?? 'default');
      return {
        id,
        name: String(data.name ?? id),
        divisionCount: parseMysqlNumber(data.divisionCount ?? data.division_count, 0) ?? 0,
        athleteCount: parseMysqlNumber(data.athleteCount ?? data.athlete_count, 0) ?? 0,
        bracketCount: parseMysqlNumber(data.bracketCount ?? data.bracket_count, 0) ?? 0,
        kataScoringType: normalizeKataScoringType(data.kataScoringType ?? data.kata_scoring_type),
        repechageEnabled: parseMysqlBool(data.repechageEnabled ?? data.repechage_enabled, true),
        isFrozen: parseMysqlBool(data.isFrozen ?? data.is_frozen ?? data.frozen, false),
        frozenAt:
          typeof data.frozenAt === 'string' && data.frozenAt
            ? data.frozenAt
            : typeof data.frozen_at === 'string' && data.frozen_at
              ? data.frozen_at
              : null,
        updatedAtIso:
          toIsoStringSafe(data.updatedAt ?? data.updated_at ?? data.lastUpdated ?? data.last_updated),
      };
    });
    return items.sort((a, b) => (b.updatedAtIso ?? '').localeCompare(a.updatedAtIso ?? ''));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

interface FlatBout extends Bout {
  section: 'main' | 'repechageA' | 'repechageB';
}

function flattenBracketForApi(br: Bracket, safeBrId: string): Record<string, unknown> {
  const bouts: FlatBout[] = [];
  br.rounds.forEach((round) => {
    round.forEach((bout) => {
      bouts.push({ ...bout, bracketId: safeBrId, section: 'main' });
    });
  });
  (br.repechageA ?? []).forEach((bout) => {
    bouts.push({ ...bout, bracketId: safeBrId, section: 'repechageA' });
  });
  (br.repechageB ?? []).forEach((bout) => {
    bouts.push({ ...bout, bracketId: safeBrId, section: 'repechageB' });
  });

  return stripUndefined({
    id: safeBrId,
    discipline: br.discipline === 'kumite' ? 'kumite' : 'kata',
    divisionName: String(br.divisionName ?? '').slice(0, 120),
    athleteCount: Number(br.athleteCount ?? 0),
    boutCount: Number(br.boutCount ?? 0),
    champion: br.champion ?? null,
    podiumOverrides: br.podiumOverrides ?? null,
    kataPoolScores: br.kataPoolScores ?? {},
    kataMode: br.kataMode ?? 'pool',
    repechageEnabled: br.repechageEnabled !== false,
    tatami: br.tatami ?? null,
    bouts,
    createdAt: br.createdAt || new Date().toISOString(),
  });
}

function sanitizeHydratedBout(rawBout: Bout, bracketId: string): Bout {
  const b = rawBout as unknown as Record<string, unknown>;
  const aka = parseMysqlObject<Record<string, unknown>>(b.aka) as Bout['aka'];
  const ao = parseMysqlObject<Record<string, unknown>>(b.ao) as Bout['ao'];
  const winner = parseMysqlObject<Record<string, unknown>>(b.winner) as Bout['winner'];
  const kataObj = parseMysqlObject<Record<string, unknown>>(b.kataScores);
  const sanitizeKataSide = (sideRaw: unknown): { judgeScores: Array<number | null>; totalScore: number } | undefined => {
    const obj = parseMysqlObject<Record<string, unknown>>(sideRaw);
    if (!obj) return undefined;
    const rawScores = parseMaybeJson<unknown>(obj.judgeScores, []);
    const judgeScores = Array.isArray(rawScores)
      ? rawScores.map((v) => parseMysqlNumber(v, null))
      : [];
    return {
      judgeScores,
      totalScore: parseMysqlNumber(obj.totalScore, 0) ?? 0,
    };
  };
  const kataAka = kataObj ? sanitizeKataSide(kataObj.aka) : undefined;
  const kataAo = kataObj ? sanitizeKataSide(kataObj.ao) : undefined;

  return {
    ...rawBout,
    id: String(b.id ?? `bout-${bracketId}-${parseMysqlNumber(b.round, 1) ?? 1}-${parseMysqlNumber(b.slotIndex, 0) ?? 0}`),
    bracketId,
    round: parseMysqlNumber(b.round, 1) ?? 1,
    slotIndex: parseMysqlNumber(b.slotIndex, 0) ?? 0,
    number: parseMysqlNumber(b.number, 1) ?? 1,
    pointGap: parseMysqlNumber(b.pointGap, 8) ?? 8,
    atoshiBarakuSeconds: parseMysqlNumber(b.atoshiBarakuSeconds, 15) ?? 15,
    aka: aka ?? null,
    ao: ao ?? null,
    isBye: parseMysqlBool(b.isBye, false),
    akaScore: parseMysqlNumber(b.akaScore, 0) ?? 0,
    aoScore: parseMysqlNumber(b.aoScore, 0) ?? 0,
    akaPenalties: parseMysqlNumber(b.akaPenalties, 0) ?? 0,
    aoPenalties: parseMysqlNumber(b.aoPenalties, 0) ?? 0,
    akaSenshu: parseMysqlBool(b.akaSenshu, false),
    aoSenshu: parseMysqlBool(b.aoSenshu, false),
    akaIppons: parseMysqlNumber(b.akaIppons, 0) ?? 0,
    aoIppons: parseMysqlNumber(b.aoIppons, 0) ?? 0,
    durationSeconds: parseMysqlNumber(b.durationSeconds, 120) ?? 120,
    remainingSeconds: parseMysqlNumber(b.remainingSeconds, 120) ?? 120,
    winner: winner ?? null,
    ...(kataAka && kataAo ? { kataScores: { aka: kataAka, ao: kataAo } } : {}),
  };
}

export function hydrateBracketFromFirestore(docId: string, data: Record<string, unknown>): Bracket {
  const id = String(data.id ?? docId);
  const rawKataPool = parseMysqlObject<Record<string, KataPoolScoreEntry>>(data.kataPoolScores);
  const championObj = parseMysqlObject<Record<string, unknown>>(data.champion) as Bracket['champion'];
  const podiumOverridesObj = parseMysqlObject<Record<string, unknown>>(
    data.podiumOverrides,
  ) as unknown as Bracket['podiumOverrides'];

  // If the server already returned nested `rounds`, use them directly.
  const nestedRounds = parseMaybeJson<Bout[][] | null>(data.rounds, null);
  if (Array.isArray(nestedRounds) && nestedRounds.length > 0 && Array.isArray(nestedRounds[0])) {
    const repA = parseMaybeJson<Bout[]>(data.repechageA, []);
    const repB = parseMaybeJson<Bout[]>(data.repechageB, []);
    return {
      id,
      discipline: data.discipline === 'kumite' ? 'kumite' : 'kata',
      divisionName: String(data.divisionName ?? ''),
      athleteCount: parseMysqlNumber(data.athleteCount, 0) ?? 0,
      boutCount: parseMysqlNumber(data.boutCount, 0) ?? 0,
      champion: championObj ?? null,
      ...(podiumOverridesObj && Object.keys(podiumOverridesObj).length > 0
        ? { podiumOverrides: podiumOverridesObj }
        : {}),
      ...(rawKataPool && Object.keys(rawKataPool).length > 0 ? { kataPoolScores: rawKataPool } : {}),
      kataMode:
        data.kataMode === 'points' || data.kataMode === 'flags' ? data.kataMode : 'pool',
      repechageEnabled: parseMysqlBool(data.repechageEnabled, true),
      tatami: typeof data.tatami === 'string' && data.tatami ? data.tatami : null,
      rounds: nestedRounds.map((r) =>
        Array.isArray(r) ? r.map((b) => sanitizeHydratedBout(b, id)) : [],
      ),
      ...(Array.isArray(repA) && repA.length > 0
        ? { repechageA: repA.map((b) => sanitizeHydratedBout(b, id)) }
        : {}),
      ...(Array.isArray(repB) && repB.length > 0
        ? { repechageB: repB.map((b) => sanitizeHydratedBout(b, id)) }
        : {}),
      createdAt: String(data.createdAt ?? new Date().toISOString()),
    };
  }

  const roundsMap = new Map<number, Bout[]>();
  const repechageA: Bout[] = [];
  const repechageB: Bout[] = [];

  const flatBouts = parseMaybeJson<FlatBout[]>(data.bouts, []);
  for (const rawBout of Array.isArray(flatBouts) ? flatBouts : []) {
    if (!rawBout || typeof rawBout !== 'object') continue;
    const { section, ...rest } = rawBout;
    const bout = sanitizeHydratedBout(rest as Bout, id);
    if (section === 'repechageA') {
      repechageA.push(bout);
    } else if (section === 'repechageB') {
      repechageB.push(bout);
    } else {
      const list = roundsMap.get(bout.round) ?? [];
      list.push(bout);
      roundsMap.set(bout.round, list);
    }
  }

  const rounds = Array.from(roundsMap.keys())
    .sort((a, b) => a - b)
    .map((k) => (roundsMap.get(k) ?? []).sort((x, y) => x.slotIndex - y.slotIndex));
  repechageA.sort((x, y) => x.slotIndex - y.slotIndex);
  repechageB.sort((x, y) => x.slotIndex - y.slotIndex);

  return {
    id,
    discipline: data.discipline === 'kumite' ? 'kumite' : 'kata',
    divisionName: String(data.divisionName ?? ''),
    athleteCount: parseMysqlNumber(data.athleteCount, 0) ?? 0,
    boutCount: parseMysqlNumber(data.boutCount, 0) ?? 0,
    champion: championObj ?? null,
    ...(podiumOverridesObj && Object.keys(podiumOverridesObj).length > 0
      ? { podiumOverrides: podiumOverridesObj }
      : {}),
    ...(rawKataPool && Object.keys(rawKataPool).length > 0 ? { kataPoolScores: rawKataPool } : {}),
    kataMode:
      data.kataMode === 'points' || data.kataMode === 'flags' ? data.kataMode : 'pool',
    repechageEnabled: parseMysqlBool(data.repechageEnabled, true),
    tatami: typeof data.tatami === 'string' && data.tatami ? data.tatami : null,
    rounds,
    ...(repechageA.length > 0 ? { repechageA } : {}),
    ...(repechageB.length > 0 ? { repechageB } : {}),
    createdAt: String(data.createdAt ?? new Date().toISOString()),
  };
}

function buildSavePayload(
  uid: string,
  tournamentId: string,
  tournamentName: string,
  state: TournamentState,
  options?: {
    kataScoringType?: KataScoringType;
    repechageEnabled?: boolean;
    isFrozen?: boolean;
    frozenAt?: string | null;
    lastUpdated?: number;
  },
): Record<string, unknown> {
  const allDivisions: Division[] = [...state.kataDivisions, ...state.kumiteDivisions].map(
    (div, idx) => stripUndefined({ ...div, id: safeId(div.id, 'div', idx) }),
  );
  const normalizedAthletes: Athlete[] = state.athletes.map((ath, idx) =>
    stripUndefined({ ...ath, id: safeId(ath.id, 'ath', idx) }),
  );
  const flattenedBrackets = state.brackets.map((br, idx) =>
    flattenBracketForApi(br, safeId(br.id, 'brk', idx)),
  );
  const kataScoringType: KataScoringType = options?.kataScoringType ?? 'pool_top4';
  const repechageEnabled =
    typeof options?.repechageEnabled === 'boolean'
      ? options.repechageEnabled
      : state.repechageEnabled !== false;
  const nextFrozen =
    typeof options?.isFrozen === 'boolean' ? options.isFrozen : Boolean(state.frozen);
  const frozenAt = nextFrozen ? (options?.frozenAt ?? state.frozenAt ?? new Date().toISOString()) : '';
  const lastUpdated = options?.lastUpdated ?? Date.now();

  return stripUndefined({
    uid,
    ownerId: uid,
    tournamentId,
    id: tournamentId,
    name: (tournamentName.trim() || 'KAAI Tournament').slice(0, 120),
    kataScoringType,
    repechageEnabled,
    isFrozen: nextFrozen,
    frozen: nextFrozen,
    frozenAt,
    ageCutoffDate: state.ageCutoffDate ?? '',
    divisionCount: allDivisions.length,
    athleteCount: normalizedAthletes.length,
    bracketCount: flattenedBrackets.length,
    initialized: true,
    lastUpdated,
    divisions: allDivisions,
    athletes: normalizedAthletes,
    brackets: flattenedBrackets,
  });
}

export async function saveTournamentToCloud(
  user: User,
  tournamentIdRaw: string,
  tournamentName: string,
  state: TournamentState,
  options?: {
    kataScoringType?: KataScoringType;
    repechageEnabled?: boolean;
    isFrozen?: boolean;
    frozenAt?: string | null;
  },
): Promise<{ tournamentId: string }> {
  const uid = getActiveWorkspaceOwnerUid(user.uid);
  const tournamentId = safeId(tournamentIdRaw, 'default', 0);
  const rootPath = `users/${uid}/tournaments/${tournamentId}`;

  try {
    const payload = buildSavePayload(uid, tournamentId, tournamentName, state, options);
    await mysqlApiPost('save_tournament', payload);

    if (payload.isFrozen === true) {
      await saveFrozenSnapshotToCloud(
        uid,
        tournamentId,
        state,
        String(payload.frozenAt || new Date().toISOString()),
      );
    }

    return { tournamentId };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, rootPath);
  }
}

export async function saveCloudTournamentMeta(
  user: User,
  tournamentIdRaw: string,
  tournamentName: string,
  state: TournamentState,
  options?: {
    kataScoringType?: KataScoringType;
    repechageEnabled?: boolean;
    lastUpdated?: number;
  },
): Promise<void> {
  const uid = getActiveWorkspaceOwnerUid(user.uid);
  const tournamentId = safeId(tournamentIdRaw, 'default', 0);
  const rootPath = `users/${uid}/tournaments/${tournamentId}`;
  try {
    await mysqlApiPost(
      'save_tournament',
      buildSavePayload(uid, tournamentId, tournamentName, state, options),
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, rootPath);
  }
}

export async function saveCloudDivision(
  user: User,
  tournamentIdRaw: string,
  tournamentName: string,
  _division: Division,
  state: TournamentState,
  lastUpdated: number = Date.now(),
): Promise<void> {
  await saveCloudTournamentMeta(user, tournamentIdRaw, tournamentName, state, { lastUpdated });
}

export async function deleteCloudDivision(
  user: User,
  tournamentIdRaw: string,
  tournamentName: string,
  _divisionId: string,
  state: TournamentState,
  lastUpdated: number = Date.now(),
): Promise<void> {
  await saveCloudTournamentMeta(user, tournamentIdRaw, tournamentName, state, { lastUpdated });
}

export async function saveCloudAthlete(
  user: User,
  tournamentIdRaw: string,
  tournamentName: string,
  _athlete: Athlete,
  state: TournamentState,
  lastUpdated: number = Date.now(),
): Promise<void> {
  await saveCloudTournamentMeta(user, tournamentIdRaw, tournamentName, state, { lastUpdated });
}

export async function deleteCloudAthlete(
  user: User,
  tournamentIdRaw: string,
  tournamentName: string,
  _athleteId: string,
  state: TournamentState,
  lastUpdated: number = Date.now(),
): Promise<void> {
  await saveCloudTournamentMeta(user, tournamentIdRaw, tournamentName, state, { lastUpdated });
}

export async function saveCloudBracket(
  user: User,
  tournamentIdRaw: string,
  tournamentName: string,
  _bracket: Bracket,
  state: TournamentState,
  lastUpdated: number = Date.now(),
): Promise<void> {
  await saveCloudTournamentMeta(user, tournamentIdRaw, tournamentName, state, { lastUpdated });
}

export async function deleteCloudBracket(
  user: User,
  tournamentIdRaw: string,
  tournamentName: string,
  _bracketId: string,
  state: TournamentState,
  lastUpdated: number = Date.now(),
): Promise<void> {
  await saveCloudTournamentMeta(user, tournamentIdRaw, tournamentName, state, { lastUpdated });
}

export async function saveFrozenSnapshotToCloud(
  uid: string,
  tournamentIdRaw: string,
  state: TournamentState,
  frozenAt: string,
): Promise<void> {
  const tournamentId = safeId(tournamentIdRaw, 'default', 0);
  const path = `users/${uid}/tournaments/${tournamentId}/snapshots/final`;
  try {
    const podiums = state.brackets.map((br) => ({
      bracketId: br.id,
      divisionName: br.divisionName,
      discipline: br.discipline,
      tatami: br.tatami ?? null,
      podium: computeBracketPodium(br),
    }));
    await mysqlApiPost('set_freeze', {
      uid,
      tournamentId,
      isFrozen: true,
      frozen: true,
      frozenAt,
      divisionCount: state.kataDivisions.length + state.kumiteDivisions.length,
      athleteCount: state.athletes.length,
      bracketCount: state.brackets.length,
      podiums,
      updatedAt: Date.now(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function unfreezeCloudTournament(
  uid: string,
  tournamentIdRaw: string,
): Promise<void> {
  const tournamentId = safeId(tournamentIdRaw, 'default', 0);
  const path = `users/${uid}/tournaments/${tournamentId}`;
  try {
    await mysqlApiPost('set_freeze', {
      uid,
      tournamentId,
      isFrozen: false,
      frozen: false,
      frozenAt: '',
      updatedAt: Date.now(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadTournamentFromCloud(
  ownerUid: string,
  tournamentIdRaw: string,
  options?: { publicReadOnly?: boolean },
): Promise<LoadedCloudTournament> {
  const tournamentId = safeId(tournamentIdRaw, 'default', 0);
  const rootPath = `users/${ownerUid}/tournaments/${tournamentId}`;
  try {
    const res = await mysqlApiGet<Record<string, unknown>>('load_tournament', {
      uid: ownerUid,
      tournamentId,
      publicReadOnly: options?.publicReadOnly ? '1' : undefined,
    });

    if (!res || (res.found === false) || (res.exists === false)) {
      throw new Error('Saved tournament snapshot was not found.');
    }

    const container =
      parseMysqlObject<Record<string, unknown>>(res.tournament) ??
      parseMysqlObject<Record<string, unknown>>(res.data) ??
      res;

    const metaObj = parseMysqlObject<Record<string, unknown>>(container.meta);
    const meta = metaObj ? { ...container, ...metaObj } : container;

    const nestedState = parseMysqlObject<Record<string, unknown>>(
      container.state ?? container.payload,
    );
    const merged: Record<string, unknown> = nestedState ? { ...nestedState, ...meta } : meta;

    const normalizeDivisionFromMysql = (div: Division, idx: number): Division => {
      const raw = div as unknown as Record<string, unknown>;
      return {
        ...div,
        id: String(raw.id ?? `div-${idx}`),
        discipline: raw.discipline === 'kumite' ? 'kumite' : 'kata',
        minAge: parseMysqlNumber(raw.minAge, 0) ?? 0,
        maxAge: parseMysqlNumber(raw.maxAge, 99) ?? 99,
        maxWeight: parseMysqlNumber(raw.maxWeight, 999) ?? 999,
      };
    };

    const rawDivisions = parseMaybeJson<Division[]>(merged.divisions ?? res.divisions, []);
    const rawKataDivs = parseMaybeJson<Division[]>(merged.kataDivisions, []);
    const rawKumiteDivs = parseMaybeJson<Division[]>(merged.kumiteDivisions, []);

    const kataDivisions: Division[] = [];
    const kumiteDivisions: Division[] = [];
    if (Array.isArray(rawDivisions) && rawDivisions.length > 0) {
      rawDivisions.forEach((div, idx) => {
        if (!div || typeof div !== 'object') return;
        const cleanDiv = normalizeDivisionFromMysql(div, idx);
        if (cleanDiv.discipline === 'kumite') kumiteDivisions.push(cleanDiv);
        else kataDivisions.push(cleanDiv);
      });
    } else {
      if (Array.isArray(rawKataDivs)) {
        rawKataDivs.forEach((div, idx) => {
          if (div && typeof div === 'object') {
            kataDivisions.push(normalizeDivisionFromMysql({ ...div, discipline: 'kata' }, idx));
          }
        });
      }
      if (Array.isArray(rawKumiteDivs)) {
        rawKumiteDivs.forEach((div, idx) => {
          if (div && typeof div === 'object') {
            kumiteDivisions.push(normalizeDivisionFromMysql({ ...div, discipline: 'kumite' }, idx));
          }
        });
      }
    }

    const rawAthletes = options?.publicReadOnly
      ? []
      : parseMaybeJson<Athlete[]>(merged.athletes ?? res.athletes, []);
    const athletes: Athlete[] = Array.isArray(rawAthletes)
      ? rawAthletes
          .filter((a): a is Athlete => Boolean(a && typeof a === 'object'))
          .map((a, idx) => {
            const raw = a as unknown as Record<string, unknown>;
            return {
              ...a,
              id: String(raw.id ?? `ath-${idx}`),
              weight: parseMysqlNumber(raw.weight, 0) ?? 0,
            };
          })
      : [];

    const rawBrackets = parseMaybeJson<Array<Record<string, unknown>>>(
      merged.brackets ?? res.brackets,
      [],
    );
    const brackets: Bracket[] = Array.isArray(rawBrackets)
      ? rawBrackets
          .filter((br): br is Record<string, unknown> => Boolean(br && typeof br === 'object'))
          .map((br, idx) =>
            hydrateBracketFromFirestore(String(br.id ?? `brk-${idx}`), br),
          )
      : [];

    const kataScoringType = normalizeKataScoringType(
      merged.kataScoringType ?? merged.kata_scoring_type,
    );
    const repechageEnabled = parseMysqlBool(
      merged.repechageEnabled ?? merged.repechage_enabled,
      true,
    );
    const isFrozen = parseMysqlBool(
      merged.isFrozen ?? merged.is_frozen ?? merged.frozen,
      false,
    );
    const frozenAt =
      typeof merged.frozenAt === 'string' && merged.frozenAt
        ? merged.frozenAt
        : typeof merged.frozen_at === 'string' && merged.frozen_at
          ? merged.frozen_at
          : null;

    const rawLastUpdated = merged.lastUpdated ?? merged.last_updated ?? merged.updatedAt ?? merged.updated_at;
    const lastUpdated = parseMysqlTimestamp(rawLastUpdated, 0);

    const hasAnyDocs =
      kataDivisions.length > 0 ||
      kumiteDivisions.length > 0 ||
      athletes.length > 0 ||
      brackets.length > 0;
    const initialized = parseMysqlBool(merged.initialized, false) || hasAnyDocs;

    return {
      id: tournamentId,
      name: String(merged.name ?? tournamentId),
      kataScoringType,
      repechageEnabled,
      isFrozen,
      frozenAt,
      initialized,
      lastUpdated,
      state: {
        kataDivisions,
        kumiteDivisions,
        athletes,
        brackets,
        ageCutoffDate: merged.ageCutoffDate ? String(merged.ageCutoffDate) : undefined,
        repechageEnabled,
        frozen: isFrozen,
        frozenAt,
        initialized,
        lastUpdated,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, rootPath);
  }
}

export async function deleteTournamentFromCloud(
  uid: string,
  tournamentIdRaw: string,
): Promise<void> {
  const tournamentId = safeId(tournamentIdRaw, 'default', 0);
  const path = `users/${uid}/tournaments/${tournamentId}`;
  try {
    await mysqlApiPost('delete_tournament', { uid, tournamentId });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/**
 * Deletes every cloud tournament owned by `uid` via the MySQL PHP API.
 */
export async function deleteAllUserCloudData(uid: string): Promise<{ deletedTournaments: number }> {
  const rootPath = `users/${uid}`;
  try {
    const list = await listCloudTournaments(uid);
    for (const t of list) {
      await deleteTournamentFromCloud(uid, t.id);
    }
    return { deletedTournaments: list.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, rootPath);
  }
}
