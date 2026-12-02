import type { Bout, Bracket } from '../types';

export interface TatamiScheduleConfig {
  defaultMinutesPerBout: number;
  tatamiDelayMinutes: Record<string, number>;
  tatamiPacingMinutes: Record<string, number>;
  tatamiBreakNotice: Record<string, string>;
  customBoutEtas: Record<string, string>;
  customDivisionEtas: Record<string, string>;
  lastUpdated: number;
  updatedBy?: 'manager' | 'official' | 'system';
}

const SCHEDULE_STORAGE_KEY = 'kaai_tatami_schedule_v1';
const SCHEDULE_CHANGE_EVENT = 'kaai:tatami-schedule-changed';
const SCHEDULE_BROADCAST_CHANNEL = 'kaai-tatami-schedule-sync-v1';

let broadcastChannel: BroadcastChannel | null = null;
function getScheduleBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return null;
  if (!broadcastChannel) {
    try {
      broadcastChannel = new BroadcastChannel(SCHEDULE_BROADCAST_CHANNEL);
    } catch {
      return null;
    }
  }
  return broadcastChannel;
}

export function getDefaultScheduleConfig(): TatamiScheduleConfig {
  return {
    defaultMinutesPerBout: 4.5,
    tatamiDelayMinutes: {},
    tatamiPacingMinutes: {},
    tatamiBreakNotice: {},
    customBoutEtas: {},
    customDivisionEtas: {},
    lastUpdated: Date.now(),
    updatedBy: 'system',
  };
}

export function loadTatamiScheduleConfig(): TatamiScheduleConfig {
  const defaults = getDefaultScheduleConfig();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(SCHEDULE_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<TatamiScheduleConfig>;
    return {
      defaultMinutesPerBout:
        typeof parsed.defaultMinutesPerBout === 'number' && parsed.defaultMinutesPerBout >= 1
          ? parsed.defaultMinutesPerBout
          : defaults.defaultMinutesPerBout,
      tatamiDelayMinutes: parsed.tatamiDelayMinutes ?? {},
      tatamiPacingMinutes: parsed.tatamiPacingMinutes ?? {},
      tatamiBreakNotice: parsed.tatamiBreakNotice ?? {},
      customBoutEtas: parsed.customBoutEtas ?? {},
      customDivisionEtas: parsed.customDivisionEtas ?? {},
      lastUpdated: parsed.lastUpdated ?? Date.now(),
      updatedBy: parsed.updatedBy ?? 'system',
    };
  } catch {
    return defaults;
  }
}

export function saveTatamiScheduleConfig(
  config: TatamiScheduleConfig,
  updatedBy: 'manager' | 'official' = 'official',
): TatamiScheduleConfig {
  const next: TatamiScheduleConfig = {
    ...config,
    lastUpdated: Date.now(),
    updatedBy,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(SCHEDULE_STORAGE_KEY, JSON.stringify(next));
      window.dispatchEvent(new CustomEvent(SCHEDULE_CHANGE_EVENT, { detail: next }));
      getScheduleBroadcastChannel()?.postMessage(next);
    } catch {
      // ignore storage errors
    }
  }
  return next;
}

export function subscribeTatamiSchedule(cb: (cfg: TatamiScheduleConfig) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = () => cb(loadTatamiScheduleConfig());
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === SCHEDULE_STORAGE_KEY) {
      cb(loadTatamiScheduleConfig());
    }
  };
  const ch = getScheduleBroadcastChannel();
  const onBroadcast = (e: MessageEvent<TatamiScheduleConfig>) => {
    if (e.data && typeof e.data.lastUpdated === 'number') {
      cb(e.data);
    }
  };
  window.addEventListener(SCHEDULE_CHANGE_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  ch?.addEventListener('message', onBroadcast);

  return () => {
    window.removeEventListener(SCHEDULE_CHANGE_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
    ch?.removeEventListener('message', onBroadcast);
  };
}

export interface CalculatedBoutEta {
  boutId: string;
  tatami: string;
  queueIndex: number; // 0 = now on mat, 1 = on deck, 2 = in the hole, 3+ = queued
  queueBadge: string;
  minutesAway: number;
  estimatedStartTimeStr: string;
  isManualEta: boolean;
  delayMinutes: number;
  breakNotice: string | null;
}

function formatClockTime(d: Date): string {
  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  hours = hours ? hours : 12;
  return `${hours}:${minutes} ${ampm}`;
}

/**
 * Calculates live estimated start times and queue positions for upcoming bouts in a Tatami.
 */
export function calculateMatQueueEtas(
  upcomingBouts: Array<{ bout: Bout; bracket: Bracket }>,
  matName: string,
  scheduleConfig?: TatamiScheduleConfig,
): Map<string, CalculatedBoutEta> {
  const config = scheduleConfig ?? loadTatamiScheduleConfig();
  const pacingMinutes =
    config.tatamiPacingMinutes[matName] ?? config.defaultMinutesPerBout ?? 4.5;
  const delayMinutes = config.tatamiDelayMinutes[matName] ?? 0;
  const breakNotice = config.tatamiBreakNotice[matName]?.trim() || null;

  const result = new Map<string, CalculatedBoutEta>();
  const now = new Date();
  let accumulatedMinutes = delayMinutes > 0 ? delayMinutes : 0;

  upcomingBouts.forEach((item, index) => {
    const bout = item.bout;
    const isFirstActive = index === 0 && bout.status === 'in_progress';
    const manualEta = config.customBoutEtas[bout.id]?.trim() || null;

    let minutesAway = 0;
    if (index === 0) {
      minutesAway = 0;
      if (isFirstActive && bout.remainingSeconds > 0) {
        accumulatedMinutes += Math.max(0.5, bout.remainingSeconds / 60);
      } else {
        accumulatedMinutes += pacingMinutes;
      }
    } else {
      minutesAway = Math.round(accumulatedMinutes);
      accumulatedMinutes += pacingMinutes;
    }

    const estDate = new Date(now.getTime() + minutesAway * 60 * 1000);
    const estTimeStr = manualEta ? manualEta : formatClockTime(estDate);

    let queueBadge = `Queued #${index + 1}`;
    if (index === 0) {
      queueBadge = isFirstActive ? 'NOW ON MAT' : 'STARTING NOW';
    } else if (index === 1) {
      queueBadge = 'ON DECK (NEXT)';
    } else if (index === 2) {
      queueBadge = 'IN THE HOLE (2 AWAY)';
    }

    result.set(bout.id, {
      boutId: bout.id,
      tatami: matName,
      queueIndex: index,
      queueBadge,
      minutesAway,
      estimatedStartTimeStr: estTimeStr,
      isManualEta: Boolean(manualEta),
      delayMinutes,
      breakNotice,
    });
  });

  return result;
}
