import type { KataJudgingMode } from '../types';
import { getStoredQrBaseUrl, setStoredQrBaseUrl } from './athleteStats';
import type { VoiceControlLocale } from './voiceCommands';

export interface AppSettings {
  qrCheckInEnabled: boolean;
  qrPassesEnabled: boolean;
  announceOnCheckIn: boolean;
  defaultQrMode: 'smart-link' | 'offline-text';
  defaultKataMode: KataJudgingMode;
  defaultKumiteDurationSec: number;
  defaultKumitePointGap: number;
  voiceCalloutsEnabled: boolean;
  voiceRate: number;
  voiceControlLocale: VoiceControlLocale;
  arenaWalkoutEnabled: boolean;
  videoReplayEnabled: boolean;
  sameDojoSeparationEnabled: boolean;
  judgeKeypadsEnabled: boolean;
  twoSecondSyncRuleEnabled: boolean;
  athleteQrEnabled: boolean;
  coachQrEnabled: boolean;
  aiCamCommentaryEnabled: boolean;
  selectedCameraId: string;
}

const APP_SETTINGS_STORAGE_KEY = 'kaai_app_settings_v1';
const APP_SETTINGS_CHANGE_EVENT = 'kaai:app-settings-changed';

export function getDefaultAppSettings(): AppSettings {
  return {
    qrCheckInEnabled: true,
    qrPassesEnabled: false,
    announceOnCheckIn: true,
    defaultQrMode: 'smart-link',
    defaultKataMode: 'pool',
    defaultKumiteDurationSec: 120,
    defaultKumitePointGap: 8,
    voiceCalloutsEnabled: true,
    voiceRate: 0.92,
    voiceControlLocale: 'en-IN',
    arenaWalkoutEnabled: false,
    videoReplayEnabled: false,
    sameDojoSeparationEnabled: false,
    judgeKeypadsEnabled: false,
    twoSecondSyncRuleEnabled: false,
    athleteQrEnabled: true,
    coachQrEnabled: true,
    aiCamCommentaryEnabled: false,
    selectedCameraId: '',
  };
}

export function loadAppSettings(): AppSettings {
  const defaults = getDefaultAppSettings();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(APP_SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      qrCheckInEnabled:
        typeof parsed.qrCheckInEnabled === 'boolean'
          ? parsed.qrCheckInEnabled
          : defaults.qrCheckInEnabled,
      qrPassesEnabled:
        typeof parsed.qrPassesEnabled === 'boolean'
          ? parsed.qrPassesEnabled
          : defaults.qrPassesEnabled,
      announceOnCheckIn:
        typeof parsed.announceOnCheckIn === 'boolean'
          ? parsed.announceOnCheckIn
          : defaults.announceOnCheckIn,
      defaultQrMode:
        parsed.defaultQrMode === 'offline-text' ? 'offline-text' : 'smart-link',
      defaultKataMode:
        parsed.defaultKataMode === 'points' || parsed.defaultKataMode === 'flags'
          ? parsed.defaultKataMode
          : 'pool',
      defaultKumiteDurationSec:
        typeof parsed.defaultKumiteDurationSec === 'number' &&
        parsed.defaultKumiteDurationSec >= 30
          ? parsed.defaultKumiteDurationSec
          : defaults.defaultKumiteDurationSec,
      defaultKumitePointGap:
        typeof parsed.defaultKumitePointGap === 'number' && parsed.defaultKumitePointGap >= 4
          ? parsed.defaultKumitePointGap
          : defaults.defaultKumitePointGap,
      voiceCalloutsEnabled:
        typeof parsed.voiceCalloutsEnabled === 'boolean'
          ? parsed.voiceCalloutsEnabled
          : defaults.voiceCalloutsEnabled,
      voiceRate:
        typeof parsed.voiceRate === 'number' &&
        parsed.voiceRate >= 0.7 &&
        parsed.voiceRate <= 1.25
          ? parsed.voiceRate
          : defaults.voiceRate,
      voiceControlLocale:
        parsed.voiceControlLocale === 'en-US' || parsed.voiceControlLocale === 'ja-JP'
          ? parsed.voiceControlLocale
          : 'en-IN',
      arenaWalkoutEnabled:
        typeof parsed.arenaWalkoutEnabled === 'boolean'
          ? parsed.arenaWalkoutEnabled
          : defaults.arenaWalkoutEnabled,
      videoReplayEnabled:
        typeof parsed.videoReplayEnabled === 'boolean'
          ? parsed.videoReplayEnabled
          : defaults.videoReplayEnabled,
      sameDojoSeparationEnabled:
        typeof parsed.sameDojoSeparationEnabled === 'boolean'
          ? parsed.sameDojoSeparationEnabled
          : defaults.sameDojoSeparationEnabled,
      judgeKeypadsEnabled:
        typeof parsed.judgeKeypadsEnabled === 'boolean'
          ? parsed.judgeKeypadsEnabled
          : defaults.judgeKeypadsEnabled,
      twoSecondSyncRuleEnabled:
        typeof parsed.twoSecondSyncRuleEnabled === 'boolean'
          ? parsed.twoSecondSyncRuleEnabled
          : defaults.twoSecondSyncRuleEnabled,
      athleteQrEnabled:
        typeof parsed.athleteQrEnabled === 'boolean'
          ? parsed.athleteQrEnabled
          : defaults.athleteQrEnabled,
      coachQrEnabled:
        typeof parsed.coachQrEnabled === 'boolean'
          ? parsed.coachQrEnabled
          : defaults.coachQrEnabled,
      aiCamCommentaryEnabled:
        typeof parsed.aiCamCommentaryEnabled === 'boolean'
          ? parsed.aiCamCommentaryEnabled
          : defaults.aiCamCommentaryEnabled,
      selectedCameraId:
        typeof parsed.selectedCameraId === 'string'
          ? parsed.selectedCameraId
          : defaults.selectedCameraId,
    };
  } catch {
    return defaults;
  }
}

export function saveAppSettings(settings: AppSettings, qrBaseUrl?: string): AppSettings {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
      if (typeof qrBaseUrl === 'string') {
        setStoredQrBaseUrl(qrBaseUrl);
      }
      window.dispatchEvent(new CustomEvent(APP_SETTINGS_CHANGE_EVENT, { detail: settings }));
    } catch {
      // ignore storage errors
    }
  }
  return settings;
}

export function getAppSettingsSnapshot(): AppSettings & { qrBaseUrl: string } {
  return {
    ...loadAppSettings(),
    qrBaseUrl: getStoredQrBaseUrl(),
  };
}

export function subscribeAppSettings(cb: (next: AppSettings) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onCustom = () => cb(loadAppSettings());
  const onStorage = (e: StorageEvent) => {
    if (!e.key || e.key === APP_SETTINGS_STORAGE_KEY) {
      cb(loadAppSettings());
    }
  };
  window.addEventListener(APP_SETTINGS_CHANGE_EVENT, onCustom);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(APP_SETTINGS_CHANGE_EVENT, onCustom);
    window.removeEventListener('storage', onStorage);
  };
}
