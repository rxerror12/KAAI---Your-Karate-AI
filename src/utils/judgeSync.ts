/**
 * LOCKED WKF CONSENSUS & MYSQL JUDGE SYNC — DO NOT BREAK:
 * - JUDGE_INPUT_EXPIRY_MS = 4500 with [-10000ms, +4500ms) clock-skew tolerance
 * - Same-side mixed-point consensus picking highest point value (Yuko/Waza-ari/Ippon)
 * - Fast MySQL PHP API polling (150ms judge scores / 250ms mat session)
 * - Defensive MySQL/PHP type coercion so stringified decimals/booleans/dates never corrupt UI
 */
import type {
  BoutSide,
  Bracket,
  Division,
  JudgeConsensusEvent,
  JudgeHanteiVote,
  JudgeKataInput,
  JudgePointTap,
  JudgePointValue,
  JudgeRuntimeConfig,
  JudgeSlot,
  TournamentState,
} from '../types';
import { handleFirestoreError, OperationType } from '../lib/firebase';
import { loadTournamentFromCloud } from '../lib/firestoreSync';
import {
  getConfiguredAppBaseUrl,
  mysqlApiGet,
  mysqlApiPost,
  parseMaybeJson,
  parseMysqlBool,
  parseMysqlNumber,
  parseMysqlObject,
  parseMysqlTimestamp,
} from '../lib/mysqlApi';
import type { LiveArenaSnapshot } from './arenaSync';
import type { TaleOfTheTapeDoc } from './taleOfTheTape';

const ID_SAFE_RE = /[^a-zA-Z0-9_\-]/g;

export function safeFirestoreSegment(raw: string, fallback = 'item'): string {
  const cleaned = String(raw || '').trim().replace(ID_SAFE_RE, '-').slice(0, 100);
  return cleaned.length > 0 ? cleaned : fallback;
}

export function normalizeMatNumber(mat: string | null | undefined): string {
  if (!mat) return '1';
  const str = String(mat).trim();
  const digitMatch = str.match(/(\d+)/);
  if (digitMatch && digitMatch[1]) return digitMatch[1];
  return str || '1';
}

export function formatMatLabel(matNumberOrLabel: string | null | undefined): string {
  if (!matNumberOrLabel) return 'Tatami 1';
  const str = String(matNumberOrLabel).trim();
  if (/^\d+$/.test(str)) return `Tatami ${str}`;
  return str;
}

export function matchesMatNumber(
  bracketTatami: string | null | undefined,
  targetMat: string | null | undefined,
): boolean {
  if (!targetMat || targetMat === 'all') return true;
  if (!bracketTatami) return false;
  return (
    bracketTatami.trim().toLowerCase() === targetMat.trim().toLowerCase() ||
    normalizeMatNumber(bracketTatami) === normalizeMatNumber(targetMat)
  );
}

/* ==================== ACTIVE MAT SESSION SYNC ==================== */

export type ActiveMatSessionMode = 'pool_top4' | '1v1_points' | '1v1_flags' | 'kumite';

export interface BroadcastWalkoutDoc {
  active: boolean;
  triggeredAt: number;
  durationMs: number;
  tatami?: string;
  akaRecord?: string;
  aoRecord?: string;
}

export interface BroadcastVideoReviewDoc {
  side: 'aka' | 'ao';
  status: 'reviewing' | 'upheld' | 'rejected';
  requestedAt: number;
}

export interface BroadcastSponsorItem {
  id: string;
  name: string;
  tagline?: string;
  accentColor?: string;
  logoDataUrl?: string;
}

export interface BroadcastMatOverride {
  showStreamQr?: boolean;
  showSponsors?: boolean;
  sponsorBumpAt?: number;
  sponsorBumpIndex?: number;
}

export interface BroadcastProgramDoc {
  targetMat: string;
  showStreamQr?: boolean;
  showSponsors?: boolean;
  sponsorCycleSeconds?: number;
  sponsors?: BroadcastSponsorItem[];
  sponsorBumpAt?: number;
  sponsorBumpIndex?: number;
  matOverrides?: Record<string, BroadcastMatOverride>;
  updatedAt: number;
}

export interface ActiveMatSessionDoc {
  discipline: 'kata' | 'kumite';
  mode: ActiveMatSessionMode;
  divisionId: string;
  divisionName: string;
  boutId: string | null;
  competitorId: string | null;
  competitorName: string;
  dojo: string;
  akaName: string;
  aoName: string;
  round: number | string;
  matNumber: string;
  status: 'scoring' | 'locked';
  updatedAt: number;
  // Optional live broadcast overlay fields (OBS / YouTube Live)
  akaDojo?: string;
  aoDojo?: string;
  akaRecord?: string;
  aoRecord?: string;
  roundLabel?: string;
  akaScore?: number;
  aoScore?: number;
  akaPenalties?: number;
  aoPenalties?: number;
  akaSenshu?: boolean;
  aoSenshu?: boolean;
  remainingSeconds?: number;
  durationSeconds?: number;
  clockEndsAt?: number | null;
  atoshiBarakuSeconds?: number;
  pointGap?: number;
  isRunning?: boolean;
  winnerSide?: BoutSide | null;
  winnerName?: string;
  winReason?: string;
  kataTotal?: number;
  kataJudgeScores?: Array<number | null>;
  akaKataTotal?: number;
  aoKataTotal?: number;
  akaKataScores?: Array<number | null>;
  aoKataScores?: Array<number | null>;
  akaFlags?: number;
  aoFlags?: number;
  flagJudgeCount?: number;
  judgeFlagVotes?: Array<'aka' | 'ao' | null>;
  taleOfTheTape?: TaleOfTheTapeDoc | null;
  walkout?: BroadcastWalkoutDoc | null;
  videoReview?: BroadcastVideoReviewDoc | null;
  twoSecondSyncRuleEnabled?: boolean;
}

const LOCAL_MAT_BUS_CHANNEL = 'kaai_obs_live_channel_v1';
const LOCAL_MAT_STORAGE_PREFIX = 'kaai_obs_live_session_v1:';
const LOCAL_PROGRAM_STORAGE_KEY = 'kaai_obs_program_switch_v1';

let sharedLocalMatChannel: BroadcastChannel | null = null;
let apiBackoffUntilMs = 0;

function noteApiWriteError(context: string, path: string, error: unknown): void {
  const msg = String(error instanceof Error ? error.message : error).toLowerCase();
  if (msg.includes('quota') || msg.includes('http 429')) {
    apiBackoffUntilMs = Date.now() + 60 * 1000;
  }
  console.warn(`[${context}] Write failed for ${path}:`, error);
}

function isApiBackedOff(): boolean {
  return Date.now() < apiBackoffUntilMs;
}

function getLocalMatBusChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!sharedLocalMatChannel) {
    try {
      sharedLocalMatChannel = new BroadcastChannel(LOCAL_MAT_BUS_CHANNEL);
    } catch {
      return null;
    }
  }
  return sharedLocalMatChannel;
}

function getLocalMatStorageKey(matNumber: string): string {
  return `${LOCAL_MAT_STORAGE_PREFIX}${normalizeMatNumber(matNumber)}`;
}

function broadcastLocalMatSession(matNumber: string, payload: ActiveMatSessionDoc): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getLocalMatStorageKey(matNumber), JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors in restricted browser contexts
  }
  const ch = getLocalMatBusChannel();
  if (ch) {
    try {
      ch.postMessage({ matNumber: normalizeMatNumber(matNumber), payload });
    } catch {
      // Ignore BroadcastChannel errors
    }
  }
}

export function readLocalMatSession(matNumberRaw: string | number): ActiveMatSessionDoc | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getLocalMatStorageKey(String(matNumberRaw)));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveMatSessionDoc>;
    if (!parsed || typeof parsed !== 'object') return null;
    return normalizeActiveMatSessionDoc(parsed, normalizeMatNumber(String(matNumberRaw)));
  } catch {
    return null;
  }
}

