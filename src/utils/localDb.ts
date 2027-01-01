import type { TournamentState } from '../types';

const DB_NAME = 'kaai_karate_db';
const DB_VERSION = 1;
const STORE_NAME = 'tournament';
const SNAPSHOT_KEY = 'current';
const FALLBACK_KEY_PREFIX = 'kaai_tournament_snapshot_v1';

declare global {
  interface Window {
    __KAAI_SNAPSHOT_ID__?: string;
    __KAAI_INITIAL_STATE__?: TournamentState;
  }
}

function getLocalStorageKey(): string {
  if (typeof window !== 'undefined' && window.__KAAI_SNAPSHOT_ID__) {
    return `${FALLBACK_KEY_PREFIX}_${window.__KAAI_SNAPSHOT_ID__}`;
  }
  return FALLBACK_KEY_PREFIX;
}

function isFileProtocol(): boolean {
  return typeof window !== 'undefined' && window.location.protocol === 'file:';
}

export interface LocalSnapshot {
  state: TournamentState;
  updatedAt: number;
  pendingSync: boolean;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window) || isFileProtocol()) {
      reject(new Error('IndexedDB not available'));
      return;
    }
    const req = window.indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function loadLocalSnapshot(): Promise<LocalSnapshot | null> {
  try {
    const db = await openDatabase();
    return await new Promise<LocalSnapshot | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(SNAPSHOT_KEY);
      getReq.onsuccess = () => {
        const res = getReq.result as LocalSnapshot | undefined;
        resolve(res ?? null);
      };
      getReq.onerror = () => resolve(null);
    });
  } catch {
    try {
      const raw = window.localStorage.getItem(getLocalStorageKey());
      if (!raw) return null;
      return JSON.parse(raw) as LocalSnapshot;
    } catch {
      return null;
    }
  }
}

export async function saveLocalSnapshot(
  state: TournamentState,
  pendingSync: boolean,
): Promise<LocalSnapshot> {
  const snapshot: LocalSnapshot = {
    state,
    updatedAt: Date.now(),
    pendingSync,
  };

  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const putReq = store.put(snapshot, SNAPSHOT_KEY);
      putReq.onsuccess = () => resolve();
      putReq.onerror = () => reject(putReq.error);
    });
  } catch {
    try {
      window.localStorage.setItem(getLocalStorageKey(), JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota errors
    }
  }

  return snapshot;
}

export interface LocalBackupMirror {
  state: TournamentState;
  lastUpdated: number;
  pendingSync: boolean;
  initialized: boolean;
}

export function getUserTournamentBackupKey(uid: string, tournamentId: string): string {
  return `kaai_backup_${uid}_${tournamentId}`;
}

export function saveLocalBackupMirror(
  uid: string,
  tournamentId: string,
  state: TournamentState,
  pendingSync: boolean,
  lastUpdated: number = Date.now(),
): LocalBackupMirror | null {
  if (typeof window === 'undefined' || !uid || !tournamentId) return null;
  const mirror: LocalBackupMirror = {
    state: {
      ...state,
      initialized: true,
      lastUpdated,
    },
    lastUpdated,
    pendingSync,
    initialized: true,
  };
  try {
    window.localStorage.setItem(
      getUserTournamentBackupKey(uid, tournamentId),
      JSON.stringify(mirror),
    );
    return mirror;
  } catch (err) {
    console.warn('[KAAI Local Backup] Failed to write localStorage mirror:', err);
    return null;
  }
}

export function loadLocalBackupMirror(
  uid: string,
  tournamentId: string,
): LocalBackupMirror | null {
  if (typeof window === 'undefined' || !uid || !tournamentId) return null;
  try {
    const raw = window.localStorage.getItem(getUserTournamentBackupKey(uid, tournamentId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalBackupMirror>;
    if (!parsed || !parsed.state || typeof parsed.state !== 'object') return null;
    const st = parsed.state as TournamentState;
    if (
      !Array.isArray(st.kataDivisions) ||
      !Array.isArray(st.kumiteDivisions) ||
      !Array.isArray(st.athletes) ||
      !Array.isArray(st.brackets)
    ) {
      return null;
    }
    return {
      state: st,
      lastUpdated: typeof parsed.lastUpdated === 'number' ? parsed.lastUpdated : 0,
      pendingSync: Boolean(parsed.pendingSync),
      initialized: parsed.initialized !== false,
    };
  } catch (err) {
    console.warn('[KAAI Local Backup] Failed to parse localStorage mirror:', err);
    return null;
  }
}

export function markLocalBackupMirrorSynced(
  uid: string,
  tournamentId: string,
  syncedAt: number = Date.now(),
): void {
  const existing = loadLocalBackupMirror(uid, tournamentId);
  if (!existing) return;
  saveLocalBackupMirror(uid, tournamentId, existing.state, false, syncedAt);
}

