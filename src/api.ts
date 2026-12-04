import type {
  BoutSide,
  BoutSignOff,
  BoutStatus,
  BoutTimelineEntry,
  BulkAthleteInput,
  DivisionDiscipline,
  Gender,
  KataJudgingMode,
  ManualBoutEditPayload,
  PodiumSlots,
  SecurityStatus,
  TournamentState,
} from './types';
import { loadAppSettings } from './utils/appSettings';
import { loadLocalSnapshot, saveLocalSnapshot } from './utils/localDb';
import {
  getJoinedRemoteServerUrl,
  hasActiveBackendServer,
  resolveApiUrl,
} from './utils/serverEndpoint';
import {
  bulkCreateAthletesLocal,
  clearAllAthletesLocal,
  clearAllDivisionsLocal,
  clearBracketsLocal,
  createAthleteLocal,
  createDivisionLocal,
  declareBoutWinnerLocal,
  deleteAthleteLocal,
  deleteDivisionLocal,
  deleteKataPoolEntryLocal,
  generateBracketsLocal,
  loadWkfDivisionsLocal,
  manualEditBoutLocal,
  resetBoutLocal,
  saveKataPoolEntryLocal,
  saveKataScoresLocal,
  setAgeCutoffDateLocal,
  setBracketKataModeLocal,
  setBracketTatamiLocal,
  toggleAthleteCheckInLocal,
  updateAthleteLocal,
  updateBoutStateLocal,
  updateBracketPodiumOverridesLocal,
  updateDivisionLocal,
} from './utils/offlineEngine';
import { loadTatamiConfig, saveTatamiConfig } from './utils/tatamiConfig';
import {
  getLocalSecurityStatus,
  recoverLocalTatamiManagerPassword,
  saveLocalSecurityPasswords,
  syncLocalDualAuthPasswords,
  syncLocalRecoveredTmPassword,
  verifyLocalDualPasswords,
} from './utils/security';

class HttpValidationError extends Error {
  status: number;
  fromServerJson: boolean;
  constructor(message: string, status: number, fromServerJson = false) {
    super(message);
    this.status = status;
    this.fromServerJson = fromServerJson;
  }
}

async function serverRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(resolveApiUrl(url), {
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers ?? {}),
    },
    ...options,
  });

  const rawText = await res.text().catch(() => '');
  let data: (T & { error?: string }) | null = null;
  if (rawText) {
    try {
      data = JSON.parse(rawText) as T & { error?: string };
    } catch {
      data = null;
    }
  }

  if (!res.ok) {
    const serverMessage =
      data && typeof data.error === 'string' && data.error.trim().length > 0
        ? data.error.trim()
        : '';
    const fallbackMessage =
      res.status === 401 || res.status === 403
        ? 'Password verification failed. Please verify the Official or Manager password.'
        : `Request failed with status ${res.status}`;
    throw new HttpValidationError(
      serverMessage || fallbackMessage,
      res.status,
      Boolean(serverMessage),
    );
  }

  if (data === null) {
    throw new Error('Server returned a non-JSON response.');
  }

  return data;
}

async function getBaselineLocalState(): Promise<TournamentState> {
  const snap = await loadLocalSnapshot();
  if (snap) return snap.state;
  return {
    kataDivisions: [],
    kumiteDivisions: [],
    athletes: [],
    brackets: [],
  };
}

async function withOfflineFallback<T extends { state: TournamentState }>(
  remoteCall: () => Promise<T>,
  localFallback: (current: TournamentState) => T,
): Promise<T & { savedOffline?: boolean }> {
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
  const hasServer = hasActiveBackendServer();
  if (isOnline && hasServer) {
    try {
      const result = await remoteCall();
      await saveLocalSnapshot(result.state, false);
      return result;
    } catch (err) {
      if (
        err instanceof HttpValidationError &&
        err.fromServerJson &&
        err.status >= 400 &&
        err.status < 500
      ) {
        throw err;
      }
      // Network failure, proxy 403 HTML, or server unavailable: fall through to local IndexedDB persistence
    }
  }

  const current = await getBaselineLocalState();
  const localResult = localFallback(current);
  await saveLocalSnapshot(localResult.state, hasServer);
  return { ...localResult, savedOffline: hasServer };
}

