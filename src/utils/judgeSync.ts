import type {
  BoutSide,
  JudgeConsensusEvent,
  JudgeHanteiVote,
  JudgeKataInput,
  JudgePointTap,
  JudgePointValue,
  JudgeRuntimeConfig,
  JudgeSlot,
  TournamentState,
} from '../types';
import type { LiveArenaSnapshot } from './arenaSync';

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

export type JudgeWsMessage =
  | {
      event: 'init';
      config: JudgeRuntimeConfig;
      taps: JudgePointTap[];
      consensuses: JudgeConsensusEvent[];
      hanteiVotes: JudgeHanteiVote[];
      kataInputs: JudgeKataInput[];
      arenaSnapshot: LiveArenaSnapshot | null;
      serverTime: number;
    }
  | {
      event: 'judge_settings_updated';
      config: JudgeRuntimeConfig;
    }
  | {
      event: 'judge_tap';
      tap: JudgePointTap;
      consensus: JudgeConsensusEvent | null;
      taps: JudgePointTap[];
      consensuses: JudgeConsensusEvent[];
    }
  | {
      event: 'judge_hantei_updated';
      hanteiVotes: JudgeHanteiVote[];
    }
  | {
      event: 'judge_kata_updated';
      kataInputs: JudgeKataInput[];
    }
  | {
      event: 'judge_cleared';
      taps: JudgePointTap[];
      consensuses: JudgeConsensusEvent[];
      hanteiVotes: JudgeHanteiVote[];
      kataInputs: JudgeKataInput[];
    }
  | {
      event: 'arena_update';
      arenaSnapshot: LiveArenaSnapshot | null;
    };

function isStandaloneFile(): boolean {
  return typeof window !== 'undefined' && window.location.protocol === 'file:';
}

