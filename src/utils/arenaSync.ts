import type { Bout, BoutSide, Bracket } from '../types';
import type { BoutCrowdHype } from './crowdHype';
import { hasActiveBackendServer, resolveApiUrl } from './serverEndpoint';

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

const CHANNEL_NAME = 'kaai-arena-live-v1';
const STORAGE_KEY = 'kaai_live_arena_v1';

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

export function getArenaSpectatorHref(): string {
  if (typeof window === 'undefined') return '?arena=1#arena=1';
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('arena', '1');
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

export function readStoredLiveArena(): LiveArenaSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as LiveArenaSnapshot;
  } catch {
    return null;
  }
}

let lastServerPushAt = 0;
let queuedServerSnapshot: LiveArenaSnapshot | null = null;
let serverPushTimer: number | null = null;

function pushToServer(snapshot: LiveArenaSnapshot): void {
  if (typeof window === 'undefined' || !hasActiveBackendServer()) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;

  const now = Date.now();
  const elapsed = now - lastServerPushAt;

  const send = (snap: LiveArenaSnapshot) => {
    lastServerPushAt = Date.now();
    void fetch(resolveApiUrl('/api/arena-live'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(snap),
    }).catch(() => {});
  };

  if (elapsed >= 180) {
    if (serverPushTimer !== null) {
      window.clearTimeout(serverPushTimer);
      serverPushTimer = null;
    }
    queuedServerSnapshot = null;
    send(snapshot);
  } else {
    queuedServerSnapshot = snapshot;
    if (serverPushTimer === null) {
      serverPushTimer = window.setTimeout(() => {
        serverPushTimer = null;
        if (queuedServerSnapshot) {
          const next = queuedServerSnapshot;
          queuedServerSnapshot = null;
          send(next);
        }
      }, 180 - elapsed);
    }
  }
}

export function publishLiveArena(snapshot: LiveArenaSnapshot): void {
  if (typeof window === 'undefined') return;
  const payload: LiveArenaSnapshot = {
    ...snapshot,
    updatedAt: Date.now(),
  };

  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota issues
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
): () => void {
  const initial = readStoredLiveArena();
  if (initial) {
    onUpdate(initial);
  }

  let latestUpdatedAt = initial?.updatedAt ?? 0;
  const emitIfNewer = (snap: LiveArenaSnapshot | null | undefined) => {
    if (!snap || typeof snap.updatedAt !== 'number') return;
    if (snap.updatedAt >= latestUpdatedAt) {
      latestUpdatedAt = snap.updatedAt;
      onUpdate(snap);
    }
  };

  // 1. BroadcastChannel (standard modern browsers)
  const ch = getChannel();
  const onBroadcastMessage = (e: MessageEvent<LiveArenaSnapshot>) => {
    emitIfNewer(e.data);
  };
  ch?.addEventListener('message', onBroadcastMessage);

  // 2. Storage event (for same-origin browser windows)
  const onStorage = (e: StorageEvent) => {
    if (e.key !== STORAGE_KEY || !e.newValue) return;
    try {
      emitIfNewer(JSON.parse(e.newValue) as LiveArenaSnapshot);
    } catch {
      // Ignore malformed storage payload
    }
  };
  window.addEventListener('storage', onStorage);

  // 3. Direct window postMessage (CRITICAL for Electron and file:// popups)
  const onWindowMessage = (e: MessageEvent) => {
    if (e.data && e.data.type === 'KAAI_LIVE_ARENA_UPDATE' && e.data.payload) {
      emitIfNewer(e.data.payload as LiveArenaSnapshot);
    } else if (e.data && typeof e.data.updatedAt === 'number' && e.data.mode) {
      emitIfNewer(e.data as LiveArenaSnapshot);
    } else if (e.data && e.data.type === 'KAAI_SPECTATOR_READY') {
      // Child window notified us it is ready; reply with current snapshot
      const current = readStoredLiveArena();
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

  // If this window is the child popup (has window.opener), notify parent that we're listening
  if (typeof window !== 'undefined' && window.opener) {
    try {
      window.opener.postMessage({ type: 'KAAI_SPECTATOR_READY' }, '*');
    } catch {
      // Ignore opener errors
    }
  }

  // 4. Local storage polling fallback (CRITICAL for Electron / local file:// mode where storage events do not fire across windows)
  const localPollTimer = window.setInterval(() => {
    try {
      const latest = readStoredLiveArena();
      if (latest && latest.updatedAt > latestUpdatedAt) {
        emitIfNewer(latest);
      }
    } catch {
      // Ignore read error
    }
  }, 200);

  // 5. Server polling fallback (for web servers and joined multiplayer servers)
  let pollInterval: number | null = null;
  if (enableServerPoll && hasActiveBackendServer()) {
    const fetchLatest = async () => {
      try {
        const res = await fetch(resolveApiUrl('/api/arena-live'), { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { snapshot?: LiveArenaSnapshot | null };
        if (data.snapshot) emitIfNewer(data.snapshot);
      } catch {
        // Ignore transient network errors
      }
    };
    void fetchLatest();
    pollInterval = window.setInterval(() => {
      void fetchLatest();
    }, 650);
  }

  return () => {
    ch?.removeEventListener('message', onBroadcastMessage);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('message', onWindowMessage);
    window.clearInterval(localPollTimer);
    if (pollInterval !== null) window.clearInterval(pollInterval);
  };
}
