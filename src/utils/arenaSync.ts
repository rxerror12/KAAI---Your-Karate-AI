import type { Bout, BoutSide, Bracket } from '../types';
import type { BoutCrowdHype } from './crowdHype';

export interface LiveArenaVideoReview {
  side: BoutSide;
  status: 'reviewing' | 'upheld' | 'rejected';
  requestedAt: number;
}

export interface LiveArenaWalkoutOverlay {
  active: boolean;
  triggeredAt: number;
  durationMs: number;
  tatami?: string | null;
  akaRecord?: string;
  aoRecord?: string;
}

export interface LiveArenaKumiteState {
  akaScore: number;
  aoScore: number;
  akaPenalties: number;
  aoPenalties: number;
  akaSenshu: boolean;
  aoSenshu: boolean;
  akaVrCard?: boolean;
  aoVrCard?: boolean;
  showVrBadges?: boolean;
  activeReview?: LiveArenaVideoReview | null;
  remainingSeconds: number;
  timerRunning: boolean;
  atoshiBarakuSeconds: number;
  pointGap: number;
  tieBreakRound?: number;
  medicalTimer?: {
    side: BoutSide;
    remainingSeconds: number;
    running: boolean;
  } | null;
}

export interface LiveArenaKataState {
  akaJudgeScores: Array<number | null>;
  aoJudgeScores: Array<number | null>;
  akaTotal: number;
  aoTotal: number;
  tieBreakRound?: number;
  judgingSystem?: 'scoring' | 'flags';
  flagScores?: { aka: number; ao: number };
}

export interface LiveArenaKataPoolStanding {
  athleteId: string;
  rank: number;
  name: string;
  dojo: string;
  judgeScores: Array<number | null>;
  totalScore: number;
  round2JudgeScores?: Array<number | null>;
  round2TotalScore?: number;
  tieBreakReason?: string | null;
  isUnresolvedTie?: boolean;
  hasRound2?: boolean;
}

export interface LiveArenaKataPoolState {
  divisionName: string;
  activeAthleteId: string;
  activeName: string;
  activeDojo: string;
  activeOrder: number;
  totalCompetitors: number;
  scoredCount: number;
  allScored: boolean;
  hasUnresolvedTies: boolean;
  activeJudgeScores: Array<number | null>;
  activeTotal: number;
  activeRound2JudgeScores?: Array<number | null>;
  activeRound2Total?: number;
  showRound2?: boolean;
  standings: LiveArenaKataPoolStanding[];
}

export interface LiveArenaSnapshot {
  updatedAt: number;
  mode: 'kumite' | 'kata' | 'idle';
  matNumber?: string;
  bout: Bout | null;
  divisionName: string;
  roundLabel: string;
  kumite?: LiveArenaKumiteState;
  kata?: LiveArenaKataState;
  kataPool?: LiveArenaKataPoolState;
  walkout?: LiveArenaWalkoutOverlay | null;
  crowdHype?: BoutCrowdHype | null;
  estimatedStartTime?: string | null;
}

export interface TatamiLiveEnvelope {
  matNumber: string;
  state: LiveArenaSnapshot;
  updatedAt: number;
}

export const TATAMI_LIVE_CHANNEL_NAME = 'kaai_tatami_live';
export const LIVE_MAT_STORAGE_KEY = 'kaai_live_mat_state';
export const LIVE_MAT_STORAGE_PREFIX = 'kaai_live_mat_state_';

const CHANNEL_NAME = 'kaai-arena-live-v1';
const STORAGE_KEY = 'kaai_live_arena_v1';

export function normalizeArenaMatKey(mat?: string | null): string {
  if (!mat) return '1';
  const digits = String(mat).match(/\d+/);
  if (digits) return digits[0];
  const cleaned = String(mat).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return cleaned || '1';
}

export function getLiveMatStorageKey(matNumber: string | number): string {
  return `${LIVE_MAT_STORAGE_PREFIX}${normalizeArenaMatKey(String(matNumber))}`;
}

let channel: BroadcastChannel | null = null;
function getChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return channel;
}

