import type {
  BoutSide,
  CoachRequest,
  CoachRequestStatus,
  CoachRequestType,
  TournamentState,
} from '../types';
import type { LiveArenaSnapshot } from './arenaSync';

export interface CoachStateResponse {
  requests: CoachRequest[];
  arenaSnapshot: LiveArenaSnapshot | null;
  state: TournamentState;
  serverTime: number;
}

export type CoachWsMessage =
  | {
      event: 'init';
      requests: CoachRequest[];
      arenaSnapshot: LiveArenaSnapshot | null;
      serverTime: number;
    }
  | {
      event: 'coach_request_created';
      request: CoachRequest;
      requests: CoachRequest[];
    }
  | {
      event: 'coach_request_updated';
      request: CoachRequest;
      requests: CoachRequest[];
    }
  | {
      event: 'coach_requests_cleared';
      requests: CoachRequest[];
    }
  | {
      event: 'arena_update';
      arenaSnapshot: LiveArenaSnapshot | null;
    };

function isStandaloneFile(): boolean {
  return typeof window !== 'undefined' && window.location.protocol === 'file:';
}

export function getCoachWebSocketUrl(): string | null {
  if (typeof window === 'undefined' || isStandaloneFile()) return null;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/coach`;
}

export async function fetchCoachState(tatami?: string): Promise<CoachStateResponse | null> {
  if (typeof window === 'undefined' || isStandaloneFile()) return null;
  const query = tatami ? `?tatami=${encodeURIComponent(tatami)}` : '';
  const res = await fetch(`/api/coach/state${query}`, { cache: 'no-store' });
  if (!res.ok) throw new Error('Failed to load coach state.');
  return (await res.json()) as CoachStateResponse;
}

export async function submitCoachRequest(payload: {
  tatami: string;
  boutId: string | null;
  boutNumber: number | null;
  divisionName: string | null;
  side: BoutSide;
  type: CoachRequestType;
  coachName: string;
  dojo: string;
  note: string;
}): Promise<CoachRequest> {
  const res = await fetch('/api/coach/requests', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    request?: CoachRequest;
    error?: string;
  };
  if (!res.ok || !data.request) {
    throw new Error(data.error || 'Could not send request to the table.');
  }
  return data.request;
}

export async function resolveCoachRequest(
  id: string,
  status: Exclude<CoachRequestStatus, 'pending'>,
  resolutionNote?: string,
): Promise<CoachRequest> {
  const res = await fetch(`/api/coach/requests/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, resolutionNote }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    request?: CoachRequest;
    error?: string;
  };
  if (!res.ok || !data.request) {
    throw new Error(data.error || 'Could not update coach request.');
  }
  return data.request;
}

export function subscribeCoachChannel(handlers: {
  onInit?: (payload: {
    requests: CoachRequest[];
    arenaSnapshot: LiveArenaSnapshot | null;
  }) => void;
  onRequestCreated?: (request: CoachRequest, allRequests: CoachRequest[]) => void;
  onRequestUpdated?: (request: CoachRequest, allRequests: CoachRequest[]) => void;
  onRequestsCleared?: (allRequests: CoachRequest[]) => void;
  onArenaUpdate?: (snapshot: LiveArenaSnapshot | null) => void;
  onConnectionChange?: (connected: boolean) => void;
}): () => void {
  const wsUrl = getCoachWebSocketUrl();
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
      reconnectTimer = window.setTimeout(connect, 2500);
      return;
    }

    socket.onopen = () => {
      if (closed) return;
      handlers.onConnectionChange?.(true);
    };

    socket.onmessage = (event) => {
      if (closed) return;
      try {
        const msg = JSON.parse(String(event.data)) as CoachWsMessage;
        if (msg.event === 'init') {
          handlers.onInit?.({
            requests: Array.isArray(msg.requests) ? msg.requests : [],
            arenaSnapshot: msg.arenaSnapshot ?? null,
          });
        } else if (msg.event === 'coach_request_created') {
          handlers.onRequestCreated?.(msg.request, msg.requests);
        } else if (msg.event === 'coach_request_updated') {
          handlers.onRequestUpdated?.(msg.request, msg.requests);
        } else if (msg.event === 'coach_requests_cleared') {
          handlers.onRequestsCleared?.(msg.requests);
        } else if (msg.event === 'arena_update') {
          handlers.onArenaUpdate?.(msg.arenaSnapshot ?? null);
        }
      } catch {
        // Ignore malformed message
      }
    };

    socket.onclose = () => {
      if (closed) return;
      handlers.onConnectionChange?.(false);
      reconnectTimer = window.setTimeout(connect, 2200);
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