export function normalizeActiveMatSessionDoc(
  data: Partial<ActiveMatSessionDoc>,
  fallbackMatNumber: string,
): ActiveMatSessionDoc {
  const raw = data as Record<string, unknown>;
  const discipline: 'kata' | 'kumite' = data.discipline === 'kumite' ? 'kumite' : 'kata';
  const mode: ActiveMatSessionMode =
    data.mode === 'pool_top4' ||
    data.mode === '1v1_points' ||
    data.mode === '1v1_flags' ||
    data.mode === 'kumite'
      ? data.mode
      : discipline === 'kumite'
        ? 'kumite'
        : 'pool_top4';
  const sanitizeNumArray = (arr: unknown): Array<number | null> | undefined => {
    const parsedArr = parseMaybeJson<unknown>(arr, arr);
    return Array.isArray(parsedArr)
      ? parsedArr.slice(0, 7).map((v) => parseMysqlNumber(v, null))
      : undefined;
  };
  const sanitizeFlagArray = (arr: unknown): Array<'aka' | 'ao' | null> | undefined => {
    const parsedArr = parseMaybeJson<unknown>(arr, arr);
    return Array.isArray(parsedArr)
      ? parsedArr.slice(0, 7).map((v) => (v === 'aka' || v === 'ao' ? v : null))
      : undefined;
  };
  const taleObj = parseMysqlObject<Record<string, unknown>>(raw.taleOfTheTape);
  const walkoutObj = parseMysqlObject<Record<string, unknown>>(raw.walkout);
  const videoReviewObj = parseMysqlObject<Record<string, unknown>>(raw.videoReview);
  const kataTotal = parseMysqlNumber(raw.kataTotal, null);
  const akaKataTotal = parseMysqlNumber(raw.akaKataTotal, null);
  const aoKataTotal = parseMysqlNumber(raw.aoKataTotal, null);
  const akaFlags = parseMysqlNumber(raw.akaFlags, null);
  const aoFlags = parseMysqlNumber(raw.aoFlags, null);
  const flagJudgeCount = parseMysqlNumber(raw.flagJudgeCount, null);

  return {
    discipline,
    mode,
    divisionId: String(data.divisionId ?? ''),
    divisionName: String(data.divisionName ?? ''),
    boutId: typeof data.boutId === 'string' && data.boutId ? data.boutId : null,
    competitorId:
      typeof data.competitorId === 'string' && data.competitorId ? data.competitorId : null,
    competitorName: String(data.competitorName ?? ''),
    dojo: String(data.dojo ?? ''),
    akaName: String(data.akaName ?? ''),
    aoName: String(data.aoName ?? ''),
    round: typeof data.round === 'number' || typeof data.round === 'string' ? data.round : 1,
    matNumber: normalizeMatNumber(data.matNumber ?? fallbackMatNumber),
    status: data.status === 'locked' ? 'locked' : 'scoring',
    updatedAt: parseMysqlTimestamp(raw.updatedAt, 0),
    akaDojo: typeof data.akaDojo === 'string' ? data.akaDojo : '',
    aoDojo: typeof data.aoDojo === 'string' ? data.aoDojo : '',
    akaRecord: typeof data.akaRecord === 'string' ? data.akaRecord : '',
    aoRecord: typeof data.aoRecord === 'string' ? data.aoRecord : '',
    roundLabel: typeof data.roundLabel === 'string' ? data.roundLabel : '',
    akaScore: parseMysqlNumber(raw.akaScore, 0) ?? 0,
    aoScore: parseMysqlNumber(raw.aoScore, 0) ?? 0,
    akaPenalties: parseMysqlNumber(raw.akaPenalties, 0) ?? 0,
    aoPenalties: parseMysqlNumber(raw.aoPenalties, 0) ?? 0,
    akaSenshu: parseMysqlBool(raw.akaSenshu, false),
    aoSenshu: parseMysqlBool(raw.aoSenshu, false),
    ...(raw.twoSecondSyncRuleEnabled !== undefined
      ? { twoSecondSyncRuleEnabled: parseMysqlBool(raw.twoSecondSyncRuleEnabled, true) }
      : {}),
    remainingSeconds: parseMysqlNumber(raw.remainingSeconds, 0) ?? 0,
    durationSeconds: parseMysqlNumber(raw.durationSeconds, 120) ?? 120,
    clockEndsAt: parseMysqlNumber(raw.clockEndsAt, null),
    atoshiBarakuSeconds: parseMysqlNumber(raw.atoshiBarakuSeconds, 15) ?? 15,
    pointGap: parseMysqlNumber(raw.pointGap, 8) ?? 8,
    isRunning: parseMysqlBool(raw.isRunning, false),
    winnerSide: data.winnerSide === 'aka' || data.winnerSide === 'ao' ? data.winnerSide : null,
    winnerName: typeof data.winnerName === 'string' ? data.winnerName : '',
    winReason: typeof data.winReason === 'string' ? data.winReason : '',
    kataTotal: kataTotal !== null ? kataTotal : undefined,
    kataJudgeScores: sanitizeNumArray(raw.kataJudgeScores),
    akaKataTotal: akaKataTotal !== null ? akaKataTotal : undefined,
    aoKataTotal: aoKataTotal !== null ? aoKataTotal : undefined,
    akaKataScores: sanitizeNumArray(raw.akaKataScores),
    aoKataScores: sanitizeNumArray(raw.aoKataScores),
    akaFlags: akaFlags !== null ? akaFlags : undefined,
    aoFlags: aoFlags !== null ? aoFlags : undefined,
    flagJudgeCount: flagJudgeCount !== null ? flagJudgeCount : undefined,
    judgeFlagVotes: sanitizeFlagArray(raw.judgeFlagVotes),
    taleOfTheTape: taleObj ? (taleObj as unknown as TaleOfTheTapeDoc) : null,
    walkout: walkoutObj
      ? {
          active: parseMysqlBool(walkoutObj.active, false),
          triggeredAt: parseMysqlTimestamp(walkoutObj.triggeredAt, 0),
          durationMs: parseMysqlNumber(walkoutObj.durationMs, 4500) || 4500,
          tatami:
            typeof walkoutObj.tatami === 'string' ? walkoutObj.tatami : undefined,
          akaRecord:
            typeof walkoutObj.akaRecord === 'string' ? walkoutObj.akaRecord : undefined,
          aoRecord:
            typeof walkoutObj.aoRecord === 'string' ? walkoutObj.aoRecord : undefined,
        }
      : null,
    videoReview:
      videoReviewObj &&
      (videoReviewObj.side === 'aka' || videoReviewObj.side === 'ao')
        ? {
            side: videoReviewObj.side,
            status:
              videoReviewObj.status === 'upheld' ||
              videoReviewObj.status === 'rejected'
                ? videoReviewObj.status
                : 'reviewing',
            requestedAt: parseMysqlTimestamp(videoReviewObj.requestedAt, 0),
          }
        : null,
  };
}

export function buildActiveMatSessionDocId(matNumber: string | number): string {
  return `mat_${safeFirestoreSegment(normalizeMatNumber(String(matNumber)), '1')}`;
}

/**
 * Sync the operator's currently active Kata competitor / Kata 1v1 bout / Kumite bout
 * to BOTH the instant local BroadcastChannel/localStorage bus (0ms, zero quota)
 * and Firestore users/{ownerUid}/tournaments/{tournamentId}/activeMatSessions/mat_{matNumber}.
 */
