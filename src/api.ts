import type { User } from 'firebase/auth';
import type {
  BoutSide,
  BoutSignOff,
  BoutStatus,
  BoutTimelineEntry,
  Bracket,
  BulkAthleteInput,
  Division,
  DivisionDiscipline,
  Gender,
  KataJudgingMode,
  ManualBoutEditPayload,
  PodiumSlots,
  SecurityStatus,
  SyncStateInfo,
  TeamKumiteSeries,
  TournamentState,
} from './types';
import {
  auth,
  getActiveCloudTournamentId,
  setActiveCloudTournamentId,
} from './lib/firebase';
import {
  deleteCloudAthlete,
  deleteCloudDivision,
  formatCloudSyncError,
  isQuotaOrNetworkError,
  kataModeToScoringType,
  listCloudTournaments,
  loadTournamentFromCloud,
  saveCloudAthlete,
  saveCloudBracket,
  saveCloudDivision,
  saveTournamentToCloud,
  scoringTypeToKataMode,
} from './lib/firestoreSync';
import { loadAppSettings, saveAppSettings } from './utils/appSettings';
import { getActiveWorkspaceOwnerUid } from './utils/workspaceRoles';
import {
  loadLocalBackupMirror,
  loadLocalSnapshot,
  saveLocalBackupMirror,
  saveLocalSnapshot,
} from './utils/localDb';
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
  loadTeamWkfDivisionsLocal,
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
  verifyLocalDualPasswords,
} from './utils/security';

export interface MutationSyncMeta {
  savedOffline?: boolean;
  syncError?: string;
}

type CloudSyncOperation = (ctx: {
  user: User;
  tournamentId: string;
  tournamentName: string;
  prevState: TournamentState;
  nextState: TournamentState;
  lastUpdated: number;
  hasLoadedFromCloud: boolean;
}) => Promise<void>;

// Strict Load-Before-Save Gate per `${uid}__${tournamentId}`
const loadedCloudKeys = new Set<string>();
const tournamentNameMap = new Map<string, string>();
let lastKnownState: TournamentState | null = null;

function cloudKey(uid: string, tournamentId: string): string {
  return `${uid}__${tournamentId}`;
}

function resolveTournamentName(uid: string, tournamentId: string): string {
  return (
    tournamentNameMap.get(cloudKey(uid, tournamentId)) ??
    (tournamentId === 'default' ? 'Main Tournament' : tournamentId)
  );
}

let currentSyncState: SyncStateInfo = {
  status: 'loading',
  message: 'Loading tournament data...',
  pendingSync: false,
  hasLoadedFromCloud: false,
  lastUpdated: null,
  lastSyncedAt: null,
  errorDetail: null,
};

const syncListeners = new Set<(info: SyncStateInfo) => void>();

function emitSyncState(patch: Partial<SyncStateInfo>): void {
  currentSyncState = { ...currentSyncState, ...patch };
  for (const listener of syncListeners) {
    try {
      listener(currentSyncState);
    } catch {
      // Ignore listener errors
    }
  }
}

export function getSyncState(): SyncStateInfo {
  return currentSyncState;
}

export function subscribeSyncState(listener: (info: SyncStateInfo) => void): () => void {
  syncListeners.add(listener);
  listener(currentSyncState);
  return () => {
    syncListeners.delete(listener);
  };
}

export function hasLoadedFromCloudFor(uid: string, tournamentId: string): boolean {
  return loadedCloudKeys.has(cloudKey(uid, tournamentId));
}

export function clearCloudLoadGate(): void {
  loadedCloudKeys.clear();
  emitSyncState({
    status: 'loading',
    message: 'Loading tournament data...',
    hasLoadedFromCloud: false,
    errorDetail: null,
  });
}

function findBracketByBoutId(state: TournamentState, boutId: string): Bracket | null {
  for (const br of state.brackets) {
    if (br.rounds.some((r) => r.some((b) => b.id === boutId))) return br;
    if (br.repechageA?.some((b) => b.id === boutId)) return br;
    if (br.repechageB?.some((b) => b.id === boutId)) return br;
  }
  return null;
}

function findAllDivisions(state: TournamentState): Division[] {
  return [...state.kataDivisions, ...state.kumiteDivisions];
}

function findAddedOrChangedById<T extends { id: string }>(
  prev: T[],
  next: T[],
): T[] {
  const prevMap = new Map(prev.map((item) => [item.id, JSON.stringify(item)]));
  return next.filter((item) => prevMap.get(item.id) !== JSON.stringify(item));
}