let tatamiLiveChannel: BroadcastChannel | null = null;
export function getTatamiLiveChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!tatamiLiveChannel) {
    try {
      tatamiLiveChannel = new BroadcastChannel(TATAMI_LIVE_CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return tatamiLiveChannel;
}

let activeArenaWindow: Window | null = null;

export function isArenaSpectatorMode(): boolean {
  if (typeof window === 'undefined') return false;

  // 1. URL search params (?arena=1)
  try {
    const search = new URLSearchParams(window.location.search);
    if (search.get('arena') === '1') return true;
  } catch {
    // Ignore URL parse error
  }

  // 2. Hash routing (critical for Electron file:// bundles: index.html#arena=1 or #/arena=1)
  const hash = window.location.hash || '';
  if (hash.includes('arena=1') || hash.includes('/arena')) return true;

  // 3. Named window fallback (when opened via window.open(..., 'ArenaSpectatorTV'))
  if (window.name === 'ArenaSpectatorTV') return true;

  return false;
}

export function getArenaSpectatorHref(options?: {
  matNumber?: string | null;
  ownerUid?: string | null;
  tournamentId?: string | null;
}): string {
  if (typeof window === 'undefined') return '?arena=1#arena=1';
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('arena', '1');
    if (options?.matNumber) {
      url.searchParams.set('mat', normalizeArenaMatKey(options.matNumber));
    }
    if (options?.ownerUid) {
      url.searchParams.set('owner', options.ownerUid);
    }
    if (options?.tournamentId) {
      url.searchParams.set('tournament', options.tournamentId);
    }
    url.hash = 'arena=1';
    return url.toString();
  } catch {
    return '?arena=1#arena=1';
  }
}

export function openArenaSpectatorWindow(): Window | null {
  if (typeof window === 'undefined') return null;

  // Focus existing window if open and not closed
  if (activeArenaWindow && !activeArenaWindow.closed) {
    try {
      activeArenaWindow.focus();
      return activeArenaWindow;
    } catch {
      activeArenaWindow = null;
    }
  }

  const href = getArenaSpectatorHref();
  const width = Math.min(1920, Math.max(1024, Math.floor(window.screen.availWidth * 0.85)));
  const height = Math.min(1080, Math.max(640, Math.floor(window.screen.availHeight * 0.85)));
  const left = Math.floor((window.screen.availWidth - width) / 2);
  const top = Math.floor((window.screen.availHeight - height) / 2);

  const features = `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes`;
  const win = window.open(href, 'ArenaSpectatorTV', features);

  if (win) {
    activeArenaWindow = win;
    try {
      win.focus();
    } catch {
      // Ignore focus error
    }

    // Push initial state immediately after DOM mounts in child
    const current = readStoredLiveArena();
    if (current) {
      window.setTimeout(() => {
        try {
          win.postMessage({ type: 'KAAI_LIVE_ARENA_UPDATE', payload: current }, '*');
        } catch {
          // Ignore postMessage error
        }
      }, 150);
    }
  }

  return win;
}

export function getBoutRoundLabel(bout: Bout, totalRounds: number): string {
  if (bout.isThirdPlace) return '3rd / 4th Place';
  const remaining = totalRounds - (bout.round - 1);
  if (remaining === 1) return 'Final';
  if (remaining === 2) return 'Semifinals';
  if (remaining === 3) return 'Quarterfinals';
  return `Round ${bout.round}`;
}

export function buildArenaSnapshotFromBout(bout: Bout, bracket: Bracket): LiveArenaSnapshot {
  const roundLabel = getBoutRoundLabel(bout, bracket.rounds.length);
  if (bracket.discipline === 'kata') {
    const isFlags =
      bout.winReason?.toLowerCase().includes('flag') ||
      (bout.kataScores &&
        Number.isInteger(bout.kataScores.aka.totalScore) &&
        Number.isInteger(bout.kataScores.ao.totalScore) &&
        bout.kataScores.aka.totalScore + bout.kataScores.ao.totalScore <= 5 &&
        bout.kataScores.aka.judgeScores.every((s) => s === null || s === 0 || s === 1));

    const akaScores = bout.kataScores?.aka.judgeScores ?? Array(5).fill(null);
    const aoScores = bout.kataScores?.ao.judgeScores ?? Array(5).fill(null);
    return {
      updatedAt: Date.now(),
      mode: 'kata',
      matNumber: normalizeArenaMatKey(bracket.tatami),
      bout,
      divisionName: bracket.divisionName,
      roundLabel,
      kata: {
        akaJudgeScores: akaScores,
        aoJudgeScores: aoScores,
        akaTotal: bout.kataScores?.aka.totalScore ?? 0,
        aoTotal: bout.kataScores?.ao.totalScore ?? 0,
        tieBreakRound: bout.tieBreakRound ?? 1,
        judgingSystem: isFlags ? 'flags' : 'scoring',
        flagScores: isFlags
          ? {
              aka: bout.kataScores?.aka.totalScore ?? 0,
              ao: bout.kataScores?.ao.totalScore ?? 0,
            }
          : undefined,
      },
    };
  }

  return {
    updatedAt: Date.now(),
    mode: 'kumite',
    matNumber: normalizeArenaMatKey(bracket.tatami),
    bout,
    divisionName: bracket.divisionName,
    roundLabel,
    kumite: {
      akaScore: bout.akaScore ?? 0,
      aoScore: bout.aoScore ?? 0,
      akaPenalties: bout.akaPenalties ?? 0,
      aoPenalties: bout.aoPenalties ?? 0,
      akaSenshu: Boolean(bout.akaSenshu),
      aoSenshu: Boolean(bout.aoSenshu),
      remainingSeconds: bout.remainingSeconds ?? bout.durationSeconds ?? 120,
      timerRunning: false,
      atoshiBarakuSeconds: bout.atoshiBarakuSeconds ?? 15,
      pointGap: bout.pointGap ?? 8,
      tieBreakRound: bout.tieBreakRound ?? 1,
    },
  };
}

function extractSnapshotFromStored(raw: string | null): LiveArenaSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<TatamiLiveEnvelope & LiveArenaSnapshot>;
    if (parsed && parsed.state && typeof parsed.state === 'object' && parsed.state.mode) {
      return {
        ...(parsed.state as LiveArenaSnapshot),
        matNumber: parsed.matNumber ?? parsed.state.matNumber,
        updatedAt:
          typeof parsed.updatedAt === 'number'
            ? parsed.updatedAt
            : typeof parsed.state.updatedAt === 'number'
              ? parsed.state.updatedAt
              : 0,
      };
    }
    if (parsed && typeof parsed.updatedAt === 'number' && parsed.mode) {
      return parsed as LiveArenaSnapshot;
    }
    return null;
  } catch {
    return null;
  }
}