export async function publishActiveMatSession(
  ownerUid: string,
  tournamentIdRaw: string,
  matNumberRaw: string | number | null | undefined,
  session: Omit<ActiveMatSessionDoc, 'matNumber' | 'updatedAt'>,
  options?: { localOnly?: boolean },
): Promise<void> {
  const matNumber = normalizeMatNumber(matNumberRaw ? String(matNumberRaw) : '1');
  const payload: ActiveMatSessionDoc = {
    discipline: session.discipline,
    mode: session.mode,
    divisionId: String(session.divisionId ?? '').slice(0, 128),
    divisionName: String(session.divisionName ?? '').slice(0, 120),
    boutId: session.boutId ? String(session.boutId).slice(0, 128) : null,
    competitorId: session.competitorId ? String(session.competitorId).slice(0, 128) : null,
    competitorName: String(session.competitorName ?? '').slice(0, 120),
    dojo: String(session.dojo ?? '').slice(0, 120),
    akaName: String(session.akaName ?? '').slice(0, 120),
    aoName: String(session.aoName ?? '').slice(0, 120),
    round: session.round ?? 1,
    matNumber,
    status: session.status === 'locked' ? 'locked' : 'scoring',
    updatedAt: Date.now(),
    ...(session.akaDojo !== undefined ? { akaDojo: String(session.akaDojo).slice(0, 120) } : {}),
    ...(session.aoDojo !== undefined ? { aoDojo: String(session.aoDojo).slice(0, 120) } : {}),
    ...(session.akaRecord !== undefined ? { akaRecord: String(session.akaRecord).slice(0, 40) } : {}),
    ...(session.aoRecord !== undefined ? { aoRecord: String(session.aoRecord).slice(0, 40) } : {}),
    ...(session.roundLabel !== undefined ? { roundLabel: String(session.roundLabel).slice(0, 60) } : {}),
    ...(typeof session.akaScore === 'number' ? { akaScore: session.akaScore } : {}),
    ...(typeof session.aoScore === 'number' ? { aoScore: session.aoScore } : {}),
    ...(typeof session.akaPenalties === 'number' ? { akaPenalties: session.akaPenalties } : {}),
    ...(typeof session.aoPenalties === 'number' ? { aoPenalties: session.aoPenalties } : {}),
    ...(typeof session.akaSenshu === 'boolean' ? { akaSenshu: session.akaSenshu } : {}),
    ...(typeof session.aoSenshu === 'boolean' ? { aoSenshu: session.aoSenshu } : {}),
    ...(typeof session.remainingSeconds === 'number'
      ? { remainingSeconds: Math.max(0, Math.round(session.remainingSeconds)) }
      : {}),
    ...(typeof session.durationSeconds === 'number'
      ? { durationSeconds: Math.max(0, Math.round(session.durationSeconds)) }
      : {}),
    ...(session.clockEndsAt !== undefined ? { clockEndsAt: session.clockEndsAt } : {}),
    ...(typeof session.atoshiBarakuSeconds === 'number'
      ? { atoshiBarakuSeconds: Math.max(0, Math.round(session.atoshiBarakuSeconds)) }
      : {}),
    ...(typeof session.pointGap === 'number'
      ? { pointGap: Math.max(0, Math.round(session.pointGap)) }
      : {}),
    ...(typeof session.isRunning === 'boolean' ? { isRunning: session.isRunning } : {}),
    ...(session.winnerSide !== undefined ? { winnerSide: session.winnerSide } : {}),
    ...(session.winnerName !== undefined
      ? { winnerName: String(session.winnerName).slice(0, 120) }
      : {}),
    ...(session.winReason !== undefined
      ? { winReason: String(session.winReason).slice(0, 120) }
      : {}),
    ...(typeof session.kataTotal === 'number' ? { kataTotal: session.kataTotal } : {}),
    ...(Array.isArray(session.kataJudgeScores)
      ? { kataJudgeScores: session.kataJudgeScores.slice(0, 7) }
      : {}),
    ...(typeof session.akaKataTotal === 'number' ? { akaKataTotal: session.akaKataTotal } : {}),
    ...(typeof session.aoKataTotal === 'number' ? { aoKataTotal: session.aoKataTotal } : {}),
    ...(Array.isArray(session.akaKataScores)
      ? { akaKataScores: session.akaKataScores.slice(0, 7) }
      : {}),
    ...(Array.isArray(session.aoKataScores)
      ? { aoKataScores: session.aoKataScores.slice(0, 7) }
      : {}),
    ...(typeof session.akaFlags === 'number' ? { akaFlags: session.akaFlags } : {}),
    ...(typeof session.aoFlags === 'number' ? { aoFlags: session.aoFlags } : {}),
    ...(typeof session.flagJudgeCount === 'number' ? { flagJudgeCount: session.flagJudgeCount } : {}),
    ...(Array.isArray(session.judgeFlagVotes)
      ? { judgeFlagVotes: session.judgeFlagVotes.slice(0, 7) }
      : {}),
    ...(session.taleOfTheTape !== undefined ? { taleOfTheTape: session.taleOfTheTape } : {}),
    ...(session.walkout !== undefined ? { walkout: session.walkout } : {}),
    ...(session.videoReview !== undefined ? { videoReview: session.videoReview } : {}),
  };

  // Always update instant local bus first so same-computer Arena TV / OBS stays live offline
  broadcastLocalMatSession(matNumber, payload);

  if (options?.localOnly || isApiBackedOff()) return;

  const owner = ownerUid.trim();
  const tournamentId = safeFirestoreSegment(tournamentIdRaw, 'default');
  if (!owner || !tournamentId) return;

  const docId = buildActiveMatSessionDocId(matNumber);
  const obsMirrorId = `__obs_${docId}__`;
  const path = `users/${owner}/tournaments/${tournamentId}/activeMatSessions/${docId}`;

  const results = await Promise.allSettled([
    mysqlApiPost('publish_mat_session', {
      uid: owner,
      ownerUid: owner,
      tournamentId,
      docId,
      session: payload,
      ...payload,
    }),
    mysqlApiPost('submit_judge_score', {
      uid: owner,
      ownerUid: owner,
      tournamentId,
      docId: obsMirrorId,
      matNumber: obsMirrorId,
      boutOrDivisionId: obsMirrorId,
      judgeId: 99,
      discipline: payload.discipline,
      mode: payload.mode,
      session: payload,
      submittedAt: payload.updatedAt,
      updatedAt: payload.updatedAt,
    }),
  ]);
  if (results.every((r) => r.status === 'rejected')) {
    const firstErr = results[0].status === 'rejected' ? results[0].reason : new Error('Unknown write failure');
    noteApiWriteError('ActiveMatSession', path, firstErr);
  }
}

interface ObsMirrorCacheEntry {
  fetchedAt: number;
  inFlight: Promise<Array<Record<string, unknown>>> | null;
  rows: Array<Record<string, unknown>>;
}

const obsMirrorCache = new Map<string, ObsMirrorCacheEntry>();

async function fetchObsMirrorRows(
  owner: string,
  tournamentId: string,
): Promise<Array<Record<string, unknown>>> {
  const key = `${owner}__${tournamentId}`;
  const now = Date.now();
  let entry = obsMirrorCache.get(key);
  if (!entry) {
    entry = { fetchedAt: 0, inFlight: null, rows: [] };
    obsMirrorCache.set(key, entry);
  }
  if (entry.inFlight) return entry.inFlight;
  if (now - entry.fetchedAt < 150 && entry.rows.length > 0) {
    return entry.rows;
  }

  const req = (async () => {
    try {
      const res = await mysqlApiGet<unknown>('get_judge_scores', {
        uid: owner,
        ownerUid: owner,
        tournamentId,
      });
      const rawArr = Array.isArray(res)
        ? res
        : res && typeof res === 'object'
          ? ((res as { scores?: unknown; data?: unknown }).scores ??
              (res as { data?: unknown }).data ??
              [])
          : [];
      const parsed = parseMaybeJson<Array<Record<string, unknown>>>(rawArr, []);
      const rows = Array.isArray(parsed)
        ? parsed.filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
        : [];
      entry!.rows = rows;
      entry!.fetchedAt = Date.now();
      return rows;
    } finally {
      entry!.inFlight = null;
    }
  })();

  entry.inFlight = req;
  return req;
}

/**
 * Lightweight 1-second live timer heartbeat on the instant local broadcast bus.
 * Cloud OBS overlays sync clockEndsAt + isRunning cleanly without burning 1 Firestore write/sec.
 */
export async function publishActiveMatClockTick(
  _ownerUid: string,
  _tournamentIdRaw: string,
  matNumberRaw: string | number | null | undefined,
  remainingSeconds: number,
  isRunning: boolean,
): Promise<void> {
  const matNumber = normalizeMatNumber(matNumberRaw ? String(matNumberRaw) : '1');
  const safeRem = Math.max(0, Math.round(remainingSeconds));
  const now = Date.now();
  const clockEndsAt = isRunning && safeRem > 0 ? now + safeRem * 1000 : null;

  const existing = readLocalMatSession(matNumber);
  if (existing) {
    broadcastLocalMatSession(matNumber, {
      ...existing,
      remainingSeconds: safeRem,
      isRunning,
      clockEndsAt,
      updatedAt: now,
    });
  }
}