async function getBaselineLocalState(): Promise<TournamentState> {
  const user = auth.currentUser;
  const activeId = getActiveCloudTournamentId();
  if (user) {
    const mirror = loadLocalBackupMirror(getActiveWorkspaceOwnerUid(user.uid), activeId);
    if (mirror) {
      lastKnownState = mirror.state;
      return mirror.state;
    }
  }
  if (lastKnownState) {
    return lastKnownState;
  }
  const snap = await loadLocalSnapshot();
  if (snap) {
    lastKnownState = snap.state;
    return snap.state;
  }
  return {
    kataDivisions: [],
    kumiteDivisions: [],
    athletes: [],
    brackets: [],
  };
}

function buildFullSyncOp(): CloudSyncOperation {
  return async ({ user, tournamentId, tournamentName, nextState, lastUpdated, hasLoadedFromCloud }) => {
    if (!hasLoadedFromCloud) {
      throw new Error(
        'Cloud workspace has not finished loading yet. Saved to local backup — click Sync Now when online to upload.',
      );
    }
    const settings = loadAppSettings();
    await saveTournamentToCloud(user, tournamentId, tournamentName, nextState, {
      kataScoringType: kataModeToScoringType(settings.defaultKataMode),
      repechageEnabled: settings.repechageEnabled,
    });
    void lastUpdated;
  };
}

async function persistDualLayer(
  prevState: TournamentState,
  rawNextState: TournamentState,
  cloudOp: CloudSyncOperation,
): Promise<{ nextState: TournamentState; savedOffline: boolean; syncError?: string }> {
  const now = Date.now();
  const nextState: TournamentState = {
    ...rawNextState,
    initialized: true,
    lastUpdated: now,
  };
  lastKnownState = nextState;

  const user = auth.currentUser;
  const activeId = getActiveCloudTournamentId();

  const wsUid = user ? getActiveWorkspaceOwnerUid(user.uid) : null;

  // Layer 1 (Immediate local mirror + IndexedDB so data is 100% preserved even if tab closes or quota fails)
  if (wsUid) {
    saveLocalBackupMirror(wsUid, activeId, nextState, true, now);
  }
  await saveLocalSnapshot(nextState, true);

  if (!user || !wsUid) {
    emitSyncState({
      status: 'offline_backup',
      message: 'Local Backup Only (Sign in to Sync)',
      pendingSync: true,
      lastUpdated: now,
      errorDetail: null,
    });
    return { nextState, savedOffline: true };
  }

  const key = cloudKey(wsUid, activeId);
  const loaded = loadedCloudKeys.has(key);
  const tournamentName = resolveTournamentName(wsUid, activeId);

  emitSyncState({
    status: 'saving',
    message: 'Saving...',
    pendingSync: true,
    lastUpdated: now,
    errorDetail: null,
  });

  // Layer 2 (Immediate direct Firestore write/delete with try/catch — never fail silently)
  try {
    await cloudOp({
      user,
      tournamentId: activeId,
      tournamentName,
      prevState,
      nextState,
      lastUpdated: now,
      hasLoadedFromCloud: loaded,
    });
    saveLocalBackupMirror(wsUid, activeId, nextState, false, now);
    await saveLocalSnapshot(nextState, false);
    emitSyncState({
      status: 'saved',
      message: 'Saved to MySQL Cloud',
      pendingSync: false,
      lastUpdated: now,
      lastSyncedAt: now,
      errorDetail: null,
    });
    return { nextState, savedOffline: false };
  } catch (error) {
    const syncError = formatCloudSyncError(error);
    console.warn('[KAAI Cloud Sync] MySQL Cloud write/delete failed (using local backup):', error);
    saveLocalBackupMirror(wsUid, activeId, nextState, true, now);
    await saveLocalSnapshot(nextState, true);
    emitSyncState({
      status: isQuotaOrNetworkError(error) ? 'offline_backup' : 'error',
      message: 'Local Backup Only (Sync Pending)',
      pendingSync: true,
      lastUpdated: now,
      errorDetail: syncError,
    });
    return { nextState, savedOffline: true, syncError };
  }
}

async function runMutation<T extends { state: TournamentState }>(
  localOp: (current: TournamentState) => T,
  cloudOp: CloudSyncOperation = buildFullSyncOp(),
): Promise<T & MutationSyncMeta> {
  const prevState = await getBaselineLocalState();
  const result = localOp(prevState);
  const persisted = await persistDualLayer(prevState, result.state, cloudOp);
  return {
    ...result,
    state: persisted.nextState,
    savedOffline: persisted.savedOffline,
    ...(persisted.syncError ? { syncError: persisted.syncError } : {}),
  };
}