export function getJudgeWebSocketUrl(): string | null {
  if (typeof window === 'undefined' || isStandaloneFile()) return null;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/judge`;
}

export async function fetchJudgeState(options?: {
  tatami?: string;
  boutId?: string;
}): Promise<JudgeStateResponse | null> {
  if (typeof window === 'undefined' || isStandaloneFile()) return null;
  const params = new URLSearchParams();
  if (options?.tatami) params.set('tatami', options.tatami);
  if (options?.boutId) params.set('boutId', options.boutId);
  const qs = params.toString();
  const res = await fetch(`/api/judge/state${qs ? `?${qs}` : ''}`, { cache: 'no-store' });
  if (!res.ok) throw new Error('Failed to load judge keypad state.');
  return (await res.json()) as JudgeStateResponse;
}

export async function updateServerJudgeSettings(
  patch: Partial<JudgeRuntimeConfig>,
): Promise<JudgeRuntimeConfig | null> {
  if (typeof window === 'undefined' || isStandaloneFile()) return null;
  const res = await fetch('/api/judge/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    config?: JudgeRuntimeConfig;
  };
  return data.config ?? null;
}

export async function sendJudgeTap(payload: {
  tatami: string;
  boutId: string | null;
  judgeSlot: JudgeSlot;
  side: BoutSide;
  points: JudgePointValue;
}): Promise<{
  tap: JudgePointTap;
  consensus: JudgeConsensusEvent | null;
  config: JudgeRuntimeConfig;
}> {
  const res = await fetch('/api/judge/tap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    tap?: JudgePointTap;
    consensus?: JudgeConsensusEvent | null;
    config?: JudgeRuntimeConfig;
    error?: string;
  };
  if (!res.ok || !data.tap) {
    throw new Error(data.error || 'Failed to send judge tap.');
  }
  return {
    tap: data.tap,
    consensus: data.consensus ?? null,
    config: data.config ?? {
      judgeKeypadsEnabled: true,
      twoSecondSyncRuleEnabled: false,
      syncWindowMs: 2000,
    },
  };
}

export async function sendJudgeHantei(payload: {
  tatami: string;
  boutId: string | null;
  judgeSlot: JudgeSlot;
  side: BoutSide | null;
}): Promise<JudgeHanteiVote[]> {
  const res = await fetch('/api/judge/hantei', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    hanteiVotes?: JudgeHanteiVote[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to submit Hantei vote.');
  }
  return data.hanteiVotes ?? [];
}

export async function sendJudgeKata(payload: {
  tatami: string;
  boutId: string | null;
  judgeSlot: JudgeSlot;
  side: BoutSide;
  score?: number | null;
  flagSide?: BoutSide | null;
}): Promise<JudgeKataInput[]> {
  const res = await fetch('/api/judge/kata', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    kataInputs?: JudgeKataInput[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Failed to submit Kata input.');
  }
  return data.kataInputs ?? [];
}

export async function clearServerJudgeBoutInputs(options?: {
  boutId?: string;
  tatami?: string;
}): Promise<void> {
  if (typeof window === 'undefined' || isStandaloneFile()) return;
  const params = new URLSearchParams();
  if (options?.boutId) params.set('boutId', options.boutId);
  if (options?.tatami) params.set('tatami', options.tatami);
  const qs = params.toString();
  await fetch(`/api/judge/bout${qs ? `?${qs}` : ''}`, { method: 'DELETE' }).catch(() => {});
}

export function subscribeJudgeChannel(handlers: {
  onInit?: (payload: {
    config: JudgeRuntimeConfig;
    taps: JudgePointTap[];
    consensuses: JudgeConsensusEvent[];
    hanteiVotes: JudgeHanteiVote[];
    kataInputs: JudgeKataInput[];
    arenaSnapshot: LiveArenaSnapshot | null;
  }) => void;
  onSettingsUpdated?: (config: JudgeRuntimeConfig) => void;
  onTap?: (payload: {
    tap: JudgePointTap;
    consensus: JudgeConsensusEvent | null;
    taps: JudgePointTap[];
    consensuses: JudgeConsensusEvent[];
  }) => void;
  onHanteiUpdated?: (votes: JudgeHanteiVote[]) => void;
  onKataUpdated?: (inputs: JudgeKataInput[]) => void;
  onCleared?: (payload: {
    taps: JudgePointTap[];
    consensuses: JudgeConsensusEvent[];
    hanteiVotes: JudgeHanteiVote[];
    kataInputs: JudgeKataInput[];
  }) => void;
  onArenaUpdate?: (snapshot: LiveArenaSnapshot | null) => void;
  onConnectionChange?: (connected: boolean) => void;
}): () => void {
  const wsUrl = getJudgeWebSocketUrl();
  if (!wsUrl) {
    handlers.onConnectionChange?.(false);
    return () => {};
  }

  let closed = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: number | null = null;

  const connect = () => {
    if (closed) return;
    try {
      socket = new WebSocket(wsUrl);
    } catch {
      handlers.onConnectionChange?.(false);
      reconnectTimer = window.setTimeout(connect, 2200);
      return;
    }

    socket.onopen = () => {
      if (closed) return;
      handlers.onConnectionChange?.(true);
    };

    socket.onmessage = (event) => {
      if (closed) return;
      try {
        const msg = JSON.parse(String(event.data)) as JudgeWsMessage;
        if (msg.event === 'init') {
          handlers.onInit?.({
            config: msg.config,
            taps: Array.isArray(msg.taps) ? msg.taps : [],
            consensuses: Array.isArray(msg.consensuses) ? msg.consensuses : [],
            hanteiVotes: Array.isArray(msg.hanteiVotes) ? msg.hanteiVotes : [],
            kataInputs: Array.isArray(msg.kataInputs) ? msg.kataInputs : [],
            arenaSnapshot: msg.arenaSnapshot ?? null,
          });
        } else if (msg.event === 'judge_settings_updated') {
          handlers.onSettingsUpdated?.(msg.config);
        } else if (msg.event === 'judge_tap') {
          handlers.onTap?.({
            tap: msg.tap,
            consensus: msg.consensus ?? null,
            taps: msg.taps,
            consensuses: msg.consensuses,
          });
        } else if (msg.event === 'judge_hantei_updated') {
          handlers.onHanteiUpdated?.(msg.hanteiVotes);
        } else if (msg.event === 'judge_kata_updated') {
          handlers.onKataUpdated?.(msg.kataInputs);
        } else if (msg.event === 'judge_cleared') {
          handlers.onCleared?.({
            taps: msg.taps,
            consensuses: msg.consensuses,
            hanteiVotes: msg.hanteiVotes,
            kataInputs: msg.kataInputs,
          });
        } else if (msg.event === 'arena_update') {
          handlers.onArenaUpdate?.(msg.arenaSnapshot ?? null);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    socket.onclose = () => {
      if (closed) return;
      handlers.onConnectionChange?.(false);
      reconnectTimer = window.setTimeout(connect, 2000);
    };

    socket.onerror = () => {
      socket?.close();
    };
  };

  connect();

  return () => {
    closed = true;
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      socket.close();
    }
  };
}