export function subscribeActiveMatSession(
  ownerUid: string,
  tournamentIdRaw: string,
  matNumberRaw: string | number,
  onUpdate: (session: ActiveMatSessionDoc | null) => void,
  onError?: (error: Error) => void,
  onMeta?: (meta: { source: 'local' | 'cloud' }) => void,
): () => void {
  const matNumber = normalizeMatNumber(String(matNumberRaw));
  let latestUpdatedAt = 0;
  let latestSource: 'local' | 'cloud' | null = null;

  const emitIfNewer = (next: ActiveMatSessionDoc | null, source: 'local' | 'cloud') => {
    if (!next) {
      if (latestUpdatedAt === 0 && latestSource === null) onUpdate(null);
      return;
    }
    if (
      next.updatedAt > latestUpdatedAt ||
      (next.updatedAt === latestUpdatedAt && (latestUpdatedAt === 0 || latestSource !== source))
    ) {
      latestUpdatedAt = next.updatedAt;
      latestSource = source;
      onMeta?.({ source });
      onUpdate(next);
    }
  };

  // 1) Instant local hydration (zero Firestore reads)
  const initialLocal = readLocalMatSession(matNumber);
  if (initialLocal) {
    emitIfNewer(initialLocal, 'local');
  }

  // 2) Same-browser real-time bus (works offline or when Firestore quota is exhausted)
  let bc: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel(LOCAL_MAT_BUS_CHANNEL);
      bc.onmessage = (ev: MessageEvent) => {
        const msg = ev.data as { matNumber?: string; payload?: Partial<ActiveMatSessionDoc> };
        if (msg?.matNumber === matNumber && msg.payload) {
          emitIfNewer(normalizeActiveMatSessionDoc(msg.payload, matNumber), 'local');
        }
      };
    }
  } catch {
    bc = null;
  }

  const onStorage = (ev: StorageEvent) => {
    if (ev.key !== getLocalMatStorageKey(matNumber) || !ev.newValue) return;
    try {
      const parsed = JSON.parse(ev.newValue) as Partial<ActiveMatSessionDoc>;
      emitIfNewer(normalizeActiveMatSessionDoc(parsed, matNumber), 'local');
    } catch {
      // Ignore malformed storage data
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }

  // 3) LocalStorage 200ms polling fallback so same-browser tabs/popups never stall even if storage/BroadcastChannel events are throttled
  const localPollTimer =
    typeof window !== 'undefined'
      ? window.setInterval(() => {
          const latest = readLocalMatSession(matNumber);
          if (latest && latest.updatedAt > latestUpdatedAt) {
            emitIfNewer(latest, 'local');
          }
        }, 200)
      : null;

  // 4) Cross-device MySQL PHP API sync (poll get_mat_session every 800ms)
  const owner = ownerUid.trim();
  const tournamentId = safeFirestoreSegment(tournamentIdRaw, 'default');
  if (!owner || !tournamentId) {
    if (!initialLocal) onUpdate(null);
    return () => {
      bc?.close();
      if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
      if (localPollTimer !== null) window.clearInterval(localPollTimer);
    };
  }

  let cancelled = false;
  let inFlightCount = 0;
  let nextSeq = 0;
  let latestAppliedSeq = 0;
  const docId = buildActiveMatSessionDocId(matNumber);
  const obsMirrorId = `__obs_${docId}__`;
  const path = `users/${owner}/tournaments/${tournamentId}/activeMatSessions/${docId}`;

  const pollRemote = async () => {
    if (cancelled || inFlightCount >= 3) return;
    const seq = ++nextSeq;
    inFlightCount += 1;
    try {
      const res = await mysqlApiGet<Record<string, unknown>>('get_mat_session', {
        uid: owner,
        ownerUid: owner,
        tournamentId,
        matNumber,
        docId,
      });
      if (cancelled || seq < latestAppliedSeq) return;
      let rawSession = parseMaybeJson<Partial<ActiveMatSessionDoc> | null>(
        res && typeof res === 'object'
          ? ((res as { session?: unknown; data?: unknown }).session ??
              (res as { data?: unknown }).data ??
              res)
          : null,
        null,
      );

      if (
        !rawSession ||
        typeof rawSession !== 'object' ||
        (res as { found?: boolean })?.found === false ||
        !('discipline' in rawSession || 'mode' in rawSession || 'updatedAt' in rawSession)
      ) {
        // Fallback: read mirrored OBS session row from MySQL judgeScores (used when api.php get_mat_session is absent/empty)
        const mirrorRows = await fetchObsMirrorRows(owner, tournamentId);
        if (cancelled || seq < latestAppliedSeq) return;
        const matched = mirrorRows
          .filter(
            (r) =>
              String(r.docId ?? '') === obsMirrorId ||
              String(r.matNumber ?? '') === obsMirrorId ||
              String(r.boutOrDivisionId ?? '') === obsMirrorId,
          )
          .sort((a, b) => Number(b.updatedAt ?? 0) - Number(a.updatedAt ?? 0))[0];
        rawSession = matched
          ? parseMaybeJson<Partial<ActiveMatSessionDoc> | null>(
              matched.session ?? matched,
              null,
            )
          : null;
      }

      if (seq < latestAppliedSeq) return;
      if (
        !rawSession ||
        typeof rawSession !== 'object' ||
        !('discipline' in rawSession || 'mode' in rawSession || 'updatedAt' in rawSession)
      ) {
        if (latestUpdatedAt === 0 && latestSource === null) onUpdate(null);
        return;
      }
      latestAppliedSeq = seq;
      const normalized = normalizeActiveMatSessionDoc(rawSession, matNumber);
      emitIfNewer(normalized, 'cloud');
    } catch (error) {
      if (!cancelled) {
        console.warn(`[ActiveMatSession] Poll error on ${path}:`, error);
        onError?.(error instanceof Error ? error : new Error(String(error)));
      }
    } finally {
      inFlightCount = Math.max(0, inFlightCount - 1);
    }
  };

  void pollRemote();
  const remotePollTimer =
    typeof window !== 'undefined' ? window.setInterval(() => void pollRemote(), 250) : null;

  return () => {
    cancelled = true;
    bc?.close();
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
    if (localPollTimer !== null) window.clearInterval(localPollTimer);
    if (remotePollTimer !== null) window.clearInterval(remotePollTimer);
  };
}

export function readLocalProgramSwitch(): BroadcastProgramDoc | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LOCAL_PROGRAM_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<BroadcastProgramDoc>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      targetMat: normalizeMatNumber(parsed.targetMat ?? '1'),
      showStreamQr: Boolean(parsed.showStreamQr),
      showSponsors: parsed.showSponsors !== undefined ? Boolean(parsed.showSponsors) : true,
      sponsorCycleSeconds:
        typeof parsed.sponsorCycleSeconds === 'number' && parsed.sponsorCycleSeconds >= 3
          ? parsed.sponsorCycleSeconds
          : 7,
      sponsors: Array.isArray(parsed.sponsors) ? parsed.sponsors : undefined,
      sponsorBumpAt: typeof parsed.sponsorBumpAt === 'number' ? parsed.sponsorBumpAt : 0,
      sponsorBumpIndex: typeof parsed.sponsorBumpIndex === 'number' ? parsed.sponsorBumpIndex : 0,
      matOverrides:
        parsed.matOverrides && typeof parsed.matOverrides === 'object' && !Array.isArray(parsed.matOverrides)
          ? parsed.matOverrides
          : undefined,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

function broadcastLocalProgramSwitch(payload: BroadcastProgramDoc): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCAL_PROGRAM_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore
  }
  const ch = getLocalMatBusChannel();
  if (ch) {
    try {
      ch.postMessage({ type: 'program_switch', program: payload });
    } catch {
      // ignore
    }
  }
}

/**
 * Director Switcher control: switch the main OBS Program feed (?overlay=1&mat=program)
 * to any active Tatami mat in one click (instant local bus + Cloud Firestore).
 */