export const api = {
  getSyncState,
  subscribeSyncState,
  hasLoadedFromCloudFor,

  initializeState: async (
    explicitUser?: User | null,
  ): Promise<{
    state: TournamentState;
    pendingSync: boolean;
    source: 'device' | 'server';
    tournamentId: string;
    tournamentName: string;
    syncError?: string;
  }> => {
    const user = explicitUser ?? auth.currentUser;
    const preferredId = getActiveCloudTournamentId();
    const localSnap = await loadLocalSnapshot();

    emitSyncState({
      status: 'loading',
      message: 'Loading tournament data...',
      hasLoadedFromCloud: false,
      errorDetail: null,
    });

    if (user) {
      const wsUid = getActiveWorkspaceOwnerUid(user.uid);
      const mirror = loadLocalBackupMirror(wsUid, preferredId);
      try {
        const list = await listCloudTournaments(wsUid);
        if (list.length > 0) {
          const chosen = list.find((item) => item.id === preferredId) ?? list[0];
          setActiveCloudTournamentId(chosen.id);
          const chosenKey = cloudKey(wsUid, chosen.id);
          tournamentNameMap.set(chosenKey, chosen.name);

          const loaded = await loadTournamentFromCloud(wsUid, chosen.id);
          loadedCloudKeys.add(chosenKey);

          const chosenMirror = loadLocalBackupMirror(wsUid, chosen.id);

          // Apply cloud settings
          const cfg = loadAppSettings();
          saveAppSettings({
            ...cfg,
            defaultKataMode: scoringTypeToKataMode(loaded.kataScoringType),
            repechageEnabled: loaded.repechageEnabled,
          });
          if (typeof loaded.state.ageCutoffDate === 'string') {
            const tCfg = loadTatamiConfig();
            if ((tCfg.ageCutoffDate ?? '') !== loaded.state.ageCutoffDate) {
              saveTatamiConfig({ ...tCfg, ageCutoffDate: loaded.state.ageCutoffDate });
            }
          }

          // Preserve unsynced local backup edits if they are strictly newer than cloud!
          if (
            chosenMirror &&
            chosenMirror.pendingSync &&
            chosenMirror.lastUpdated > loaded.lastUpdated
          ) {
            lastKnownState = chosenMirror.state;
            await saveLocalSnapshot(chosenMirror.state, true);
            emitSyncState({
              status: 'offline_backup',
              message: 'Local Backup Only (Sync Pending)',
              pendingSync: true,
              hasLoadedFromCloud: true,
              lastUpdated: chosenMirror.lastUpdated,
              lastSyncedAt: loaded.lastUpdated || null,
              errorDetail:
                'Newer unsynced local edits were preserved. Click "Sync Now" to upload them to MySQL Cloud.',
            });
            return {
              state: chosenMirror.state,
              pendingSync: true,
              source: 'device',
              tournamentId: chosen.id,
              tournamentName: chosen.name,
            };
          }

          const loadedState: TournamentState = {
            ...loaded.state,
            initialized: loaded.initialized,
            lastUpdated: loaded.lastUpdated || Date.now(),
          };
          lastKnownState = loadedState;
          saveLocalBackupMirror(wsUid, chosen.id, loadedState, false, loadedState.lastUpdated);
          await saveLocalSnapshot(loadedState, false);

          emitSyncState({
            status: 'saved',
            message: 'Saved to MySQL Cloud',
            pendingSync: false,
            hasLoadedFromCloud: true,
            lastUpdated: loadedState.lastUpdated ?? Date.now(),
            lastSyncedAt: Date.now(),
            errorDetail: null,
          });

          return {
            state: loadedState,
            pendingSync: false,
            source: 'server',
            tournamentId: chosen.id,
            tournamentName: chosen.name,
          };
        }

        // Cloud returned zero tournaments for this user: check local mirror/snapshot BEFORE ever seeding defaults!
        const newKey = cloudKey(wsUid, preferredId);
        tournamentNameMap.set(
          newKey,
          preferredId === 'default' ? 'Main Tournament' : preferredId,
        );
        loadedCloudKeys.add(newKey);

        if (mirror) {
          lastKnownState = mirror.state;
          emitSyncState({
            status: 'offline_backup',
            message: 'Local Backup Only (Sync Pending)',
            pendingSync: true,
            hasLoadedFromCloud: true,
            lastUpdated: mirror.lastUpdated,
            errorDetail: null,
          });
          return {
            state: mirror.state,
            pendingSync: true,
            source: 'device',
            tournamentId: preferredId,
            tournamentName: resolveTournamentName(wsUid, preferredId),
          };
        }

        if (localSnap && localSnap.state.initialized) {
          lastKnownState = localSnap.state;
          saveLocalBackupMirror(wsUid, preferredId, localSnap.state, true, localSnap.updatedAt);
          emitSyncState({
            status: 'offline_backup',
            message: 'Local Backup Only (Sync Pending)',
            pendingSync: true,
            hasLoadedFromCloud: true,
            lastUpdated: localSnap.updatedAt,
            errorDetail: null,
          });
          return {
            state: localSnap.state,
            pendingSync: true,
            source: 'device',
            tournamentId: preferredId,
            tournamentName: resolveTournamentName(wsUid, preferredId),
          };
        }

        // Brand-new account with zero cloud docs and zero local backups: seed WKF divisions once and mark initialized: true
        const seededRaw = loadWkfDivisionsLocal(
          { kataDivisions: [], kumiteDivisions: [], athletes: [], brackets: [] },
          false,
        );
        const now = Date.now();
        const seeded: TournamentState = { ...seededRaw, initialized: true, lastUpdated: now };
        lastKnownState = seeded;
        saveLocalBackupMirror(wsUid, preferredId, seeded, true, now);
        await saveLocalSnapshot(seeded, true);

        try {
          const settings = loadAppSettings();
          await saveTournamentToCloud(
            user,
            preferredId,
            resolveTournamentName(wsUid, preferredId),
            seeded,
            {
              kataScoringType: kataModeToScoringType(settings.defaultKataMode),
              repechageEnabled: settings.repechageEnabled,
            },
          );
          saveLocalBackupMirror(wsUid, preferredId, seeded, false, now);
          await saveLocalSnapshot(seeded, false);
          emitSyncState({
            status: 'saved',
            message: 'Saved to MySQL Cloud',
            pendingSync: false,
            hasLoadedFromCloud: true,
            lastUpdated: now,
            lastSyncedAt: now,
            errorDetail: null,
          });
          return {
            state: seeded,
            pendingSync: false,
            source: 'server',
            tournamentId: preferredId,
            tournamentName: resolveTournamentName(wsUid, preferredId),
          };
        } catch (seedErr) {
          const syncError = formatCloudSyncError(seedErr);
          console.warn('[KAAI Cloud Sync] Initial cloud save failed (using local backup):', seedErr);
          emitSyncState({
            status: 'offline_backup',
            message: 'Local Backup Only (Sync Pending)',
            pendingSync: true,
            hasLoadedFromCloud: true,
            lastUpdated: now,
            errorDetail: syncError,
          });
          return {
            state: seeded,
            pendingSync: true,
            source: 'device',
            tournamentId: preferredId,
            tournamentName: resolveTournamentName(wsUid, preferredId),
            syncError,
          };
        }
      } catch (cloudError) {
        const syncError = formatCloudSyncError(cloudError);
        console.warn('[KAAI Cloud Sync] Failed to load from MySQL Cloud (using local backup):', cloudError);

        // On offline or resource-exhausted quota error, ALWAYS recover from kaai_backup_${uid}_${tournamentId} first!
        if (mirror) {
          lastKnownState = mirror.state;
          await saveLocalSnapshot(mirror.state, mirror.pendingSync);
          emitSyncState({
            status: 'offline_backup',
            message: 'Offline / Local Backup Active — Will Sync When Online',
            pendingSync: true,
            hasLoadedFromCloud: false,
            lastUpdated: mirror.lastUpdated,
            errorDetail: syncError,
          });
          return {
            state: mirror.state,
            pendingSync: true,
            source: 'device',
            tournamentId: preferredId,
            tournamentName: resolveTournamentName(wsUid, preferredId),
            syncError,
          };
        }

        if (localSnap) {
          lastKnownState = localSnap.state;
          saveLocalBackupMirror(wsUid, preferredId, localSnap.state, true, localSnap.updatedAt);
          emitSyncState({
            status: 'offline_backup',
            message: 'Offline / Local Backup Active — Will Sync When Online',
            pendingSync: true,
            hasLoadedFromCloud: false,
            lastUpdated: localSnap.updatedAt,
            errorDetail: syncError,
          });
          return {
            state: localSnap.state,
            pendingSync: true,
            source: 'device',
            tournamentId: preferredId,
            tournamentName: resolveTournamentName(wsUid, preferredId),
            syncError,
          };
        }

        const empty: TournamentState = {
          kataDivisions: [],
          kumiteDivisions: [],
          athletes: [],
          brackets: [],
        };
        lastKnownState = empty;
        emitSyncState({
          status: 'offline_backup',
          message: 'Offline / Local Backup Active — Will Sync When Online',
          pendingSync: true,
          hasLoadedFromCloud: false,
          lastUpdated: null,
          errorDetail: syncError,
        });
        return {
          state: empty,
          pendingSync: true,
          source: 'device',
          tournamentId: preferredId,
          tournamentName: resolveTournamentName(wsUid, preferredId),
          syncError,
        };
      }
    }

    // No signed-in user: load device snapshot only (never seed if device snapshot already exists)
    if (localSnap) {
      lastKnownState = localSnap.state;
      emitSyncState({
        status: 'offline_backup',
        message: 'Local Backup Only (Sync Pending)',
        pendingSync: true,
        hasLoadedFromCloud: false,
        lastUpdated: localSnap.updatedAt,
        errorDetail: null,
      });
      return {
        state: localSnap.state,
        pendingSync: true,
        source: 'device',
        tournamentId: preferredId,
        tournamentName: 'Local Tournament',
      };
    }

    const embedded =
      typeof window !== 'undefined' ? window.__KAAI_INITIAL_STATE__ : undefined;
    if (embedded) {
      lastKnownState = embedded;
      await saveLocalSnapshot(embedded, false);
      return {
        state: embedded,
        pendingSync: false,
        source: 'device',
        tournamentId: preferredId,
        tournamentName: 'Local Tournament',
      };
    }

    const seeded = loadWkfDivisionsLocal(
      { kataDivisions: [], kumiteDivisions: [], athletes: [], brackets: [] },
      false,
    );
    lastKnownState = seeded;
    await saveLocalSnapshot(seeded, false);
    return {
      state: seeded,
      pendingSync: false,
      source: 'device',
      tournamentId: preferredId,
      tournamentName: 'Local Tournament',
    };
  },

  syncPendingToServer: async (): Promise<{
    synced: boolean;
    state?: TournamentState;
    syncError?: string;
  }> => {
    const user = auth.currentUser;
    const activeId = getActiveCloudTournamentId();
    if (!user) {
      return { synced: false, syncError: 'Sign in first to sync with MySQL Cloud.' };
    }
    const wsUid = getActiveWorkspaceOwnerUid(user.uid);
    const mirror = loadLocalBackupMirror(wsUid, activeId);
    const localSnap = await loadLocalSnapshot();
    const targetState = mirror?.state ?? lastKnownState ?? localSnap?.state;
    if (!targetState) {
      return { synced: false, syncError: 'No local backup data found to sync.' };
    }

    const tournamentName = resolveTournamentName(wsUid, activeId);
    const settings = loadAppSettings();
    const now = Date.now();

    emitSyncState({
      status: 'saving',
      message: 'Saving...',
      pendingSync: true,
      errorDetail: null,
    });

    try {
      await saveTournamentToCloud(user, activeId, tournamentName, targetState, {
        kataScoringType: kataModeToScoringType(settings.defaultKataMode),
        repechageEnabled: settings.repechageEnabled,
      });
      loadedCloudKeys.add(cloudKey(wsUid, activeId));
      const syncedState: TournamentState = {
        ...targetState,
        initialized: true,
        lastUpdated: now,
      };
      lastKnownState = syncedState;
      saveLocalBackupMirror(wsUid, activeId, syncedState, false, now);
      await saveLocalSnapshot(syncedState, false);
      emitSyncState({
        status: 'saved',
        message: 'Saved to MySQL Cloud',
        pendingSync: false,
        hasLoadedFromCloud: true,
        lastUpdated: now,
        lastSyncedAt: now,
        errorDetail: null,
      });
      return { synced: true, state: syncedState };
    } catch (error) {
      const syncError = formatCloudSyncError(error);
      console.warn('[KAAI Cloud Sync] Manual Sync Now failed (using local backup):', error);
      saveLocalBackupMirror(wsUid, activeId, targetState, true, mirror?.lastUpdated ?? now);
      emitSyncState({
        status: isQuotaOrNetworkError(error) ? 'offline_backup' : 'error',
        message: 'Local Backup Only (Sync Pending)',
        pendingSync: true,
        errorDetail: syncError,
      });
      return { synced: false, state: targetState, syncError };
    }
  },

  pullLatestFromCloudIfNewer: async (
    currentLastUpdated: number,
  ): Promise<TournamentState | null> => {
    const user = auth.currentUser;
    if (!user) return null;
    const wsUid = getActiveWorkspaceOwnerUid(user.uid);
    const activeId = getActiveCloudTournamentId();
    const key = cloudKey(wsUid, activeId);
    if (!loadedCloudKeys.has(key)) return null;

    const mirrorBefore = loadLocalBackupMirror(wsUid, activeId);
    if (mirrorBefore?.pendingSync) return null;

    const loaded = await loadTournamentFromCloud(wsUid, activeId);
    if (!loaded.lastUpdated || loaded.lastUpdated <= currentLastUpdated) {
      return null;
    }

    // Re-check after async fetch to avoid overwriting unsynced local edits made mid-flight.
    const mirrorAfter = loadLocalBackupMirror(wsUid, activeId);
    if (mirrorAfter?.pendingSync) return null;
    if (lastKnownState?.lastUpdated && lastKnownState.lastUpdated >= loaded.lastUpdated) {
      return null;
    }

    const cfg = loadAppSettings();
    const nextDefaultKataMode = scoringTypeToKataMode(loaded.kataScoringType);
    if (
      cfg.defaultKataMode !== nextDefaultKataMode ||
      cfg.repechageEnabled !== loaded.repechageEnabled
    ) {
      saveAppSettings({
        ...cfg,
        defaultKataMode: nextDefaultKataMode,
        repechageEnabled: loaded.repechageEnabled,
      });
    }
    if (typeof loaded.state.ageCutoffDate === 'string') {
      const tCfg = loadTatamiConfig();
      if ((tCfg.ageCutoffDate ?? '') !== loaded.state.ageCutoffDate) {
        saveTatamiConfig({ ...tCfg, ageCutoffDate: loaded.state.ageCutoffDate });
      }
    }

    const loadedState: TournamentState = {
      ...loaded.state,
      initialized: loaded.initialized,
      lastUpdated: loaded.lastUpdated,
    };
    lastKnownState = loadedState;
    saveLocalBackupMirror(wsUid, activeId, loadedState, false, loaded.lastUpdated);
    await saveLocalSnapshot(loadedState, false);
    emitSyncState({
      status: 'saved',
      message: 'Saved to MySQL Cloud',
      pendingSync: false,
      hasLoadedFromCloud: true,
      lastUpdated: loaded.lastUpdated,
      lastSyncedAt: loaded.lastUpdated,
      errorDetail: null,
    });
    return loadedState;
  },

  restoreState: async (incomingState: TournamentState) =>
    runMutation(
      () => ({ state: incomingState }),
      async ({ user, tournamentId, tournamentName, nextState }) => {
        const settings = loadAppSettings();
        await saveTournamentToCloud(user, tournamentId, tournamentName, nextState, {
          kataScoringType: kataModeToScoringType(settings.defaultKataMode),
          repechageEnabled: settings.repechageEnabled,
        });
        loadedCloudKeys.add(cloudKey(getActiveWorkspaceOwnerUid(user.uid), tournamentId));
      },
    ),

  createDivision: (payload: {
    discipline: DivisionDiscipline;
    name: string;
    gender: Gender;
    minAge: number;
    maxAge: number;
    maxWeight: number;
    isTeam?: boolean;
    teamSize?: number;
  }) =>
    runMutation(
      (current) => ({ state: createDivisionLocal(current, payload) }),
      async ({ user, tournamentId, tournamentName, prevState, nextState, lastUpdated }) => {
        const changed = findAddedOrChangedById(
          findAllDivisions(prevState),
          findAllDivisions(nextState),
        );
        for (const div of changed) {
          await saveCloudDivision(user, tournamentId, tournamentName, div, nextState, lastUpdated);
        }
      },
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
      isTeam?: boolean;
      teamSize?: number;
    },
  ) =>
    runMutation(
      (current) => ({ state: updateDivisionLocal(current, id, payload) }),
      async ({ user, tournamentId, tournamentName, prevState, nextState, lastUpdated }) => {
        const changedDivs = findAddedOrChangedById(
          findAllDivisions(prevState),
          findAllDivisions(nextState),
        );
        for (const div of changedDivs) {
          await saveCloudDivision(user, tournamentId, tournamentName, div, nextState, lastUpdated);
        }
        const changedAthletes = findAddedOrChangedById(prevState.athletes, nextState.athletes);
        for (const ath of changedAthletes) {
          await saveCloudAthlete(user, tournamentId, tournamentName, ath, nextState, lastUpdated);
        }
      },
    ),

  deleteDivision: (id: string) =>
    runMutation(
      (current) => ({ state: deleteDivisionLocal(current, id) }),
      async ({ user, tournamentId, tournamentName, prevState, nextState, lastUpdated }) => {
        await deleteCloudDivision(user, tournamentId, tournamentName, id, nextState, lastUpdated);
        const changedAthletes = findAddedOrChangedById(prevState.athletes, nextState.athletes);
        for (const ath of changedAthletes) {
          await saveCloudAthlete(user, tournamentId, tournamentName, ath, nextState, lastUpdated);
        }
      },
    ),

  loadWkfDivisions: (replace = false) =>
    runMutation((current) => ({ state: loadWkfDivisionsLocal(current, replace) })),

  loadTeamWkfDivisions: () =>
    runMutation((current) => ({ state: loadTeamWkfDivisionsLocal(current) })),

  clearAllDivisions: () =>
    runMutation((current) => ({ state: clearAllDivisionsLocal(current) })),

  createAthlete: (payload: BulkAthleteInput) =>
    runMutation(
      (current) => ({ state: createAthleteLocal(current, payload) }),
      async ({ user, tournamentId, tournamentName, prevState, nextState, lastUpdated }) => {
        const changed = findAddedOrChangedById(prevState.athletes, nextState.athletes);
        for (const ath of changed) {
          await saveCloudAthlete(user, tournamentId, tournamentName, ath, nextState, lastUpdated);
        }
      },
    ),

  updateAthlete: (id: string, payload: BulkAthleteInput) =>
    runMutation(
      (current) => ({ state: updateAthleteLocal(current, id, payload) }),
      async ({ user, tournamentId, tournamentName, nextState, lastUpdated }) => {
        const ath = nextState.athletes.find((a) => a.id === id);
        if (ath) {
          await saveCloudAthlete(user, tournamentId, tournamentName, ath, nextState, lastUpdated);
        }
      },
    ),

  bulkCreateAthletes: (athletes: BulkAthleteInput[]) =>
    runMutation((current) => bulkCreateAthletesLocal(current, athletes)),

  deleteAthlete: (id: string) =>
    runMutation(
      (current) => ({ state: deleteAthleteLocal(current, id) }),
      async ({ user, tournamentId, tournamentName, nextState, lastUpdated }) => {
        await deleteCloudAthlete(user, tournamentId, tournamentName, id, nextState, lastUpdated);
      },
    ),

  clearAllAthletes: () =>
    runMutation((current) => ({ state: clearAllAthletesLocal(current) })),

  generateBrackets: () =>
    runMutation((current) => generateBracketsLocal(current)),

  clearBrackets: () =>
    runMutation((current) => ({ state: clearBracketsLocal(current) })),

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
      teamSeries?: TeamKumiteSeries | null;
    },
  ) =>
    runMutation(
      (current) => ({ ok: true, state: updateBoutStateLocal(current, boutId, patch) }),
      async ({ user, tournamentId, tournamentName, nextState, lastUpdated }) => {
        const br = findBracketByBoutId(nextState, boutId);
        if (br) {
          await saveCloudBracket(user, tournamentId, tournamentName, br, nextState, lastUpdated);
        }
      },
    ),

  aiMapSpreadsheetColumns: async (
    _headers: string[],
    _sampleRows: Array<Record<string, unknown>>,
  ): Promise<
    Record<'name' | 'dob' | 'weight' | 'gender' | 'dojo' | 'discipline', string | null> | null
  > => {
    return null;
  },

  declareBoutWinner: (boutId: string, winnerColor: BoutSide, reason: string) =>
    runMutation(
      (current) => declareBoutWinnerLocal(current, boutId, winnerColor, reason),
      async ({ user, tournamentId, tournamentName, nextState, lastUpdated }) => {
        const br = findBracketByBoutId(nextState, boutId);
        if (br) {
          await saveCloudBracket(user, tournamentId, tournamentName, br, nextState, lastUpdated);
        }
      },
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
    runMutation(
      (current) => saveKataScoresLocal(current, boutId, akaScores, aoScores, options),
      async ({ user, tournamentId, tournamentName, nextState, lastUpdated }) => {
        const br = findBracketByBoutId(nextState, boutId);
        if (br) {
          await saveCloudBracket(user, tournamentId, tournamentName, br, nextState, lastUpdated);
        }
      },
    ),

  resetBout: (boutId: string) =>
    runMutation(
      (current) => ({ state: resetBoutLocal(current, boutId) }),
      async ({ user, tournamentId, tournamentName, nextState, lastUpdated }) => {
        const br = findBracketByBoutId(nextState, boutId);
        if (br) {
          await saveCloudBracket(user, tournamentId, tournamentName, br, nextState, lastUpdated);
        }
      },
    ),

  getSecurityStatus: async (): Promise<SecurityStatus> => {
    return getLocalSecurityStatus();
  },

  saveSecurityPasswords: async (payload: {
    currentTatamiManagerPassword?: string;
    currentOfficialPassword?: string;
    newTatamiManagerPassword: string;
    newOfficialPassword: string;
    recoveryQuestion?: string;
    recoveryAnswer?: string;
  }): Promise<SecurityStatus & { recoveryCode?: string }> => {
    return saveLocalSecurityPasswords(payload);
  },

  recoverTatamiManagerPassword: async (payload: {
    verificationMethod: 'code' | 'official';
    recoveryCode?: string;
    officialPassword?: string;
    recoveryAnswer?: string;
    newTatamiManagerPassword: string;
  }): Promise<SecurityStatus & { recoveryCode?: string }> => {
    return recoverLocalTatamiManagerPassword(payload);
  },

  verifyDualPasswords: async (
    tatamiManagerPassword: string,
    officialPassword: string,
  ): Promise<{ ok: boolean }> => {
    await verifyLocalDualPasswords(tatamiManagerPassword, officialPassword);
    return { ok: true };
  },

  manualEditBout: async (boutId: string, payload: ManualBoutEditPayload) => {
    await verifyLocalDualPasswords(payload.tatamiManagerPassword, payload.officialPassword);
    const prevState = await getBaselineLocalState();
    const { tatamiManagerPassword: _tm, officialPassword: _off, ...editData } = payload;
    const rawNextState = manualEditBoutLocal(prevState, boutId, editData);
    const persisted = await persistDualLayer(
      prevState,
      rawNextState,
      async ({ user, tournamentId, tournamentName, nextState, lastUpdated }) => {
        const br = findBracketByBoutId(nextState, boutId);
        if (br) {
          await saveCloudBracket(user, tournamentId, tournamentName, br, nextState, lastUpdated);
        }
      },
    );
    return {
      ok: true,
      state: persisted.nextState,
      savedOffline: persisted.savedOffline,
      ...(persisted.syncError ? { syncError: persisted.syncError } : {}),
    };
  },

  updateBracketPodium: async (
    bracketId: string,
    podiumOverrides: PodiumSlots | null,
    tatamiManagerPassword: string,
    officialPassword: string,
  ) => {
    await verifyLocalDualPasswords(tatamiManagerPassword, officialPassword);
    const prevState = await getBaselineLocalState();
    const rawNextState = updateBracketPodiumOverridesLocal(prevState, bracketId, podiumOverrides);
    const persisted = await persistDualLayer(
      prevState,
      rawNextState,
      async ({ user, tournamentId, tournamentName, nextState, lastUpdated }) => {
        const br = nextState.brackets.find((b) => b.id === bracketId);
        if (br) {
          await saveCloudBracket(user, tournamentId, tournamentName, br, nextState, lastUpdated);
        }
      },
    );
    return {
      ok: true,
      state: persisted.nextState,
      savedOffline: persisted.savedOffline,
      ...(persisted.syncError ? { syncError: persisted.syncError } : {}),
    };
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
    runMutation(
      (current) => ({
        ok: true,
        state: saveKataPoolEntryLocal(current, bracketId, entry),
      }),
      async ({ user, tournamentId, tournamentName, nextState, lastUpdated }) => {
        const br = nextState.brackets.find((b) => b.id === bracketId);
        if (br) {
          await saveCloudBracket(user, tournamentId, tournamentName, br, nextState, lastUpdated);
        }
      },
    ),

  setAgeCutoffDate: (ageCutoffDate: string) => {
    const clean = (ageCutoffDate ?? '').trim();
    const cfg = loadTatamiConfig();
    saveTatamiConfig({ ...cfg, ageCutoffDate: clean });
    return runMutation((current) => ({
      ok: true,
      ageCutoffDate: clean,
      state: setAgeCutoffDateLocal(current, clean),
    }));
  },

  deleteKataPoolEntry: (bracketId: string, athleteId: string) =>
    runMutation(
      (current) => ({
        ok: true,
        state: deleteKataPoolEntryLocal(current, bracketId, athleteId),
      }),
      async ({ user, tournamentId, tournamentName, nextState, lastUpdated }) => {
        const br = nextState.brackets.find((b) => b.id === bracketId);
        if (br) {
          await saveCloudBracket(user, tournamentId, tournamentName, br, nextState, lastUpdated);
        }
      },
    ),

  setBracketKataMode: (bracketId: string, kataMode: KataJudgingMode) =>
    runMutation(
      (current) => ({
        ok: true,
        state: setBracketKataModeLocal(current, bracketId, kataMode),
      }),
      async ({ user, tournamentId, tournamentName, nextState, lastUpdated }) => {
        const br = nextState.brackets.find((b) => b.id === bracketId);
        if (br) {
          await saveCloudBracket(user, tournamentId, tournamentName, br, nextState, lastUpdated);
        }
      },
    ),

  toggleAthleteCheckIn: (athleteId: string, checkedIn: boolean) =>
    runMutation(
      (current) => ({
        ok: true,
        state: toggleAthleteCheckInLocal(current, athleteId, checkedIn),
      }),
      async ({ user, tournamentId, tournamentName, nextState, lastUpdated }) => {
        const ath = nextState.athletes.find((a) => a.id === athleteId);
        if (ath) {
          await saveCloudAthlete(user, tournamentId, tournamentName, ath, nextState, lastUpdated);
        }
      },
    ),

  setBracketTatami: (bracketId: string, tatami: string | null) =>
    runMutation(
      (current) => ({
        ok: true,
        state: setBracketTatamiLocal(current, bracketId, tatami),
      }),
      async ({ user, tournamentId, tournamentName, nextState, lastUpdated }) => {
        const br = nextState.brackets.find((b) => b.id === bracketId);
        if (br) {
          await saveCloudBracket(user, tournamentId, tournamentName, br, nextState, lastUpdated);
        }
      },
    ),
};