export function readStoredLiveArena(matNumber?: string | null): LiveArenaSnapshot | null {
  if (typeof window === 'undefined') return null;
  const candidates: LiveArenaSnapshot[] = [];
  try {
    if (matNumber) {
      const matSnap = extractSnapshotFromStored(
        window.localStorage.getItem(getLiveMatStorageKey(matNumber)),
      );
      if (matSnap) candidates.push(matSnap);
    }
    const latestMatSnap = extractSnapshotFromStored(
      window.localStorage.getItem(LIVE_MAT_STORAGE_KEY),
    );
    if (latestMatSnap && (!matNumber || !latestMatSnap.matNumber || normalizeArenaMatKey(latestMatSnap.matNumber) === normalizeArenaMatKey(matNumber))) {
      candidates.push(latestMatSnap);
    }
    const legacySnap = extractSnapshotFromStored(window.localStorage.getItem(STORAGE_KEY));
    if (legacySnap && (!matNumber || !legacySnap.matNumber || normalizeArenaMatKey(legacySnap.matNumber) === normalizeArenaMatKey(matNumber))) {
      candidates.push(legacySnap);
    }
  } catch {
    // Ignore storage read error
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
  return candidates[0];
}

function pushToServer(_snapshot: LiveArenaSnapshot): void {
  // Static Firebase Hosting: cross-tab live Arena TV sync runs via BroadcastChannel("kaai_tatami_live") + localStorage.
}

export function publishLiveArena(snapshot: LiveArenaSnapshot): void {
  if (typeof window === 'undefined') return;
  const updatedAt = Date.now();
  const matNumber = normalizeArenaMatKey(
    snapshot.matNumber ?? snapshot.walkout?.tatami ?? '1',
  );
  const payload: LiveArenaSnapshot = {
    ...snapshot,
    matNumber,
    updatedAt,
  };
  const envelope: TatamiLiveEnvelope = {
    matNumber,
    state: payload,
    updatedAt,
  };

  try {
    const serializedEnvelope = JSON.stringify(envelope);
    window.localStorage.setItem(getLiveMatStorageKey(matNumber), serializedEnvelope);
    window.localStorage.setItem(LIVE_MAT_STORAGE_KEY, serializedEnvelope);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota issues
  }

  const tatamiCh = getTatamiLiveChannel();
  if (tatamiCh) {
    try {
      tatamiCh.postMessage(envelope);
    } catch {
      // Ignore broadcast issues
    }
  }

  const ch = getChannel();
  if (ch) {
    try {
      ch.postMessage(payload);
    } catch {
      // Ignore broadcast issues
    }
  }

  // Cross-window direct postMessage (CRITICAL for Electron & file:// where BroadcastChannel/storage events are blocked!)
  if (activeArenaWindow && !activeArenaWindow.closed) {
    try {
      activeArenaWindow.postMessage({ type: 'KAAI_LIVE_ARENA_UPDATE', payload }, '*');
    } catch {
      // Ignore postMessage error
    }
  }

  pushToServer(payload);
}

export function subscribeLiveArena(
  onUpdate: (snapshot: LiveArenaSnapshot) => void,
  enableServerPoll = false,
  options?: { matNumber?: string | null },
): () => void {
  const filterMat = options?.matNumber ? normalizeArenaMatKey(options.matNumber) : null;
  const initial = readStoredLiveArena(filterMat);
  if (initial) {
    onUpdate(initial);
  }

  let latestUpdatedAt = initial?.updatedAt ?? 0;
  const emitIfNewer = (snap: LiveArenaSnapshot | null | undefined) => {
    if (!snap || typeof snap.updatedAt !== 'number') return;
    if (
      filterMat &&
      snap.matNumber &&
      normalizeArenaMatKey(snap.matNumber) !== filterMat
    ) {
      return;
    }
    if (snap.updatedAt >= latestUpdatedAt) {
      latestUpdatedAt = snap.updatedAt;
      onUpdate(snap);
    }
  };

  // 1a. Primary Zero-Quota Channel: BroadcastChannel("kaai_tatami_live")
  const tatamiCh = getTatamiLiveChannel();
  const onTatamiMessage = (e: MessageEvent<TatamiLiveEnvelope | LiveArenaSnapshot>) => {
    const data = e.data;
    if (!data) return;
    if ('state' in data && data.state && typeof data.state === 'object') {
      emitIfNewer({
        ...data.state,
        matNumber: data.matNumber ?? data.state.matNumber,
        updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : data.state.updatedAt,
      });
    } else if ('mode' in data) {
      emitIfNewer(data);
    }
  };
  tatamiCh?.addEventListener('message', onTatamiMessage);

  // 1b. Legacy BroadcastChannel (backward compatibility)
  const ch = getChannel();
  const onBroadcastMessage = (e: MessageEvent<LiveArenaSnapshot>) => {
    emitIfNewer(e.data);
  };
  ch?.addEventListener('message', onBroadcastMessage);

  // 2. Storage event fallback on kaai_live_mat_state, kaai_live_mat_state_*, and legacy key
  const onStorage = (e: StorageEvent) => {
    if (!e.key || !e.newValue) return;
    const isRelevantKey =
      e.key === LIVE_MAT_STORAGE_KEY ||
      e.key === STORAGE_KEY ||
      e.key.startsWith(LIVE_MAT_STORAGE_PREFIX);
    if (!isRelevantKey) return;
    if (filterMat && e.key.startsWith(LIVE_MAT_STORAGE_PREFIX)) {
      if (e.key !== getLiveMatStorageKey(filterMat)) return;
    }
    emitIfNewer(extractSnapshotFromStored(e.newValue));
  };
  window.addEventListener('storage', onStorage);

  // 3. Direct window postMessage (CRITICAL for Electron and file:// popups)
  const onWindowMessage = (e: MessageEvent) => {
    if (e.data && e.data.type === 'KAAI_LIVE_ARENA_UPDATE' && e.data.payload) {
      emitIfNewer(e.data.payload as LiveArenaSnapshot);
    } else if (e.data && typeof e.data.updatedAt === 'number' && e.data.mode) {
      emitIfNewer(e.data as LiveArenaSnapshot);
    } else if (e.data && e.data.type === 'KAAI_SPECTATOR_READY') {
      const current = readStoredLiveArena(filterMat);
      if (current && e.source && typeof (e.source as Window).postMessage === 'function') {
        try {
          (e.source as Window).postMessage(
            { type: 'KAAI_LIVE_ARENA_UPDATE', payload: current },
            '*',
          );
        } catch {
          // Ignore postMessage error
        }
      }
    }
  };
  window.addEventListener('message', onWindowMessage);

  if (typeof window !== 'undefined' && window.opener) {
    try {
      window.opener.postMessage({ type: 'KAAI_SPECTATOR_READY' }, '*');
    } catch {
      // Ignore opener errors
    }
  }

  // 4. Local storage polling fallback (200ms) for Electron / file:// windows
  const localPollTimer = window.setInterval(() => {
    try {
      const latest = readStoredLiveArena(filterMat);
      if (latest && latest.updatedAt > latestUpdatedAt) {
        emitIfNewer(latest);
      }
    } catch {
      // Ignore read error
    }
  }, 200);

  void enableServerPoll;

  return () => {
    tatamiCh?.removeEventListener('message', onTatamiMessage);
    ch?.removeEventListener('message', onBroadcastMessage);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('message', onWindowMessage);
    window.clearInterval(localPollTimer);
  };
}