export async function publishProgramSwitch(
  ownerUid: string,
  tournamentIdRaw: string,
  targetMatRaw: string | number,
  options?: {
    showStreamQr?: boolean;
    showSponsors?: boolean;
    sponsorCycleSeconds?: number;
    sponsors?: BroadcastSponsorItem[];
    sponsorBumpAt?: number;
    sponsorBumpIndex?: number;
    matOverrides?: Record<string, BroadcastMatOverride>;
  },
): Promise<void> {
  const targetMat = normalizeMatNumber(String(targetMatRaw));
  const existing = readLocalProgramSwitch();
  const payload: BroadcastProgramDoc = {
    targetMat,
    showStreamQr:
      options?.showStreamQr !== undefined
        ? options.showStreamQr
        : Boolean(existing?.showStreamQr),
    showSponsors:
      options?.showSponsors !== undefined
        ? options.showSponsors
        : existing?.showSponsors !== undefined
          ? existing.showSponsors
          : true,
    sponsorCycleSeconds:
      options?.sponsorCycleSeconds !== undefined
        ? options.sponsorCycleSeconds
        : existing?.sponsorCycleSeconds ?? 7,
    sponsors:
      options?.sponsors !== undefined ? options.sponsors : existing?.sponsors,
    sponsorBumpAt:
      options?.sponsorBumpAt !== undefined
        ? options.sponsorBumpAt
        : existing?.sponsorBumpAt ?? 0,
    sponsorBumpIndex:
      options?.sponsorBumpIndex !== undefined
        ? options.sponsorBumpIndex
        : existing?.sponsorBumpIndex ?? 0,
    matOverrides:
      options?.matOverrides !== undefined
        ? options.matOverrides
        : existing?.matOverrides,
    updatedAt: Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1),
  };

  broadcastLocalProgramSwitch(payload);

  if (isApiBackedOff()) return;

  const owner = ownerUid.trim();
  const tournamentId = safeFirestoreSegment(tournamentIdRaw, 'default');
  if (!owner || !tournamentId) return;

  const path = `users/${owner}/tournaments/${tournamentId}/activeMatSessions/program`;
  const results = await Promise.allSettled([
    mysqlApiPost('publish_mat_session', {
      uid: owner,
      ownerUid: owner,
      tournamentId,
      matNumber: 'program',
      docId: 'program',
      discipline: 'kumite',
      mode: 'kumite',
      programTargetMat: targetMat,
      showStreamQr: payload.showStreamQr,
      showSponsors: payload.showSponsors,
      sponsorCycleSeconds: payload.sponsorCycleSeconds,
      ...(payload.sponsors ? { broadcastSponsors: payload.sponsors } : {}),
      sponsorBumpAt: payload.sponsorBumpAt,
      sponsorBumpIndex: payload.sponsorBumpIndex,
      ...(payload.matOverrides ? { matOverrides: payload.matOverrides } : {}),
      status: 'scoring',
      updatedAt: payload.updatedAt,
    }),
    mysqlApiPost('submit_judge_score', {
      uid: owner,
      ownerUid: owner,
      tournamentId,
      docId: '__obs_program__',
      matNumber: '__obs_program__',
      boutOrDivisionId: '__obs_program__',
      judgeId: 98,
      discipline: 'kumite',
      mode: 'kumite',
      programTargetMat: targetMat,
      showStreamQr: payload.showStreamQr,
      showSponsors: payload.showSponsors,
      sponsorCycleSeconds: payload.sponsorCycleSeconds,
      ...(payload.sponsors ? { broadcastSponsors: payload.sponsors } : {}),
      sponsorBumpAt: payload.sponsorBumpAt,
      sponsorBumpIndex: payload.sponsorBumpIndex,
      ...(payload.matOverrides ? { matOverrides: payload.matOverrides } : {}),
      submittedAt: payload.updatedAt,
      updatedAt: payload.updatedAt,
    }),
  ]);
  if (results.every((r) => r.status === 'rejected')) {
    const firstErr = results[0].status === 'rejected' ? results[0].reason : new Error('Unknown write failure');
    noteApiWriteError('ProgramSwitch', path, firstErr);
  }
}

export async function publishMatBroadcastOverride(
  ownerUid: string,
  tournamentIdRaw: string,
  matNumberRaw: string | number,
  patch: BroadcastMatOverride,
  sponsors?: BroadcastSponsorItem[],
): Promise<void> {
  const matNum = normalizeMatNumber(String(matNumberRaw));
  const existing = readLocalProgramSwitch();
  const prevOverrides = existing?.matOverrides ?? {};
  const nextOverrides: Record<string, BroadcastMatOverride> = {
    ...prevOverrides,
    [matNum]: {
      ...(prevOverrides[matNum] ?? {}),
      ...patch,
    },
  };
  await publishProgramSwitch(ownerUid, tournamentIdRaw, existing?.targetMat ?? '1', {
    matOverrides: nextOverrides,
    ...(sponsors && sponsors.length > 0 ? { sponsors } : {}),
  });
}

export async function syncBroadcastSponsors(
  ownerUid: string,
  tournamentIdRaw: string,
  sponsors: BroadcastSponsorItem[],
): Promise<void> {
  const existing = readLocalProgramSwitch();
  await publishProgramSwitch(ownerUid, tournamentIdRaw, existing?.targetMat ?? '1', {
    sponsors,
  });
}

export async function triggerSponsorBumper(
  ownerUid: string,
  tournamentIdRaw: string,
  sponsorIndex = 0,
  targetMat?: string | number | null,
  sponsors?: BroadcastSponsorItem[],
): Promise<void> {
  const existing = readLocalProgramSwitch();
  const prevMax = Math.max(
    existing?.sponsorBumpAt ?? 0,
    ...(existing?.matOverrides
      ? Object.values(existing.matOverrides).map((o) => o?.sponsorBumpAt ?? 0)
      : [0]),
  );
  const bumpAt = Math.max(Date.now(), prevMax + 1);
  if (targetMat !== undefined && targetMat !== null && String(targetMat).trim() !== '') {
    await publishMatBroadcastOverride(
      ownerUid,
      tournamentIdRaw,
      targetMat,
      {
        sponsorBumpAt: bumpAt,
        sponsorBumpIndex: sponsorIndex,
      },
      sponsors,
    );
    return;
  }
  await publishProgramSwitch(ownerUid, tournamentIdRaw, existing?.targetMat ?? '1', {
    sponsorBumpAt: bumpAt,
    sponsorBumpIndex: sponsorIndex,
    ...(sponsors && sponsors.length > 0 ? { sponsors } : {}),
  });
}

