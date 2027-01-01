import type {
  BoutSide,
  CoachRequest,
  CoachRequestStatus,
  CoachRequestType,
  TournamentState,
} from '../types';
import type { LiveArenaSnapshot } from './arenaSync';

const COACH_REQUESTS_STORAGE_KEY = 'kaai_coach_requests_v1';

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

function readLocalCoachRequests(): CoachRequest[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(COACH_REQUESTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CoachRequest[]) : [];
  } catch {
    return [];
  }
}

function writeLocalCoachRequests(requests: CoachRequest[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(COACH_REQUESTS_STORAGE_KEY, JSON.stringify(requests.slice(0, 100)));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCoachWebSocketUrl(): string | null {
  return null;
}

export async function fetchCoachState(_tatami?: string): Promise<CoachStateResponse | null> {
  return null;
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
  const now = Date.now();
  const request: CoachRequest = {
    id: `cr_${now}_${Math.random().toString(36).slice(2, 7)}`,
    tatami: payload.tatami,
    boutId: payload.boutId,
    boutNumber: payload.boutNumber,
    divisionName: payload.divisionName,
    side: payload.side,
    type: payload.type,
    status: 'pending',
    coachName: payload.coachName,
    dojo: payload.dojo,
    note: payload.note,
    createdAt: now,
    resolvedAt: null,
  };
  const next = [request, ...readLocalCoachRequests()];
  writeLocalCoachRequests(next);
  return request;
}

export async function resolveCoachRequest(
  id: string,
  status: Exclude<CoachRequestStatus, 'pending'>,
  resolutionNote?: string,
): Promise<CoachRequest> {
  const existing = readLocalCoachRequests();
  const idx = existing.findIndex((r) => r.id === id);
  if (idx === -1) {
    throw new Error('Could not find coach request.');
  }
  const updated: CoachRequest = {
    ...existing[idx],
    status,
    resolutionNote: resolutionNote ?? existing[idx].resolutionNote,
    resolvedAt: Date.now(),
  };
  const next = [...existing];
  next[idx] = updated;
  writeLocalCoachRequests(next);
  return updated;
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
  handlers.onConnectionChange?.(false);
  handlers.onInit?.({
    requests: readLocalCoachRequests(),
    arenaSnapshot: null,
  });
  return () => {};
}

