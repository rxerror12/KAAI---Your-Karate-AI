export interface BoutCrowdHype {
  boutId: string;
  akaVotes: number;
  aoVotes: number;
  totalVotes: number;
  akaPercent: number;
  aoPercent: number;
  lastUpdated: number;
}

const HYPE_STORAGE_KEY = 'kaai_crowd_hype_v1';
const HYPE_CHANGE_EVENT = 'kaai:crowd-hype-changed';
const HYPE_BROADCAST_CHANNEL = 'kaai-crowd-hype-sync-v1';

let hypeBroadcast: BroadcastChannel | null = null;
function getHypeBroadcast(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!hypeBroadcast) {
    try {
      hypeBroadcast = new BroadcastChannel(HYPE_BROADCAST_CHANNEL);
    } catch {
      return null;
    }
  }
  return hypeBroadcast;
}

export function loadAllCrowdHype(): Record<string, BoutCrowdHype> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(HYPE_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, BoutCrowdHype>;
  } catch {
    return {};
  }
}

export function getBoutCrowdHype(boutId: string): BoutCrowdHype {
  const all = loadAllCrowdHype();
  if (all[boutId]) return all[boutId];

  // Base starter balance so new bouts display a lively 50/50 starting bar
  return {
    boutId,
    akaVotes: 3,
    aoVotes: 3,
    totalVotes: 6,
    akaPercent: 50,
    aoPercent: 50,
    lastUpdated: Date.now(),
  };
}

export function voteBoutCrowdHype(
  boutId: string,
  side: 'aka' | 'ao',
): BoutCrowdHype {
  const current = getBoutCrowdHype(boutId);
  const nextAka = side === 'aka' ? current.akaVotes + 1 : current.akaVotes;
  const nextAo = side === 'ao' ? current.aoVotes + 1 : current.aoVotes;
  const total = nextAka + nextAo;
  const akaPercent = Math.round((nextAka / total) * 100);
  const aoPercent = 100 - akaPercent;

  const updated: BoutCrowdHype = {
    boutId,
    akaVotes: nextAka,
    aoVotes: nextAo,
    totalVotes: total,
    akaPercent,
    aoPercent,
    lastUpdated: Date.now(),
  };

  if (typeof window !== 'undefined') {
    try {
      const all = loadAllCrowdHype();
      all[boutId] = updated;
      window.localStorage.setItem(HYPE_STORAGE_KEY, JSON.stringify(all));
      window.dispatchEvent(new CustomEvent(HYPE_CHANGE_EVENT, { detail: updated }));
      getHypeBroadcast()?.postMessage(updated);
    } catch {
      // ignore
    }
  }

  return updated;
}

export function subscribeCrowdHype(
  cb: (updated: BoutCrowdHype) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = (e: Event) => {
    const custom = e as CustomEvent<BoutCrowdHype>;
    if (custom.detail) cb(custom.detail);
  };
  const onStorage = (e: StorageEvent) => {
    if (e.key === HYPE_STORAGE_KEY && e.newValue) {
      try {
        const all = JSON.parse(e.newValue) as Record<string, BoutCrowdHype>;
        const keys = Object.keys(all);
        if (keys.length > 0) {
          cb(all[keys[keys.length - 1]]);
        }
      } catch {
        // ignore
      }
    }
  };
  const ch = getHypeBroadcast();
  const onBroadcast = (e: MessageEvent<BoutCrowdHype>) => {
    if (e.data && e.data.boutId) cb(e.data);
  };

  window.addEventListener(HYPE_CHANGE_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  ch?.addEventListener('message', onBroadcast);

  return () => {
    window.removeEventListener(HYPE_CHANGE_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
    ch?.removeEventListener('message', onBroadcast);
  };
}