export function subscribeProgramSwitch(
  ownerUid: string,
  tournamentIdRaw: string,
  onUpdate: (program: BroadcastProgramDoc) => void,
): () => void {
  let latestUpdatedAt = 0;

  const emitIfNewer = (next: BroadcastProgramDoc | null) => {
    if (!next) return;
    if (next.updatedAt >= latestUpdatedAt) {
      latestUpdatedAt = next.updatedAt;
      onUpdate(next);
    }
  };

  const initial = readLocalProgramSwitch();
  if (initial) {
    emitIfNewer(initial);
  } else {
    onUpdate({ targetMat: '1', showStreamQr: false, updatedAt: 0 });
  }

  let bc: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel(LOCAL_MAT_BUS_CHANNEL);
      bc.onmessage = (ev: MessageEvent) => {
        const msg = ev.data as { type?: string; program?: BroadcastProgramDoc };
        if (msg?.type === 'program_switch' && msg.program) {
          emitIfNewer(msg.program);
        }
      };
    }
  } catch {
    bc = null;
  }

  const onStorage = (ev: StorageEvent) => {
    if (ev.key !== LOCAL_PROGRAM_STORAGE_KEY || !ev.newValue) return;
    try {
      const parsed = JSON.parse(ev.newValue) as BroadcastProgramDoc;
      if (parsed && parsed.targetMat) emitIfNewer(parsed);
    } catch {
      // ignore
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage);
  }

  const localPollTimer =
    typeof window !== 'undefined'
      ? window.setInterval(() => {
          const latest = readLocalProgramSwitch();
          if (latest && latest.updatedAt > latestUpdatedAt) {
            emitIfNewer(latest);
          }
        }, 200)
      : null;

  const owner = ownerUid.trim();
  const tournamentId = safeFirestoreSegment(tournamentIdRaw, 'default');
  if (!owner || !tournamentId) {
    return () => {
      bc?.close();
      if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
      if (localPollTimer !== null) window.clearInterval(localPollTimer);
    };
  }

  let cancelled = false;
  let inFlight = false;
  const pollProgram = async () => {
    if (cancelled || inFlight) return;
    inFlight = true;
    try {
      const res = await mysqlApiGet<Record<string, unknown>>('get_mat_session', {
        uid: owner,
        ownerUid: owner,
        tournamentId,
        matNumber: 'program',
        docId: 'program',
      });
      if (cancelled) return;
      let data = parseMaybeJson<{
        programTargetMat?: string;
        matNumber?: string;
        showStreamQr?: boolean;
        showSponsors?: boolean;
        sponsorCycleSeconds?: number;
        broadcastSponsors?: BroadcastSponsorItem[];
        sponsorBumpAt?: number;
        sponsorBumpIndex?: number;
        matOverrides?: Record<string, BroadcastMatOverride>;
        updatedAt?: number;
      } | null>(
        res && typeof res === 'object'
          ? ((res as { session?: unknown; data?: unknown }).session ??
              (res as { data?: unknown }).data ??
              res)
          : null,
        null,
      );
      const primaryBumpAt = data ? parseMysqlTimestamp(data.sponsorBumpAt, 0) : 0;
      const primaryOverrides = data
        ? parseMysqlObject<Record<string, BroadcastMatOverride>>(data.matOverrides)
        : null;
      const primaryMissingExtras =
        !data ||
        typeof data !== 'object' ||
        (res as { found?: boolean })?.found === false ||
        (!data.programTargetMat && !data.matNumber) ||
        !primaryOverrides ||
        primaryBumpAt <= 0;

      if (primaryMissingExtras) {
        const mirrorRows = await fetchObsMirrorRows(owner, tournamentId);
        if (cancelled) return;
        const matched = mirrorRows
          .filter(
            (r) =>
              String(r.docId ?? '') === '__obs_program__' ||
              String(r.matNumber ?? '') === '__obs_program__' ||
              String(r.boutOrDivisionId ?? '') === '__obs_program__',
          )
          .sort((a, b) => Number(b.updatedAt ?? 0) - Number(a.updatedAt ?? 0))[0];
        if (matched) {
          const mirrorTs = parseMysqlTimestamp(matched.updatedAt, 0);
          const primaryTs = data ? parseMysqlTimestamp(data.updatedAt, 0) : 0;
          const mirrorBumpAt = parseMysqlTimestamp(matched.sponsorBumpAt, 0);
          const mirrorOverrides = parseMysqlObject<Record<string, BroadcastMatOverride>>(
            matched.matOverrides,
          );
          const mergedOverrides: Record<string, BroadcastMatOverride> | undefined =
            primaryOverrides || mirrorOverrides
              ? { ...(primaryOverrides ?? {}), ...(mirrorOverrides ?? {}) }
              : undefined;
          const mirrorData = {
            programTargetMat:
              typeof matched.programTargetMat === 'string'
                ? matched.programTargetMat
                : data?.programTargetMat,
            matNumber:
              typeof matched.matNumber === 'string' ? matched.matNumber : data?.matNumber,
            showStreamQr:
              matched.showStreamQr !== undefined
                ? parseMysqlBool(matched.showStreamQr, false)
                : data?.showStreamQr,
            showSponsors:
              matched.showSponsors !== undefined
                ? parseMysqlBool(matched.showSponsors, true)
                : data?.showSponsors,
            sponsorCycleSeconds:
              matched.sponsorCycleSeconds !== undefined
                ? parseMysqlNumber(matched.sponsorCycleSeconds, 7) ?? 7
                : data?.sponsorCycleSeconds,
            broadcastSponsors:
              parseMaybeJson<BroadcastSponsorItem[] | undefined>(
                matched.broadcastSponsors,
                undefined,
              ) ?? data?.broadcastSponsors,
            sponsorBumpAt: Math.max(primaryBumpAt, mirrorBumpAt),
            sponsorBumpIndex:
              mirrorBumpAt >= primaryBumpAt
                ? parseMysqlNumber(matched.sponsorBumpIndex, 0) ?? 0
                : parseMysqlNumber(data?.sponsorBumpIndex, 0) ?? 0,
            matOverrides: mergedOverrides,
            updatedAt: Math.max(mirrorTs, primaryTs, Date.now()),
          };
          if (
            !data ||
            (!data.programTargetMat && !data.matNumber) ||
            mirrorTs >= primaryTs ||
            mirrorBumpAt > primaryBumpAt ||
            (!primaryOverrides && Boolean(mirrorOverrides))
          ) {
            data = mirrorData;
          }
        }
      }
      if (!data || typeof data !== 'object') return;
      if (!data.programTargetMat && !data.matNumber) return;
      const parsedSponsors = parseMaybeJson<BroadcastSponsorItem[] | undefined>(
        data.broadcastSponsors,
        undefined,
      );
      const parsedOverrides =
        parseMysqlObject<Record<string, BroadcastMatOverride>>(data.matOverrides) ?? undefined;
      emitIfNewer({
        targetMat: normalizeMatNumber(data.programTargetMat ?? data.matNumber ?? '1'),
        showStreamQr: parseMysqlBool(data.showStreamQr, false),
        showSponsors: parseMysqlBool(data.showSponsors, true),
        sponsorCycleSeconds: parseMysqlNumber(data.sponsorCycleSeconds, 7) ?? 7,
        sponsors: Array.isArray(parsedSponsors) ? parsedSponsors : undefined,
        sponsorBumpAt: parseMysqlTimestamp(data.sponsorBumpAt, 0),
        sponsorBumpIndex: parseMysqlNumber(data.sponsorBumpIndex, 0) ?? 0,
        matOverrides: parsedOverrides,
        updatedAt: parseMysqlTimestamp(data.updatedAt, Date.now()),
      });
    } catch {
      // Non-fatal; local program switch continues working
    } finally {
      inFlight = false;
    }
  };

  void pollProgram();
  const remotePollTimer =
    typeof window !== 'undefined' ? window.setInterval(() => void pollProgram(), 800) : null;

  return () => {
    cancelled = true;
    bc?.close();
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
    if (localPollTimer !== null) window.clearInterval(localPollTimer);
    if (remotePollTimer !== null) window.clearInterval(remotePollTimer);
  };
}

/* ==================== JUDGE SCORES SUBCOLLECTION ==================== */

export type FirestoreJudgeScoreMode =
  | 'kata_pool'
  | 'kata_points'
  | 'kata_flags'
  | 'kumite'
  | 'hantei';

export type JudgeCallType = 'points' | 'penalty' | 'hantei' | 'flag' | null;

export interface FirestoreJudgeScoreDoc {
  docId: string;
  judgeId: JudgeSlot;
  discipline: 'kata' | 'kumite';
  competitorId: string | null;
  score: number | null;
  flag: BoutSide | null;
  call: string | null;
  callType: JudgeCallType;
  matNumber: string;
  boutOrDivisionId: string;
  mode: FirestoreJudgeScoreMode;
  side: BoutSide | null;
  points: JudgePointValue | null;
  hantei: BoutSide | null;
  submittedAt: number;
  updatedAt: number;
}

export interface SubmitFirestoreJudgeScoreInput {
  ownerUid: string;
  tournamentId: string;
  boutOrDivisionId: string;
  judgeId: JudgeSlot;
  discipline?: 'kata' | 'kumite';
  competitorId?: string | null;
  score?: number | null;
  flag?: BoutSide | null;
  call?: string | null;
  callType?: JudgeCallType;
  matNumber: string;
  mode: FirestoreJudgeScoreMode;
  side?: BoutSide | null;
  points?: JudgePointValue | null;
  hantei?: BoutSide | null;
}

export function buildMatJudgeScoreDocId(matNumberRaw: string | number, judgeId: JudgeSlot): string {
  const matNum = safeFirestoreSegment(normalizeMatNumber(String(matNumberRaw)), '1');
  return `mat_${matNum}_judge_${judgeId}`;
}

export function buildJudgeScoreDocId(boutOrDivisionId: string, judgeId: JudgeSlot): string {
  return `${safeFirestoreSegment(boutOrDivisionId, 'active')}_${judgeId}`;
}

export function calcTrimmedKataTotal(scores: Array<number | null>): {
  trimmedTotal: number;
  fullSum: number;
  validCount: number;
  droppedIndices: Set<number>;
} {
  const validPairs = scores
    .map((val, idx) => ({ val, idx }))
    .filter((p): p is { val: number; idx: number } => typeof p.val === 'number' && !Number.isNaN(p.val));

  const validCount = validPairs.length;
  const fullSum = Math.round(validPairs.reduce((acc, p) => acc + p.val, 0) * 10) / 10;
  const droppedIndices = new Set<number>();

  if (validCount < 5) {
    return { trimmedTotal: fullSum, fullSum, validCount, droppedIndices };
  }

  let minIdx = validPairs[0].idx;
  let maxIdx = validPairs[0].idx;
  let minVal = validPairs[0].val;
  let maxVal = validPairs[0].val;

  for (const p of validPairs) {
    if (p.val < minVal) {
      minVal = p.val;
      minIdx = p.idx;
    }
    if (p.val > maxVal) {
      maxVal = p.val;
      maxIdx = p.idx;
    }
  }

  if (minIdx === maxIdx) {
    droppedIndices.add(validPairs[0].idx);
    droppedIndices.add(validPairs[validPairs.length - 1].idx);
  } else {
    droppedIndices.add(minIdx);
    droppedIndices.add(maxIdx);
  }

  const middleSum = validPairs
    .filter((p) => !droppedIndices.has(p.idx))
    .reduce((acc, p) => acc + p.val, 0);

  return {
    trimmedTotal: Math.round(middleSum * 10) / 10,
    fullSum,
    validCount,
    droppedIndices,
  };
}

/**
 * Write a single judge's live score/flag/call/hantei to:
 * users/{owner}/tournaments/{tournamentId}/judgeScores/mat_{matNumber}_judge_{judgeId}
 * Prevents concurrent overwrites across all 5 judges on a mat.
 */