export const api = {
  initializeState: async (): Promise<{
    state: TournamentState;
    pendingSync: boolean;
    source: 'device' | 'server';
  }> => {
    const localSnap = await loadLocalSnapshot();

    if (!hasActiveBackendServer()) {
      if (localSnap) {
        return { state: localSnap.state, pendingSync: false, source: 'device' };
      }
      const embedded =
        typeof window !== 'undefined' ? window.__KAAI_INITIAL_STATE__ : undefined;
      if (embedded) {
        await saveLocalSnapshot(embedded, false);
        return { state: embedded, pendingSync: false, source: 'device' };
      }
      const seeded = loadWkfDivisionsLocal(
        { kataDivisions: [], kumiteDivisions: [], athletes: [], brackets: [] },
        false,
      );
      await saveLocalSnapshot(seeded, false);
      return { state: seeded, pendingSync: false, source: 'device' };
    }

    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;

    if (!isOnline) {
      if (localSnap) {
        return { state: localSnap.state, pendingSync: localSnap.pendingSync, source: 'device' };
      }
      throw new Error('Offline and no cached tournament data found on this device yet.');
    }

    try {
      const serverState = await serverRequest<TournamentState>('/api/state');

      // If this phone has unsynced offline changes OR the same-origin server was restarted empty while
      // the phone still holds saved athletes/brackets, push the phone's saved state to server.
      if (
        localSnap &&
        (localSnap.pendingSync ||
          (!getJoinedRemoteServerUrl() &&
            localSnap.state.athletes.length > 0 &&
            serverState.athletes.length === 0))
      ) {
        const synced = await serverRequest<{ state: TournamentState }>('/api/state/restore', {
          method: 'POST',
          body: JSON.stringify(localSnap.state),
        });
        await saveLocalSnapshot(synced.state, false);
        return { state: synced.state, pendingSync: false, source: 'device' };
      }

      // Sync server's age cut-off date into local tatamiConfig so client-side age helpers agree
      if (typeof serverState.ageCutoffDate === 'string') {
        const currentCfg = loadTatamiConfig();
        if ((currentCfg.ageCutoffDate ?? '') !== serverState.ageCutoffDate) {
          saveTatamiConfig({ ...currentCfg, ageCutoffDate: serverState.ageCutoffDate });
        }
      }

      // If local snapshot already exists with matching data, keep local hydrated & fresh
      await saveLocalSnapshot(serverState, false);
      return { state: serverState, pendingSync: false, source: 'server' };
    } catch (err) {
      if (localSnap) {
        return { state: localSnap.state, pendingSync: localSnap.pendingSync, source: 'device' };
      }
      throw err;
    }
  },

  syncPendingToServer: async (): Promise<{ synced: boolean; state?: TournamentState }> => {
    const localSnap = await loadLocalSnapshot();
    if (!localSnap || !localSnap.pendingSync) return { synced: false };
    const res = await serverRequest<{ state: TournamentState }>('/api/state/restore', {
      method: 'POST',
      body: JSON.stringify(localSnap.state),
    });
    await saveLocalSnapshot(res.state, false);
    return { synced: true, state: res.state };
  },

  restoreState: async (incomingState: TournamentState) =>
    withOfflineFallback(
      () =>
        serverRequest<{ state: TournamentState }>('/api/state/restore', {
          method: 'POST',
          body: JSON.stringify(incomingState),
        }),
      () => ({ state: incomingState }),
    ),

  createDivision: (payload: {
    discipline: DivisionDiscipline;
    name: string;
    gender: Gender;
    minAge: number;
    maxAge: number;
    maxWeight: number;
  }) =>
    withOfflineFallback(
      () =>
        serverRequest<{ state: TournamentState }>('/api/divisions', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      (current) => ({ state: createDivisionLocal(current, payload) }),
    ),

  updateDivision: (
    id: string,
    payload: {
      discipline: DivisionDiscipline;
      name: string;
      gender: Gender;
      minAge: number;
      maxAge: number;
      maxWeight: number;
    },
  ) =>
    withOfflineFallback(
      () =>
        serverRequest<{ state: TournamentState }>(`/api/divisions/${id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        }),
      (current) => ({ state: updateDivisionLocal(current, id, payload) }),
    ),

  deleteDivision: (id: string) =>
    withOfflineFallback(
      () =>
        serverRequest<{ state: TournamentState }>(`/api/divisions/${id}`, {
          method: 'DELETE',
        }),
      (current) => ({ state: deleteDivisionLocal(current, id) }),
    ),

  loadWkfDivisions: (replace = false) =>
    withOfflineFallback(
      () =>
        serverRequest<{ state: TournamentState }>('/api/divisions/load-wkf', {
          method: 'POST',
          body: JSON.stringify({ replace }),
        }),
      (current) => ({ state: loadWkfDivisionsLocal(current, replace) }),
    ),

  clearAllDivisions: () =>
    withOfflineFallback(
      () =>
        serverRequest<{ state: TournamentState }>('/api/divisions', {
          method: 'DELETE',
        }),
      (current) => ({ state: clearAllDivisionsLocal(current) }),
    ),

  createAthlete: (payload: BulkAthleteInput) =>
    withOfflineFallback(
      () =>
        serverRequest<{ state: TournamentState }>('/api/athletes', {
          method: 'POST',
          body: JSON.stringify(payload),
        }),
      (current) => ({ state: createAthleteLocal(current, payload) }),
    ),

  updateAthlete: (id: string, payload: BulkAthleteInput) =>
    withOfflineFallback(
      () =>
        serverRequest<{ state: TournamentState }>(`/api/athletes/${id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        }),
      (current) => ({ state: updateAthleteLocal(current, id, payload) }),
    ),

  bulkCreateAthletes: (athletes: BulkAthleteInput[]) =>
    withOfflineFallback(
      () =>
        serverRequest<{ addedCount: number; state: TournamentState }>('/api/athletes/bulk', {
          method: 'POST',
          body: JSON.stringify({ athletes }),
        }),
      (current) => bulkCreateAthletesLocal(current, athletes),
    ),

  deleteAthlete: (id: string) =>
    withOfflineFallback(
      () =>
        serverRequest<{ state: TournamentState }>(`/api/athletes/${id}`, {
          method: 'DELETE',
        }),
      (current) => ({ state: deleteAthleteLocal(current, id) }),
    ),

  clearAllAthletes: () =>
    withOfflineFallback(
      () =>
        serverRequest<{ state: TournamentState }>('/api/athletes', {
          method: 'DELETE',
        }),
      (current) => ({ state: clearAllAthletesLocal(current) }),
    ),

  generateBrackets: () =>
    withOfflineFallback(
      () => {
        const settings = loadAppSettings();
        return serverRequest<{ bracketCount: number; totalBouts: number; state: TournamentState }>(
          '/api/brackets/generate',
          {
            method: 'POST',
            body: JSON.stringify({
              defaultKataMode: settings.defaultKataMode,
              defaultKumiteDurationSec: settings.defaultKumiteDurationSec,
              defaultKumitePointGap: settings.defaultKumitePointGap,
              sameDojoSeparationEnabled: settings.sameDojoSeparationEnabled,
            }),
          },
        );
      },
      (current) => generateBracketsLocal(current),
    ),

  clearBrackets: () =>
    withOfflineFallback(
      () =>
        serverRequest<{ state: TournamentState }>('/api/brackets', {
          method: 'DELETE',
        }),
      (current) => ({ state: clearBracketsLocal(current) }),
    ),

  updateBoutState: (
    boutId: string,
    patch: {
      akaScore?: number;
      aoScore?: number;
      akaPenalties?: number;
      aoPenalties?: number;
      akaSenshu?: boolean;
      aoSenshu?: boolean;
      durationSeconds?: number;
      remainingSeconds?: number;
      pointGap?: number;
      atoshiBarakuSeconds?: number;
      tieBreakRound?: number;
      akaIppons?: number;
      aoIppons?: number;
      status?: BoutStatus;
      timeline?: BoutTimelineEntry[];
      officialSignOff?: BoutSignOff | null;
    },
  ) =>
    withOfflineFallback(
      () =>
        serverRequest<{ ok: boolean; state: TournamentState }>(`/api/bouts/${boutId}/state`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }),
      (current) => ({ ok: true, state: updateBoutStateLocal(current, boutId, patch) }),
    ),

  aiMapSpreadsheetColumns: async (
    headers: string[],
    sampleRows: Array<Record<string, unknown>>,
  ): Promise<Record<'name' | 'dob' | 'weight' | 'gender' | 'dojo' | 'discipline', string | null> | null> => {
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    if (!isOnline || !hasActiveBackendServer()) return null;
    try {
      const res = await serverRequest<{
        mapping: Record<'name' | 'dob' | 'weight' | 'gender' | 'dojo' | 'discipline', string | null>;
      }>('/api/ai/map-columns', {
        method: 'POST',
        body: JSON.stringify({ headers, sampleRows }),
      });
      return res.mapping ?? null;
    } catch {
      return null;
    }
  },

  declareBoutWinner: (boutId: string, winnerColor: BoutSide, reason: string) =>
    withOfflineFallback(
      () =>
        serverRequest<{
          ok: boolean;
          championName?: string;
          divisionName?: string;
          state: TournamentState;
        }>(`/api/bouts/${boutId}/winner`, {
          method: 'POST',
          body: JSON.stringify({ winnerColor, reason }),
        }),
      (current) => declareBoutWinnerLocal(current, boutId, winnerColor, reason),
    ),

  saveKataScores: (
    boutId: string,
    akaScores: Array<number | null>,
    aoScores: Array<number | null>,
    options?: {
      tieBreakRound?: number;
      hanteiWinner?: BoutSide;
      judgingSystem?: 'scoring' | 'flags';
      flagScores?: { aka: number; ao: number };
      winReason?: string;
    },
  ) =>
    withOfflineFallback(
      () =>
        serverRequest<{
          ok: boolean;
          championName?: string;
          divisionName?: string;
          state: TournamentState;
        }>(`/api/bouts/${boutId}/kata-score`, {
          method: 'POST',
          body: JSON.stringify({
            akaScores,
            aoScores,
            tieBreakRound: options?.tieBreakRound,
            hanteiWinner: options?.hanteiWinner,
            judgingSystem: options?.judgingSystem,
            flagScores: options?.flagScores,
            winReason: options?.winReason,
          }),
        }),
      (current) => saveKataScoresLocal(current, boutId, akaScores, aoScores, options),
    ),

  resetBout: (boutId: string) =>
    withOfflineFallback(
      () =>
        serverRequest<{ state: TournamentState }>(`/api/bouts/${boutId}/reset`, {
          method: 'POST',
        }),
      (current) => ({ state: resetBoutLocal(current, boutId) }),
    ),

  getSecurityStatus: async (): Promise<SecurityStatus> => {
    const localStatus = getLocalSecurityStatus();
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    if (isOnline && hasActiveBackendServer()) {
      try {
        const serverStatus = await serverRequest<SecurityStatus>('/api/security/status');
        if (
          !serverStatus.tatamiManagerConfigured &&
          !serverStatus.officialConfigured &&
          localStatus.tatamiManagerConfigured &&
          localStatus.officialConfigured
        ) {
          return localStatus;
        }
        return serverStatus;
      } catch {
        // fallback below
      }
    }
    return localStatus;
  },

  saveSecurityPasswords: async (payload: {
    currentTatamiManagerPassword?: string;
    currentOfficialPassword?: string;
    newTatamiManagerPassword: string;
    newOfficialPassword: string;
    recoveryQuestion?: string;
    recoveryAnswer?: string;
  }): Promise<SecurityStatus & { recoveryCode?: string }> => {
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    if (isOnline && hasActiveBackendServer()) {
      try {
        const res = await serverRequest<SecurityStatus & { recoveryCode?: string }>(
          '/api/security/passwords',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          },
        );
        await syncLocalDualAuthPasswords({
          newTatamiManagerPassword: payload.newTatamiManagerPassword,
          newOfficialPassword: payload.newOfficialPassword,
          recoveryQuestion: payload.recoveryQuestion,
          recoveryAnswer: payload.recoveryAnswer,
          recoveryCode: res.recoveryCode,
        });
        return res;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (
          msg &&
          !msg.includes('status 403') &&
          !msg.includes('status 502') &&
          !msg.includes('Failed to fetch') &&
          !msg.includes('configured yet')
        ) {
          throw err;
        }
      }
    }
    return saveLocalSecurityPasswords(payload);
  },

  recoverTatamiManagerPassword: async (payload: {
    verificationMethod: 'code' | 'official';
    recoveryCode?: string;
    officialPassword?: string;
    recoveryAnswer?: string;
    newTatamiManagerPassword: string;
  }): Promise<SecurityStatus & { recoveryCode?: string }> => {
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    let serverErr: Error | null = null;
    if (isOnline && hasActiveBackendServer()) {
      try {
        const res = await serverRequest<SecurityStatus & { recoveryCode?: string }>(
          '/api/security/recover-tatami-manager',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          },
        );
        await syncLocalRecoveredTmPassword({
          newTatamiManagerPassword: payload.newTatamiManagerPassword,
          officialPassword: payload.officialPassword,
          recoveryCode: res.recoveryCode,
        });
        return res;
      } catch (err) {
        serverErr = err instanceof Error ? err : new Error(String(err));
        const msg = serverErr.message || '';
        if (
          !msg.includes('configured yet') &&
          !msg.includes('status 403') &&
          !msg.includes('status 502') &&
          !msg.includes('Failed to fetch')
        ) {
          // If server provided a specific credential rejection message, rethrow it
          throw serverErr;
        }
      }
    }

    try {
      const localRes = await recoverLocalTatamiManagerPassword(payload);
      return localRes;
    } catch (localErr) {
      if (serverErr && !serverErr.message.includes('status 403')) {
        throw serverErr;
      }
      throw localErr;
    }
  },

  verifyDualPasswords: async (
    tatamiManagerPassword: string,
    officialPassword: string,
  ): Promise<{ ok: boolean }> => {
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    let serverErr: Error | null = null;
    if (isOnline && hasActiveBackendServer()) {
      try {
        return await serverRequest<{ ok: boolean }>('/api/security/verify', {
          method: 'POST',
          body: JSON.stringify({ tatamiManagerPassword, officialPassword }),
        });
      } catch (err) {
        serverErr = err instanceof Error ? err : new Error(String(err));
      }
    }
    try {
      await verifyLocalDualPasswords(tatamiManagerPassword, officialPassword);
      return { ok: true };
    } catch (localErr) {
      if (serverErr && !serverErr.message.includes('status 403')) {
        throw serverErr;
      }
      throw localErr;
    }
  },

  manualEditBout: async (boutId: string, payload: ManualBoutEditPayload) => {
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    const hasServer = hasActiveBackendServer();
    if (isOnline && hasServer) {
      try {
        const result = await serverRequest<{ ok: boolean; state: TournamentState }>(
          `/api/bouts/${boutId}/manual-edit`,
          {
            method: 'POST',
            body: JSON.stringify(payload),
          },
        );
        await saveLocalSnapshot(result.state, false);
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (
          msg &&
          !msg.includes('status 403') &&
          !msg.includes('status 502') &&
          !msg.includes('Failed to fetch')
        ) {
          throw err;
        }
      }
    }

    await verifyLocalDualPasswords(payload.tatamiManagerPassword, payload.officialPassword);
    const current = await getBaselineLocalState();
    const { tatamiManagerPassword: _tm, officialPassword: _off, ...editData } = payload;
    const nextState = manualEditBoutLocal(current, boutId, editData);
    await saveLocalSnapshot(nextState, hasServer);
    return { ok: true, state: nextState, savedOffline: hasServer };
  },

  updateBracketPodium: async (
    bracketId: string,
    podiumOverrides: PodiumSlots | null,
    tatamiManagerPassword: string,
    officialPassword: string,
  ) => {
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    const hasServer = hasActiveBackendServer();
    if (isOnline && hasServer) {
      try {
        const result = await serverRequest<{ ok: boolean; state: TournamentState }>(
          `/api/brackets/${bracketId}/podium`,
          {
            method: 'POST',
            body: JSON.stringify({
              podiumOverrides,
              tatamiManagerPassword,
              officialPassword,
            }),
          },
        );
        await saveLocalSnapshot(result.state, false);
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (
          msg &&
          !msg.includes('status 403') &&
          !msg.includes('status 502') &&
          !msg.includes('Failed to fetch')
        ) {
          throw err;
        }
      }
    }

    await verifyLocalDualPasswords(tatamiManagerPassword, officialPassword);
    const current = await getBaselineLocalState();
    const nextState = updateBracketPodiumOverridesLocal(current, bracketId, podiumOverrides);
    await saveLocalSnapshot(nextState, hasServer);
    return { ok: true, state: nextState, savedOffline: hasServer };
  },

  saveKataPoolEntry: (
    bracketId: string,
    entry: {
      athleteId: string;
      name: string;
      dojo: string;
      judgeScores: Array<number | null>;
      round2JudgeScores?: Array<number | null>;
    },
  ) =>
    withOfflineFallback(
      () =>
        serverRequest<{ ok: boolean; state: TournamentState }>(
          `/api/brackets/${bracketId}/kata-pool`,
          {
            method: 'POST',
            body: JSON.stringify(entry),
          },
        ),
      (current) => ({
        ok: true,
        state: saveKataPoolEntryLocal(current, bracketId, entry),
      }),
    ),

  setAgeCutoffDate: (ageCutoffDate: string) => {
    const clean = (ageCutoffDate ?? '').trim();
    const cfg = loadTatamiConfig();
    saveTatamiConfig({ ...cfg, ageCutoffDate: clean });
    return withOfflineFallback(
      () =>
        serverRequest<{ ok: boolean; ageCutoffDate: string; state: TournamentState }>(
          '/api/settings/cutoff-date',
          {
            method: 'PUT',
            body: JSON.stringify({ ageCutoffDate: clean }),
          },
        ),
      (current) => ({
        ok: true,
        ageCutoffDate: clean,
        state: setAgeCutoffDateLocal(current, clean),
      }),
    );
  },

  deleteKataPoolEntry: (bracketId: string, athleteId: string) =>
    withOfflineFallback(
      () =>
        serverRequest<{ ok: boolean; state: TournamentState }>(
          `/api/brackets/${bracketId}/kata-pool/${athleteId}`,
          {
            method: 'DELETE',
          },
        ),
      (current) => ({
        ok: true,
        state: deleteKataPoolEntryLocal(current, bracketId, athleteId),
      }),
    ),

  setBracketKataMode: (bracketId: string, kataMode: KataJudgingMode) =>
    withOfflineFallback(
      () =>
        serverRequest<{ ok: boolean; state: TournamentState }>(
          `/api/brackets/${bracketId}/kata-mode`,
          {
            method: 'PATCH',
            body: JSON.stringify({ kataMode }),
          },
        ),
      (current) => ({
        ok: true,
        state: setBracketKataModeLocal(current, bracketId, kataMode),
      }),
    ),

  toggleAthleteCheckIn: (athleteId: string, checkedIn: boolean) =>
    withOfflineFallback(
      () =>
        serverRequest<{ ok: boolean; state: TournamentState }>(
          `/api/athletes/${athleteId}/check-in`,
          {
            method: 'PATCH',
            body: JSON.stringify({ checkedIn }),
          },
        ),
      (current) => ({
        ok: true,
        state: toggleAthleteCheckInLocal(current, athleteId, checkedIn),
      }),
    ),

  setBracketTatami: (bracketId: string, tatami: string | null) =>
    withOfflineFallback(
      () =>
        serverRequest<{ ok: boolean; state: TournamentState }>(
          `/api/brackets/${bracketId}/tatami`,
          {
            method: 'PATCH',
            body: JSON.stringify({ tatami }),
          },
        ),
      (current) => ({
        ok: true,
        state: setBracketTatamiLocal(current, bracketId, tatami),
      }),
    ),
};
