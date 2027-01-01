import type { KataJudgingMode } from '../types';
import { getStoredQrBaseUrl, setStoredQrBaseUrl } from './athleteStats';
import type { VoiceControlLocale } from './voiceCommands';

export type AppTheme = 'dark' | 'light';
export type VoiceEngineMode = 'offline' | 'hybrid' | 'speech' | 'local';

export interface AppSettings {
  theme: AppTheme;
  qrCheckInEnabled: boolean;
  directCheckInEnabled: boolean;
  qrPassesEnabled: boolean;
  announceOnCheckIn: boolean;
  defaultQrMode: 'smart-link' | 'offline-text';
  defaultKataMode: KataJudgingMode;
  defaultKumiteDurationSec: number;
  defaultKumitePointGap: number;
  voiceCommandsEnabled: boolean;
  voiceCalloutsEnabled: boolean;
  voiceRate: number;
  voiceControlLocale: VoiceControlLocale;
  selectedMicId: string;
  voiceEngineMode: VoiceEngineMode;
  voiceSettingsVersion?: number;
  arenaWalkoutEnabled: boolean;
  videoReplayEnabled: boolean;
  sameDojoSeparationEnabled: boolean;
  judgeKeypadsEnabled: boolean;
  twoSecondSyncRuleEnabled: boolean;
  athleteQrEnabled: boolean;
  coachQrEnabled: boolean;
  judgeAnalyticsEnabled: boolean;
  teamEventsEnabled: boolean;
  aiCamCommentaryEnabled: boolean;
  selectedCameraId: string;
  repechageEnabled: boolean;
  categoryRepechageOverrides: Record<string, boolean>;
  categoryKataModeOverrides: Record<string, KataJudgingMode>;
}

const APP_SETTINGS_STORAGE_KEY = 'kaai_app_settings_v1';
const APP_SETTINGS_CHANGE_EVENT = 'kaai:app-settings-changed';

export function applyThemeToDocument(theme: AppTheme): void {
  if (typeof document === 'undefined') return;
  const isDark = theme !== 'light';
  document.documentElement.classList.toggle('dark', isDark);
  document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', isDark ? '#0C0D10' : '#F7F4ED');
  }
}

export function getDefaultAppSettings(): AppSettings {
  return {
    theme: 'dark',
    qrCheckInEnabled: true,
    directCheckInEnabled: false,
    qrPassesEnabled: false,
    announceOnCheckIn: true,
    defaultQrMode: 'smart-link',
    defaultKataMode: 'pool',
    defaultKumiteDurationSec: 120,
    defaultKumitePointGap: 8,
    voiceCommandsEnabled: true,
    voiceCalloutsEnabled: true,
    voiceRate: 0.92,
    voiceControlLocale: 'ja-JP',
    selectedMicId: '',
    voiceEngineMode: 'offline',
    voiceSettingsVersion: 3,
    arenaWalkoutEnabled: false,
    videoReplayEnabled: false,
    sameDojoSeparationEnabled: false,
    judgeKeypadsEnabled: false,
    twoSecondSyncRuleEnabled: true,
    athleteQrEnabled: true,
    coachQrEnabled: true,
    judgeAnalyticsEnabled: false,
    teamEventsEnabled: true,
    aiCamCommentaryEnabled: false,
    selectedCameraId: '',
    repechageEnabled: true,
    categoryRepechageOverrides: {},
    categoryKataModeOverrides: {},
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
      theme: parsed.theme === 'light' ? 'light' : 'dark',
      qrCheckInEnabled:
        typeof parsed.qrCheckInEnabled === 'boolean'
          ? parsed.qrCheckInEnabled
          : defaults.qrCheckInEnabled,
      directCheckInEnabled:
        typeof parsed.directCheckInEnabled === 'boolean'
          ? parsed.directCheckInEnabled
          : defaults.directCheckInEnabled,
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
      voiceCommandsEnabled:
        typeof parsed.voiceCommandsEnabled === 'boolean'
          ? parsed.voiceCommandsEnabled
          : defaults.voiceCommandsEnabled,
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
        (parsed.voiceSettingsVersion ?? 0) < 3
          ? 'ja-JP'
          : parsed.voiceControlLocale === 'ja-JP' ||
              parsed.voiceControlLocale === 'en-US' ||
              parsed.voiceControlLocale === 'en-IN'
            ? parsed.voiceControlLocale
            : 'ja-JP',
      selectedMicId:
        typeof parsed.selectedMicId === 'string'
          ? parsed.selectedMicId
          : defaults.selectedMicId,
      voiceEngineMode:
        (parsed.voiceSettingsVersion ?? 0) < 3
          ? 'offline'
          : parsed.voiceEngineMode === 'offline' ||
              parsed.voiceEngineMode === 'speech' ||
              parsed.voiceEngineMode === 'hybrid' ||
              parsed.voiceEngineMode === 'local'
            ? parsed.voiceEngineMode
            : 'offline',
      voiceSettingsVersion: 3,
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
      judgeAnalyticsEnabled:
        typeof parsed.judgeAnalyticsEnabled === 'boolean'
          ? parsed.judgeAnalyticsEnabled
          : defaults.judgeAnalyticsEnabled,
      teamEventsEnabled:
        typeof parsed.teamEventsEnabled === 'boolean'
          ? parsed.teamEventsEnabled
          : defaults.teamEventsEnabled,
      aiCamCommentaryEnabled:
        typeof parsed.aiCamCommentaryEnabled === 'boolean'
          ? parsed.aiCamCommentaryEnabled
          : defaults.aiCamCommentaryEnabled,
      selectedCameraId:
        typeof parsed.selectedCameraId === 'string'
          ? parsed.selectedCameraId
          : defaults.selectedCameraId,
      repechageEnabled:
        typeof parsed.repechageEnabled === 'boolean'
          ? parsed.repechageEnabled
          : defaults.repechageEnabled,
      categoryRepechageOverrides:
        parsed.categoryRepechageOverrides && typeof parsed.categoryRepechageOverrides === 'object'
          ? parsed.categoryRepechageOverrides
          : defaults.categoryRepechageOverrides,
      categoryKataModeOverrides:
        parsed.categoryKataModeOverrides && typeof parsed.categoryKataModeOverrides === 'object'
          ? parsed.categoryKataModeOverrides
          : defaults.categoryKataModeOverrides,
    };
  } catch {
    return defaults;
  }
}

export function saveAppSettings(settings: AppSettings, qrBaseUrl?: string): AppSettings {
  applyThemeToDocument(settings.theme);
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