export async function submitFirestoreJudgeScore(
  input: SubmitFirestoreJudgeScoreInput,
): Promise<FirestoreJudgeScoreDoc> {
  const owner = input.ownerUid.trim();
  const tournamentId = safeFirestoreSegment(input.tournamentId, 'default');
  const matNumber = normalizeMatNumber(input.matNumber);
  const boutOrDivisionId = safeFirestoreSegment(input.boutOrDivisionId, `mat_${matNumber}`);
  const docId = buildMatJudgeScoreDocId(matNumber, input.judgeId);
  const path = `users/${owner}/tournaments/${tournamentId}/judgeScores/${docId}`;
  const now = Date.now();
  const discipline: 'kata' | 'kumite' =
    input.discipline ??
    (input.mode === 'kumite' || input.mode === 'hantei' ? 'kumite' : 'kata');

  const payload: Omit<FirestoreJudgeScoreDoc, 'docId'> = {
    judgeId: input.judgeId,
    discipline,
    competitorId: input.competitorId ?? null,
    score: typeof input.score === 'number' && !Number.isNaN(input.score) ? input.score : null,
    flag: input.flag ?? null,
    call: input.call ? String(input.call).slice(0, 40) : null,
    callType: input.callType ?? null,
    matNumber,
    boutOrDivisionId,
    mode: input.mode,
    side: input.side ?? null,
    points: input.points ?? null,
    hantei: input.hantei ?? null,
    submittedAt: now,
    updatedAt: now,
  };

  try {
    await mysqlApiPost('submit_judge_score', {
      uid: owner,
      ownerUid: owner,
      tournamentId,
      docId,
      ...payload,
    });
    return { docId, ...payload };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeFirestoreJudgeScores(
  ownerUid: string,
  tournamentIdRaw: string,
  onUpdate: (scores: FirestoreJudgeScoreDoc[]) => void,
  onError?: (error: Error) => void,
): () => void {
  const owner = ownerUid.trim();
  const tournamentId = safeFirestoreSegment(tournamentIdRaw, 'default');
  if (!owner || !tournamentId) {
    onUpdate([]);
    return () => {};
  }

  const colPath = `users/${owner}/tournaments/${tournamentId}/judgeScores`;
  let cancelled = false;
  let inFlightCount = 0;
  let nextSeq = 0;
  let latestAppliedSeq = 0;

  const pollScores = async () => {
    if (cancelled || inFlightCount >= 3) return;
    const seq = ++nextSeq;
    inFlightCount += 1;
    try {
      const res = await mysqlApiGet<unknown>('get_judge_scores', {
        uid: owner,
        ownerUid: owner,
        tournamentId,
      });
      if (cancelled || seq < latestAppliedSeq) return;
      latestAppliedSeq = seq;
      const rawArr = Array.isArray(res)
        ? res
        : res && typeof res === 'object'
          ? ((res as { scores?: unknown; data?: unknown }).scores ??
              (res as { data?: unknown }).data ??
              [])
          : [];
      const parsedArr = parseMaybeJson<Array<Partial<FirestoreJudgeScoreDoc> & { id?: string }>>(
        rawArr,
        [],
      );
      const list: FirestoreJudgeScoreDoc[] = [];
      for (const data of Array.isArray(parsedArr) ? parsedArr : []) {
        if (!data || typeof data !== 'object') continue;
        const rawDocId = String(data.docId ?? data.id ?? '');
        const rawMat = String(data.matNumber ?? '');
        if (rawDocId.startsWith('__obs_') || rawMat.startsWith('__obs_')) continue;
        const judgeNum = parseMysqlNumber(data.judgeId, 0) ?? 0;
        if (![1, 2, 3, 4, 5].includes(judgeNum)) continue;
        const mode: FirestoreJudgeScoreMode =
          data.mode === 'kata_pool' ||
          data.mode === 'kata_points' ||
          data.mode === 'kata_flags' ||
          data.mode === 'kumite' ||
          data.mode === 'hantei'
            ? data.mode
            : data.discipline === 'kumite'
              ? 'kumite'
              : 'kata_pool';
        const discipline: 'kata' | 'kumite' =
          data.discipline === 'kumite' || data.discipline === 'kata'
            ? data.discipline
            : mode === 'kumite' || mode === 'hantei'
              ? 'kumite'
              : 'kata';
        const submittedAt =
          parseMysqlTimestamp(data.submittedAt, 0) ||
          parseMysqlTimestamp(data.updatedAt, 0);
        const updatedAt = parseMysqlTimestamp(data.updatedAt, submittedAt);
        const matNumber = normalizeMatNumber(data.matNumber);
        const docId = String(
          data.docId ?? data.id ?? buildMatJudgeScoreDocId(matNumber, judgeNum as JudgeSlot),
        );
        const numericScore = parseMysqlNumber(data.score, null);
        const numericPoints = parseMysqlNumber(data.points, null);

        list.push({
          docId,
          judgeId: judgeNum as JudgeSlot,
          discipline,
          competitorId: typeof data.competitorId === 'string' && data.competitorId ? data.competitorId : null,
          score: numericScore,
          flag: data.flag === 'aka' || data.flag === 'ao' ? data.flag : null,
          call: typeof data.call === 'string' && data.call ? data.call : null,
          callType:
            data.callType === 'points' ||
            data.callType === 'penalty' ||
            data.callType === 'hantei' ||
            data.callType === 'flag'
              ? data.callType
              : null,
          matNumber,
          boutOrDivisionId: String(data.boutOrDivisionId ?? ''),
          mode,
          side: data.side === 'aka' || data.side === 'ao' ? data.side : null,
          points:
            numericPoints === 1 || numericPoints === 2 || numericPoints === 3
              ? (numericPoints as JudgePointValue)
              : null,
          hantei: data.hantei === 'aka' || data.hantei === 'ao' ? data.hantei : null,
          submittedAt,
          updatedAt,
        });
      }
      list.sort((a, b) => b.submittedAt - a.submittedAt);
      onUpdate(list);
    } catch (error) {
      if (!cancelled) {
        console.warn(`[JudgeSync] Poll error on ${colPath}:`, error);
        onError?.(error instanceof Error ? error : new Error(String(error)));
      }
    } finally {
      inFlightCount = Math.max(0, inFlightCount - 1);
    }
  };

  void pollScores();
  const pollTimer =
    typeof window !== 'undefined' ? window.setInterval(() => void pollScores(), 150) : null;

  return () => {
    cancelled = true;
    if (pollTimer !== null) window.clearInterval(pollTimer);
  };
}

/**
 * Clear all judge submissions for a specific mat (mat_{matNumber}_judge_1..5)
 * via the MySQL PHP API (`clear_judge_scores`).
 */
export async function clearFirestoreJudgeScoresForMat(
  ownerUid: string,
  tournamentIdRaw: string,
  matNumberRaw: string | number | null | undefined,
  _currentScores?: FirestoreJudgeScoreDoc[],
): Promise<void> {
  const owner = ownerUid.trim();
  const tournamentId = safeFirestoreSegment(tournamentIdRaw, 'default');
  if (!owner || !tournamentId) return;

  const matNumber = normalizeMatNumber(matNumberRaw ? String(matNumberRaw) : '1');
  try {
    await mysqlApiPost('clear_judge_scores', {
      uid: owner,
      ownerUid: owner,
      tournamentId,
      matNumber,
    });
  } catch (error) {
    console.warn(`[JudgeSync] Failed clearing judgeScores for mat ${matNumber}:`, error);
  }
}

export async function clearFirestoreJudgeScoresForTarget(
  ownerUid: string,
  tournamentIdRaw: string,
  boutOrDivisionIdRaw: string,
  _currentScores?: FirestoreJudgeScoreDoc[],
  matNumberRaw?: string | number | null,
): Promise<void> {
  const owner = ownerUid.trim();
  const tournamentId = safeFirestoreSegment(tournamentIdRaw, 'default');
  const boutOrDivisionId = safeFirestoreSegment(boutOrDivisionIdRaw, 'active');
  if (!owner || !tournamentId) return;

  const matNumber = matNumberRaw ? normalizeMatNumber(String(matNumberRaw)) : undefined;
  try {
    await mysqlApiPost('clear_judge_scores', {
      uid: owner,
      ownerUid: owner,
      tournamentId,
      matNumber,
      boutOrDivisionId,
    });
  } catch (error) {
    console.warn(`[JudgeSync] Clear warning on ${boutOrDivisionId}:`, error);
  }
}

export interface LiveCloudTournamentSnapshot {
  tournamentName: string;
  isFrozen: boolean;
  kataScoringType: string;
  repechageEnabled: boolean;
  brackets: Bracket[];
  divisions: Division[];
  state: TournamentState;
}

/**
 * Poll the MySQL PHP API (`load_tournament`) for tournament metadata, brackets,
 * and divisions (zero login required for judges / spectators).
 */
export function subscribeFirestoreTournamentLive(
  ownerUid: string,
  tournamentIdRaw: string,
  onUpdate: (snap: LiveCloudTournamentSnapshot) => void,
  onError?: (error: Error) => void,
  onConnectionChange?: (connected: boolean) => void,
): () => void {
  const owner = ownerUid.trim();
  const tournamentId = safeFirestoreSegment(tournamentIdRaw, 'default');
  if (!owner || !tournamentId) {
    onConnectionChange?.(false);
    return () => {};
  }

  let cancelled = false;
  let inFlight = false;

  const pollTournament = async () => {
    if (cancelled || inFlight) return;
    inFlight = true;
    try {
      const loaded = await loadTournamentFromCloud(owner, tournamentId, { publicReadOnly: true });
      if (cancelled) return;
      onConnectionChange?.(true);
      onUpdate({
        tournamentName: loaded.name,
        isFrozen: loaded.isFrozen,
        kataScoringType: loaded.kataScoringType,
        repechageEnabled: loaded.repechageEnabled,
        brackets: loaded.state.brackets,
        divisions: [...loaded.state.kataDivisions, ...loaded.state.kumiteDivisions],
        state: loaded.state,
      });
    } catch (error) {
      if (!cancelled) {
        onConnectionChange?.(false);
        onError?.(error instanceof Error ? error : new Error(String(error)));
      }
    } finally {
      inFlight = false;
    }
  };

  void pollTournament();
  const pollTimer =
    typeof window !== 'undefined' ? window.setInterval(() => void pollTournament(), 4000) : null;

  return () => {
    cancelled = true;
    if (pollTimer !== null) window.clearInterval(pollTimer);
  };
}

/**
 * Derive legacy JudgePointTap / JudgeHanteiVote / JudgeKataInput shapes from
 * Firestore judgeScores docs so existing UI strips render live seamlessly.
 */
export function judgeDocsToTaps(docs: FirestoreJudgeScoreDoc[]): JudgePointTap[] {
  return docs
    .filter((d) => d.mode === 'kumite' && d.side && d.points && d.callType !== 'penalty')
    .map((d) => ({
      id: `${d.docId}_${d.submittedAt}`,
      tatami: formatMatLabel(d.matNumber),
      boutId: d.boutOrDivisionId || null,
      judgeSlot: d.judgeId,
      side: d.side as BoutSide,
      points: d.points as JudgePointValue,
      createdAt: d.submittedAt,
    }));
}

export function judgeDocsToHanteiVotes(docs: FirestoreJudgeScoreDoc[]): JudgeHanteiVote[] {
  return docs
    .filter((d) => d.hantei === 'aka' || d.hantei === 'ao')
    .map((d) => ({
      id: d.docId,
      tatami: formatMatLabel(d.matNumber),
      boutId: d.boutOrDivisionId || null,
      judgeSlot: d.judgeId,
      side: d.hantei as BoutSide,
      updatedAt: d.submittedAt,
    }));
}

export function judgeDocsToKataInputs(docs: FirestoreJudgeScoreDoc[]): JudgeKataInput[] {
  return docs
    .filter(
      (d) =>
        d.discipline === 'kata' ||
        d.mode === 'kata_points' ||
        d.mode === 'kata_flags' ||
        d.mode === 'kata_pool',
    )
    .map((d) => ({
      id: d.docId,
      tatami: formatMatLabel(d.matNumber),
      boutId: d.boutOrDivisionId || null,
      judgeSlot: d.judgeId,
      side: (d.side ?? d.flag ?? 'aka') as BoutSide,
      score: d.score,
      flagSide: d.flag,
      updatedAt: d.submittedAt,
    }));
}

/** Active lifetime (with server-authoritative clock-skew tolerance) for Kumite remote judge inputs. */
export const JUDGE_INPUT_EXPIRY_MS = 4500;

export function isJudgeInputActive(
  submittedAt: number,
  nowMs: number = Date.now(),
  expiryMs: number = JUDGE_INPUT_EXPIRY_MS,
): boolean {
  if (!submittedAt || Number.isNaN(submittedAt)) return false;
  const age = nowMs - submittedAt;
  return age >= -10000 && age < expiryMs;
}

/**
 * Evaluate WKF same-side sync consensus purely client-side.
 * Any 2+ distinct judges tapping the same bout and competitor side (AKA or AO)
 * within windowMs trigger consensus using the highest point value tapped.
 */
export function computeTwoSecondConsensus(
  taps: JudgePointTap[],
  windowMs = JUDGE_INPUT_EXPIRY_MS,
  nowMs: number = Date.now(),
): JudgeConsensusEvent[] {
  const active = taps
    .filter((t) => isJudgeInputActive(t.createdAt, nowMs, windowMs))
    .sort((a, b) => b.createdAt - a.createdAt);
  const events: JudgeConsensusEvent[] = [];
  const usedGroups = new Set<string>();

  for (let i = 0; i < active.length; i++) {
    const anchor = active[i];
    const matching = active.filter(
      (t) =>
        (t.boutId || '') === (anchor.boutId || '') &&
        t.side === anchor.side &&
        Math.abs(t.createdAt - anchor.createdAt) <= windowMs,
    );

    // Keep the most recent tap per distinct judge slot (prefer higher points on exact timestamp tie)
    const latestBySlot = new Map<JudgeSlot, JudgePointTap>();
    for (const tap of matching) {
      const existing = latestBySlot.get(tap.judgeSlot);
      if (
        !existing ||
        tap.createdAt > existing.createdAt ||
        (tap.createdAt === existing.createdAt && tap.points > existing.points)
      ) {
        latestBySlot.set(tap.judgeSlot, tap);
      }
    }

    const slots = Array.from(latestBySlot.keys()).sort((a, b) => a - b);
    if (slots.length >= 2) {
      const dedupedTaps = slots.map((s) => latestBySlot.get(s)!);
      const highestPoints = Math.max(...dedupedTaps.map((m) => m.points)) as JudgePointValue;
      const latestTs = Math.max(...dedupedTaps.map((m) => m.createdAt));
      const key = `${anchor.boutId || 'none'}_${anchor.side}_${slots.join('-')}_${Math.floor(latestTs / windowMs)}`;
      if (usedGroups.has(key)) continue;
      usedGroups.add(key);
      events.push({
        id: key,
        tatami: anchor.tatami,
        boutId: anchor.boutId,
        side: anchor.side,
        points: highestPoints,
        judgeSlots: slots,
        breakdown: dedupedTaps.map((m) => ({ judgeSlot: m.judgeSlot, points: m.points })),
        triggeredAt: latestTs,
      });
    }
  }
  return events;
}

export interface JudgeStateResponse {
  config: JudgeRuntimeConfig;
  taps: JudgePointTap[];
  consensuses: JudgeConsensusEvent[];
  hanteiVotes: JudgeHanteiVote[];
  kataInputs: JudgeKataInput[];
  arenaSnapshot: LiveArenaSnapshot | null;
  state: TournamentState;
  serverTime: number;
}

export async function updateServerJudgeSettings(
  _patch: Partial<JudgeRuntimeConfig>,
): Promise<JudgeRuntimeConfig | null> {
  return null;
}

export function buildJudgeCloudUrl(params: {
  baseUrl?: string;
  ownerUid: string;
  tournamentId: string;
  matNumber: string | number;
  judgeId?: JudgeSlot | 'any';
}): string {
  const origin =
    params.baseUrl?.trim().replace(/\/+$/, '') || getConfiguredAppBaseUrl();
  const matNum = normalizeMatNumber(String(params.matNumber));
  const queryParts = new URLSearchParams();
  queryParts.set('judge', '1');
  if (params.ownerUid) queryParts.set('owner', params.ownerUid);
  if (params.tournamentId) queryParts.set('tournament', params.tournamentId);
  queryParts.set('mat', matNum);
  if (params.judgeId && params.judgeId !== 'any') {
    queryParts.set('judgeId', String(params.judgeId));
  }
  return origin ? `${origin}/?${queryParts.toString()}` : `?${queryParts.toString()}`;
}
