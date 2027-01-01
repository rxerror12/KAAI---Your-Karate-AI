import { useEffect, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Clapperboard,
  Download,
  FileCode2,
  Gauge,
  GitBranch,
  KeyRound,
  MapPin,
  Minus,
  Moon,
  Plus,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Smartphone,
  Sun,
  Tablet,
  Trash2,
  Upload,
  Users,
  Video,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import type { KataJudgingMode, SecurityStatus, TournamentState } from '../types';
import {
  getDefaultAppSettings,
  loadAppSettings,
  saveAppSettings,
  type AppSettings,
  type VoiceEngineMode,
} from '../utils/appSettings';
import { type MicMonitorHandle, startMicMonitor } from '../utils/audioDevices';
import type { VoiceControlLocale } from '../utils/voiceCommands';
import { VoiceMicSetupPanel } from './VoiceMicSetupPanel';
import {
  DEFAULT_SHARED_QR_BASE_URL,
  getStoredQrBaseUrl,
  setStoredQrBaseUrl,
} from '../utils/athleteStats';
import { getAvailableVoicesInfo, speakIndianCallout } from '../utils/audio';
import { downloadStandaloneAppHtml } from '../utils/exportHtml';
import { loadCertificateSettings } from '../utils/pdfPassesAndCerts';
import {
  clampTatamiCount,
  getActiveMatNames,
  loadTatamiConfig,
  MAX_TATAMI_COUNT,
  MIN_TATAMI_COUNT,
  saveTatamiConfig,
  type TatamiConfig,
} from '../utils/tatamiConfig';
import type { ViewId } from './DashboardView';
import { FirebaseCloudPanel } from './FirebaseCloudPanel';
import { GoogleDriveBackupPanel } from './GoogleDriveBackupPanel';
import { PWAInstallButton } from './PWAInstallButton';
import { updateServerJudgeSettings } from '../utils/judgeSync';

interface SettingsViewProps {
  state: TournamentState;
  pendingSync: boolean;
  securityStatus: SecurityStatus;
  onNavigate: (view: ViewId) => void;
  onOpenSecuritySettings: () => void;
  onOpenFactoryReset: () => void;
  onRestoreBackup: (backup: TournamentState) => Promise<void>;
  onSetBracketKataMode?: (bracketId: string, kataMode: KataJudgingMode) => Promise<void>;
  onRegenerateBrackets?: () => Promise<void>;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function SettingsView({
  state,
  pendingSync,
  securityStatus,
  onNavigate,
  onOpenSecuritySettings,
  onOpenFactoryReset,
  onRestoreBackup,
  onSetBracketKataMode,
  onRegenerateBrackets,
  onNotify,
}: SettingsViewProps) {
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());
  const [qrBaseUrl, setQrBaseUrl] = useState<string>(() => getStoredQrBaseUrl());
  const [tatamiConfig, setTatamiConfig] = useState<TatamiConfig>(() => loadTatamiConfig());
  const [newMatName, setNewMatName] = useState('');
  const [downloadingHtml, setDownloadingHtml] = useState(false);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [micTestOn, setMicTestOn] = useState(false);
  const [micTestLevel, setMicTestLevel] = useState(0);
  const [micTestLabel, setMicTestLabel] = useState('');
  const [micTestFellBack, setMicTestFellBack] = useState(false);
  const micTestRef = useRef<MicMonitorHandle | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices.enumerateDevices().then((devices) => {
        setVideoDevices(devices.filter((d) => d.kind === 'videoinput'));
      }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!micTestOn) {
      micTestRef.current?.stop();
      micTestRef.current = null;
      setMicTestLevel(0);
      setMicTestFellBack(false);
      return;
    }
    const monitor = startMicMonitor({
      deviceId: settings.selectedMicId || '',
      onLevel: (lvl) => setMicTestLevel(lvl),
      onActiveDevice: (_id, label, fellBack) => {
        setMicTestLabel(label);
        setMicTestFellBack(fellBack);
      },
      onError: () => {
        setMicTestOn(false);
      },
    });
    micTestRef.current = monitor;
    return () => {
      monitor.stop();
      if (micTestRef.current === monitor) micTestRef.current = null;
    };
  }, [micTestOn, settings.selectedMicId]);

  const voiceInfo = getAvailableVoicesInfo();
  const certSettings = loadCertificateSettings();
  const activeMats = getActiveMatNames(tatamiConfig);

  function updateSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    const next = { ...settings, [key]: value };
    setSettings(next);
    saveAppSettings(next);
    if (key === 'judgeKeypadsEnabled' || key === 'twoSecondSyncRuleEnabled') {
      void updateServerJudgeSettings({
        judgeKeypadsEnabled: next.judgeKeypadsEnabled,
        twoSecondSyncRuleEnabled: next.twoSecondSyncRuleEnabled,
      });
    }
  }

  function handleQrBaseUrlChange(val: string) {
    setQrBaseUrl(val);
    setStoredQrBaseUrl(val);
  }

  function handleSetActiveTatamiCount(nextCount: number) {
    const updated = saveTatamiConfig({
      ...tatamiConfig,
      activeCount: clampTatamiCount(nextCount),
    });
    setTatamiConfig(updated);
  }

  function handleAddCustomMat(e: React.FormEvent) {
    e.preventDefault();
    const clean = newMatName.trim();
    if (!clean) return;
    if (activeMats.some((m) => m.toLowerCase() === clean.toLowerCase())) {
      onNotify(`${clean} already exists.`, 'info');
      return;
    }
    const updated = saveTatamiConfig({
      ...tatamiConfig,
      customMats: [...tatamiConfig.customMats, clean],
    });
    setTatamiConfig(updated);
    setNewMatName('');
    onNotify(`Added ${clean}.`, 'success');
  }

  function handleRemoveCustomMat(name: string) {
    const updated = saveTatamiConfig({
      ...tatamiConfig,
      customMats: tatamiConfig.customMats.filter((m) => m !== name),
    });
    setTatamiConfig(updated);
    onNotify(`Removed custom mat ${name}.`, 'info');
  }

  function handleResetAllDefaults() {
    const defaults = getDefaultAppSettings();
    setSettings(defaults);
    saveAppSettings(defaults);
    onNotify('App defaults restored.', 'info');
  }

  function handleExportBackup() {
    const payload = JSON.stringify(state, null, 2);
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const dateStamp = new Date().toISOString().split('T')[0];
    link.download = `kaai-tournament-backup-${dateStamp}.json`;
    link.click();
    URL.revokeObjectURL(url);
    onNotify('Tournament backup exported to JSON.', 'success');
  }

  function handleImportBackup(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const parsed = JSON.parse(String(ev.target?.result ?? '')) as Partial<TournamentState>;
        if (
          !Array.isArray(parsed.kataDivisions) ||
          !Array.isArray(parsed.kumiteDivisions) ||
          !Array.isArray(parsed.athletes) ||
          !Array.isArray(parsed.brackets)
        ) {
          onNotify('Invalid tournament backup file.', 'error');
          return;
        }
        await onRestoreBackup({
          kataDivisions: parsed.kataDivisions,
          kumiteDivisions: parsed.kumiteDivisions,
          athletes: parsed.athletes,
          brackets: parsed.brackets,
        });
      } catch {
        onNotify('Could not read JSON backup file.', 'error');
      } finally {
        if (backupInputRef.current) backupInputRef.current.value = '';
      }
    };
    reader.readAsText(file);
  }

  return (
    <div className="space-y-8">
      {/* HEADER */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl md:text-[28px] font-extrabold tracking-tight text-[#27251F] dark:text-[#F5F2EB]">
            Tournament Settings &amp; Defaults
          </h1>
          <p className="text-sm text-[#716D65] dark:text-[#A8A298] mt-1">
            Configure QR Check-In, active Tatamis, default scoring rules, voice announcements, security locks, and backups in one place.
          </p>
        </div>

        <button
          type="button"
          onClick={handleResetAllDefaults}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors whitespace-nowrap shrink-0 shadow-[0_1px_2px_rgba(39,37,31,0.03)]"
        >
          <RotateCcw className="w-3.5 h-3.5 text-[#716D65] dark:text-[#A8A298]" />
          Reset App Defaults
        </button>
      </div>

      {/* SECTION 0A: APPEARANCE & THEME (DARK / LIGHT) */}
      <section className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 flex flex-wrap items-center justify-between gap-4 shadow-[0_1px_3px_rgba(39,37,31,0.04)] dark:shadow-[0_2px_10px_rgba(0,0,0,0.45)]">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#D8D0C2] dark:border-[#302D28] flex items-center justify-center shrink-0 mt-0.5">
            {settings.theme === 'dark' ? (
              <Moon className="w-4 h-4 text-[#8A692B] dark:text-[#DFBE76]" />
            ) : (
              <Sun className="w-4 h-4 text-[#8A692B] dark:text-[#DFBE76]" />
            )}
          </div>
          <div>
            <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
              Interface Theme (Dark / Light)
            </h2>
            <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
              {settings.theme === 'dark'
                ? 'Obsidian Black & Champagne Gold dark mode is active (default).'
                : 'Warm Ivory & Champagne Gold light mode is active.'}
            </p>
          </div>
        </div>

        <div
          role="group"
          aria-label="Interface theme mode"
          className="inline-flex items-center p-1 rounded-[10px] bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] gap-1 shrink-0"
        >
          <button
            type="button"
            onClick={() => updateSetting('theme', 'dark')}
            aria-pressed={settings.theme === 'dark'}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[8px] text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
              settings.theme === 'dark'
                ? 'bg-[#27251F] text-[#FFFFFF] dark:bg-[#B9954D] dark:text-[#0A0A0A] shadow-xs'
                : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            Dark Mode
          </button>
          <button
            type="button"
            onClick={() => updateSetting('theme', 'light')}
            aria-pressed={settings.theme === 'light'}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[8px] text-xs font-bold transition-colors whitespace-nowrap shrink-0 ${
              settings.theme === 'light'
                ? 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] border border-[#D8D0C2] dark:border-[#302D28] shadow-xs'
                : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            Light Mode
          </button>
        </div>
      </section>

      {/* SECTION 1: QR CHECK-IN & ATHLETE PASSES */}
      <section className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] divide-y divide-[#EEE9E0] dark:divide-[#1B1A17] shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
        <div className="px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <QrCode className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37] shrink-0" />
            <div>
              <label
                htmlFor="settings-enable-checkin-toggle"
                className="block text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]"
              >
                Enable Check-In
              </label>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298]">
                {settings.qrCheckInEnabled
                  ? 'ON: Check-in tracking is active across the top bar, Athletes roster, Highlights attendance, and Check-In Desk.'
                  : 'OFF: Check-in controls and QR tracking are hidden across the app.'}
              </p>
            </div>
          </div>

          <button
            id="settings-enable-checkin-toggle"
            type="button"
            role="switch"
            aria-checked={settings.qrCheckInEnabled}
            onClick={() => updateSetting('qrCheckInEnabled', !settings.qrCheckInEnabled)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors ${
              settings.qrCheckInEnabled
                ? 'bg-[#D4AF37] border-[#D4AF37]'
                : 'bg-[#D8D0C2] dark:bg-[#262A33] border-[#D8D0C2] dark:border-[#313642]'
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-[#0C0D10] shadow transition-transform mt-[1px] ${
                settings.qrCheckInEnabled ? 'translate-x-5' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>

        <div
          className={`px-6 py-4 flex items-center justify-between gap-4 transition-opacity ${
            settings.qrCheckInEnabled ? '' : 'opacity-50'
          }`}
        >
          <div className="flex items-center gap-3">
            <Zap className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37] shrink-0" />
            <div>
              <label
                htmlFor="settings-direct-checkin-toggle"
                className="block text-sm font-semibold text-[#27251F] dark:text-[#F3F4F6]"
              >
                Direct Check-In
              </label>
              <p className="text-xs text-[#716D65] dark:text-[#9CA3AF]">
                {settings.directCheckInEnabled
                  ? 'ON: Instant one-tap/scan check-in; skips auto-opening the Weigh-In Station.'
                  : 'OFF: Standard mode loads checked-in athletes into the Weigh-In Station.'}
              </p>
            </div>
          </div>

          <button
            id="settings-direct-checkin-toggle"
            type="button"
            role="switch"
            aria-checked={settings.directCheckInEnabled}
            disabled={!settings.qrCheckInEnabled}
            onClick={() => updateSetting('directCheckInEnabled', !settings.directCheckInEnabled)}
            className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border transition-colors ${
              !settings.qrCheckInEnabled ? 'cursor-not-allowed' : 'cursor-pointer'
            } ${
              settings.directCheckInEnabled && settings.qrCheckInEnabled
                ? 'bg-[#D4AF37] border-[#D4AF37]'
                : 'bg-[#D8D0C2] dark:bg-[#262A33] border-[#D8D0C2] dark:border-[#313642]'
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-[#0C0D10] shadow transition-transform mt-[1px] ${
                settings.directCheckInEnabled && settings.qrCheckInEnabled
                  ? 'translate-x-5'
                  : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>

        <div className="p-6 grid md:grid-cols-2 gap-6 text-xs">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4 rounded-xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-3.5">
              <div>
                <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                  Standalone QR Passes (Athletes Page)
                </div>
                <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5 leading-relaxed">
                  Off by default since ID Studio embeds athlete Check-In QR codes directly onto ID cards. Turn on to show 6-up QR Passes (PDF) and row QR pass buttons in Athletes.
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.qrPassesEnabled}
                onClick={() => updateSetting('qrPassesEnabled', !settings.qrPassesEnabled)}
                className={`px-3 py-1.5 rounded-lg font-bold border transition-colors whitespace-nowrap shrink-0 ${
                  settings.qrPassesEnabled
                    ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197]'
                    : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298]'
                }`}
              >
                {settings.qrPassesEnabled ? 'On' : 'Off'}
              </button>
            </div>

            <label className="flex items-start justify-between gap-4 cursor-pointer">
              <div>
                <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                  Announce Athlete Name on Check-In
                </div>
                <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">
                  Plays confirmation tone and Indian voice announcement when scanned at the desk.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.announceOnCheckIn}
                onChange={(e) => updateSetting('announceOnCheckIn', e.target.checked)}
                className="mt-0.5 rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#32835C]"
              />
            </label>

            <div>
              <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB] mb-2">Default QR Pass Format</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => updateSetting('defaultQrMode', 'smart-link')}
                  className={`px-3 py-2 rounded-[10px] border text-left font-semibold transition-colors ${
                    settings.defaultQrMode === 'smart-link'
                      ? 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border-[#2861CE] text-[#2861CE] dark:text-[#6CA2FF]'
                      : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                  }`}
                >
                  Live + Offline URL
                </button>
                <button
                  type="button"
                  onClick={() => updateSetting('defaultQrMode', 'offline-text')}
                  className={`px-3 py-2 rounded-[10px] border text-left font-semibold transition-colors ${
                    settings.defaultQrMode === 'offline-text'
                      ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] text-[#8A692B] dark:text-[#DFBE76]'
                      : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                  }`}
                >
                  0-Internet Text QR
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label className="block font-semibold text-[#27251F] dark:text-[#F5F2EB]">
              QR Web Host URL (Used for Smart URL Passes)
            </label>
            <input
              type="text"
              value={qrBaseUrl}
              onChange={(e) => handleQrBaseUrlChange(e.target.value)}
              placeholder={DEFAULT_SHARED_QR_BASE_URL}
              className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] font-mono-tabular focus:outline-none focus:border-[#4776AD]"
            />
            <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
              {typeof window !== 'undefined' &&
                (window.location.protocol === 'http:' ||
                  window.location.protocol === 'https:') && (
                  <button
                    type="button"
                    onClick={() =>
                      handleQrBaseUrlChange(
                        window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, ''),
                      )
                    }
                    className="text-[#2861CE] dark:text-[#6CA2FF] hover:underline font-semibold"
                  >
                    Use Current URL
                  </button>
                )}
              <button
                type="button"
                onClick={() => handleQrBaseUrlChange(DEFAULT_SHARED_QR_BASE_URL)}
                className="text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] font-semibold"
              >
                Use Shared Cloud URL
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 2: TATAMI MATS & COMPETITION DEFAULTS */}
      <section className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] divide-y divide-[#EEE9E0] dark:divide-[#1B1A17] shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
        <div className="px-6 py-4 flex items-center gap-3">
          <MapPin className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E] shrink-0" />
          <div>
            <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">Active Tatamis &amp; Competition Defaults</h2>
            <p className="text-xs text-[#716D65] dark:text-[#A8A298]">
              Set how many competition mats are running plus default judging and voice announcement settings.
            </p>
          </div>
        </div>

        <div className="p-6 space-y-6 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">Active Numbered Tatamis</div>
                <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">
                  Syncs across Tatami Manager, Brackets, and Lobby TV ({MIN_TATAMI_COUNT}–{MAX_TATAMI_COUNT})
                </div>
              </div>

              <div className="flex items-center gap-1.5 bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px] p-1">
                <button
                  type="button"
                  disabled={tatamiConfig.activeCount <= MIN_TATAMI_COUNT}
                  onClick={() => handleSetActiveTatamiCount(tatamiConfig.activeCount - 1)}
                  className="w-7 h-7 rounded-lg flex items-center justify-center bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] disabled:opacity-40 text-[#27251F] dark:text-[#F5F2EB]"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="w-9 text-center text-sm font-extrabold font-mono-tabular text-[#8A692B] dark:text-[#DFBE76]">
                  {tatamiConfig.activeCount}
                </span>
                <button
                  type="button"
                  disabled={tatamiConfig.activeCount >= MAX_TATAMI_COUNT}
                  onClick={() => handleSetActiveTatamiCount(tatamiConfig.activeCount + 1)}
                  className="w-7 h-7 rounded-lg flex items-center justify-center bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] disabled:opacity-40 text-[#27251F] dark:text-[#F5F2EB]"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <form onSubmit={handleAddCustomMat} className="flex items-center gap-2">
              <input
                type="text"
                value={newMatName}
                onChange={(e) => setNewMatName(e.target.value)}
                placeholder="Add custom mat (e.g. Center Ring)"
                className="px-3 py-1.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-[10px] bg-[#F1EDE4] dark:bg-[#0A0A0A] hover:bg-[#E8E2D8] dark:hover:bg-[#26231F] border border-[#D8D0C2] dark:border-[#302D28] font-semibold text-[#27251F] dark:text-[#F5F2EB] whitespace-nowrap transition-colors"
              >
                Add Mat
              </button>
            </form>
          </div>

          {tatamiConfig.customMats.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[#716D65] dark:text-[#A8A298]">
              <span>Custom Mats:</span>
              {tatamiConfig.customMats.map((m) => (
                <span
                  key={m}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] text-[#27251F] dark:text-[#F5F2EB] font-semibold"
                >
                  {m}
                  <button
                    type="button"
                    onClick={() => handleRemoveCustomMat(m)}
                    className="text-[#A09A90] dark:text-[#787268] hover:text-[#C83E35]"
                    title={`Remove ${m}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-4 border-t border-[#EEE9E0] dark:border-[#262A33]">
            <div>
              <label
                htmlFor="settings-kata-scoring-type"
                className="block font-semibold text-[#27251F] dark:text-[#F3F4F6] mb-1.5"
              >
                Kata Scoring Type
              </label>
              <select
                id="settings-kata-scoring-type"
                value={settings.defaultKataMode}
                onChange={(e) => {
                  const nextMode = e.target.value as KataJudgingMode;
                  const hasScoredKata = state.brackets.some(
                    (b) =>
                      b.discipline === 'kata' &&
                      (Object.keys(b.kataPoolScores ?? {}).length > 0 ||
                        b.rounds.some((r) =>
                          r.some((bout) => !bout.isBye && bout.status === 'completed'),
                        )),
                  );
                  if (hasScoredKata) {
                    const ok = window.confirm(
                      'Some Kata divisions already have scored competitors. Change the default Kata Scoring Type for new and unset divisions?',
                    );
                    if (!ok) return;
                  }
                  updateSetting('defaultKataMode', nextMode);
                  onNotify(`Kata Scoring Type set to ${nextMode === 'pool' ? 'Category Pool (Top 4)' : nextMode === 'points' ? '1v1 Points' : '1v1 Flags'}.`, 'success');
                }}
                className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F3F4F6] focus:outline-none focus:border-[#D4AF37]"
              >
                <option value="pool">Category Pool (Top 4)</option>
                <option value="points">1v1 Points</option>
                <option value="flags">1v1 Flags</option>
              </select>
              <p className="text-[11px] text-[#716D65] dark:text-[#9CA3AF] mt-1">
                Default for all new and unset Kata divisions.
              </p>
            </div>

            <div>
              <label className="block font-semibold text-[#27251F] dark:text-[#F3F4F6] mb-1.5">
                Default Kumite Bout Duration
              </label>
              <select
                value={settings.defaultKumiteDurationSec}
                onChange={(e) =>
                  updateSetting('defaultKumiteDurationSec', Number(e.target.value))
                }
                className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F3F4F6] font-mono-tabular focus:outline-none focus:border-[#D4AF37]"
              >
                <option value={60}>1:00 (60 sec)</option>
                <option value={90}>1:30 (90 sec)</option>
                <option value={120}>2:00 (120 sec)</option>
                <option value={180}>3:00 (180 sec)</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-[#27251F] dark:text-[#F3F4F6] mb-1.5">
                Default Kumite Point Gap (Senshu / Mercy)
              </label>
              <select
                value={settings.defaultKumitePointGap}
                onChange={(e) =>
                  updateSetting('defaultKumitePointGap', Number(e.target.value))
                }
                className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F3F4F6] font-mono-tabular focus:outline-none focus:border-[#D4AF37]"
              >
                <option value={6}>6 Points</option>
                <option value={8}>8 Points (WKF Standard)</option>
                <option value={10}>10 Points</option>
              </select>
            </div>
          </div>

          {/* Per-Category Kata Scoring Type Overrides */}
          {state.brackets.some((b) => b.discipline === 'kata') && (
            <div className="pt-4 border-t border-[#EEE9E0] dark:border-[#262A33] space-y-2.5">
              <div className="text-xs font-semibold text-[#27251F] dark:text-[#F3F4F6]">
                Per-Category Kata Scoring Type Overrides
              </div>
              <div className="grid sm:grid-cols-2 gap-2.5">
                {state.brackets
                  .filter((b) => b.discipline === 'kata')
                  .map((br) => {
                    const currentMode = br.kataMode ?? settings.defaultKataMode ?? 'pool';
                    const hasScores =
                      Object.keys(br.kataPoolScores ?? {}).length > 0 ||
                      br.rounds.some((r) =>
                        r.some((bout) => !bout.isBye && bout.status === 'completed'),
                      );
                    return (
                      <div
                        key={br.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#E8E2D8] dark:border-[#262A33]"
                      >
                        <span className="text-xs text-[#27251F] dark:text-[#F3F4F6] truncate">
                          {br.divisionName}
                        </span>
                        <select
                          aria-label={`Kata Scoring Type for ${br.divisionName}`}
                          value={currentMode}
                          onChange={(e) => {
                            const nextMode = e.target.value as KataJudgingMode;
                            if (nextMode === currentMode) return;
                            if (hasScores) {
                              const ok = window.confirm(
                                `"${br.divisionName}" already has scored competitors. Switch its Kata Scoring Type anyway? Existing scores are kept.`,
                              );
                              if (!ok) return;
                            }
                            const nextOverrides = {
                              ...settings.categoryKataModeOverrides,
                              [br.divisionName]: nextMode,
                            };
                            updateSetting('categoryKataModeOverrides', nextOverrides);
                            if (onSetBracketKataMode) {
                              void onSetBracketKataMode(br.id, nextMode);
                            }
                          }}
                          className="px-2 py-1 text-[11px] font-semibold bg-[#F7F4ED] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] rounded-[8px] text-[#27251F] dark:text-[#F3F4F6]"
                        >
                          <option value="pool">Category Pool (Top 4)</option>
                          <option value="points">1v1 Points</option>
                          <option value="flags">1v1 Flags</option>
                        </select>
                      </div>
                    );
                  })}
              </div>
            </div>
          )}

          {/* WKF Repechage Toggle */}
          <div className="pt-4 border-t border-[#EEE9E0] dark:border-[#262A33] space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <label
                  htmlFor="settings-repechage-toggle"
                  className="block text-sm font-semibold text-[#27251F] dark:text-[#F3F4F6]"
                >
                  Enable Repechage (WKF format)
                </label>
                <p className="text-xs text-[#716D65] dark:text-[#9CA3AF]">
                  {settings.repechageEnabled
                    ? 'ON: Losers to the two finalists enter two repechage pools for two bronze medals.'
                    : 'OFF: Straight knockout without repechage; losing semifinalists share bronze.'}
                </p>
              </div>
              <button
                id="settings-repechage-toggle"
                type="button"
                role="switch"
                aria-checked={settings.repechageEnabled}
                onClick={() => {
                  const nextVal = !settings.repechageEnabled;
                  const hasScoredBouts = state.brackets.some((b) =>
                    b.rounds.some((r) =>
                      r.some((bout) => !bout.isBye && bout.status === 'completed'),
                    ),
                  );
                  if (hasScoredBouts) {
                    const ok = window.confirm(
                      'Matches have already been scored in this tournament. Changing Repechage format will apply when brackets are regenerated. Continue?',
                    );
                    if (!ok) return;
                  }
                  updateSetting('repechageEnabled', nextVal);
                  onNotify(
                    `WKF Repechage ${nextVal ? 'enabled' : 'disabled'}. Regenerate brackets to rebuild draw slots.`,
                    'info',
                  );
                }}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors ${
                  settings.repechageEnabled
                    ? 'bg-[#D4AF37] border-[#D4AF37]'
                    : 'bg-[#D8D0C2] dark:bg-[#262A33] border-[#D8D0C2] dark:border-[#313642]'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white dark:bg-[#0C0D10] shadow transition-transform mt-[1px] ${
                    settings.repechageEnabled ? 'translate-x-5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            {state.brackets.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#716D65] dark:text-[#9CA3AF]">
                    Per-Category Repechage Override
                  </span>
                  {onRegenerateBrackets && (
                    <button
                      type="button"
                      onClick={() => {
                        const hasScored = state.brackets.some((b) =>
                          b.rounds.some((r) =>
                            r.some((bout) => !bout.isBye && bout.status === 'completed'),
                          ),
                        );
                        if (hasScored) {
                          const ok = window.confirm(
                            'Regenerating brackets will reset scored matches. Are you sure you want to continue?',
                          );
                          if (!ok) return;
                        }
                        void onRegenerateBrackets();
                      }}
                      className="px-2.5 py-1 text-[11px] font-semibold rounded-[8px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB] hover:border-[#D4AF37]"
                    >
                      Rebuild Brackets with Format
                    </button>
                  )}
                </div>
                <div className="grid sm:grid-cols-2 gap-2">
                  {state.brackets
                    .filter((b) => b.discipline === 'kumite' || (b.kataMode ?? 'pool') !== 'pool')
                    .map((br) => {
                      const overrideVal =
                        settings.categoryRepechageOverrides[br.divisionName];
                      const effective =
                        typeof overrideVal === 'boolean'
                          ? overrideVal
                          : settings.repechageEnabled;
                      return (
                        <div
                          key={br.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#E8E2D8] dark:border-[#262A33]"
                        >
                          <span className="text-xs text-[#27251F] dark:text-[#F3F4F6] truncate">
                            {br.divisionName}
                          </span>
                          <select
                            aria-label={`Repechage override for ${br.divisionName}`}
                            value={
                              typeof overrideVal === 'boolean'
                                ? overrideVal
                                  ? 'on'
                                  : 'off'
                                : 'default'
                            }
                            onChange={(e) => {
                              const hasScored = br.rounds.some((r) =>
                                r.some((bout) => !bout.isBye && bout.status === 'completed'),
                              );
                              if (hasScored) {
                                const ok = window.confirm(
                                  `"${br.divisionName}" already has completed bouts. Change its repechage setting anyway?`,
                                );
                                if (!ok) return;
                              }
                              const nextMap = { ...settings.categoryRepechageOverrides };
                              if (e.target.value === 'default') {
                                delete nextMap[br.divisionName];
                              } else {
                                nextMap[br.divisionName] = e.target.value === 'on';
                              }
                              updateSetting('categoryRepechageOverrides', nextMap);
                            }}
                            className="px-2 py-1 text-[11px] font-semibold bg-[#F7F4ED] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] rounded-[8px] text-[#27251F] dark:text-[#F3F4F6]"
                          >
                            <option value="default">
                              Default ({effective ? 'ON' : 'OFF'})
                            </option>
                            <option value="on">Repechage ON</option>
                            <option value="off">Straight KO (OFF)</option>
                          </select>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-[#EEE9E0] dark:border-[#1B1A17] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-[#F7F4ED] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] p-4">
              <div className="flex items-start gap-3">
                <Volume2 className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E] mt-0.5 shrink-0" />
                <div>
                  <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                    Voice Commands &amp; Spoken Announcements
                  </div>
                  <div className="text-[#716D65] dark:text-[#A8A298] mt-0.5">
                    When off, hides the Scoreboard mic control, disables microphone recognition, and mutes spoken TTS. The Web Audio Yame buzzer stays active.
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.voiceCommandsEnabled}
                aria-label="Voice Commands & Spoken Announcements"
                onClick={() =>
                  updateSetting('voiceCommandsEnabled', !settings.voiceCommandsEnabled)
                }
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                  settings.voiceCommandsEnabled
                    ? 'bg-[#32835C] border-[#32835C]'
                    : 'bg-[#D8D0C2] dark:bg-[#2A2D35] border-[#C6BDAD] dark:border-[#3A3E48]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                    settings.voiceCommandsEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div
              className={`flex flex-wrap items-center justify-between gap-4 transition-opacity ${
                settings.voiceCommandsEnabled ? 'opacity-100' : 'opacity-50 pointer-events-none'
              }`}
            >
              <div className="flex items-center gap-3">
                <Volume2 className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E] shrink-0" />
                <div>
                  <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                    Indian English Voice Announcements
                  </div>
                  <div className="text-[#716D65] dark:text-[#A8A298]">
                    Active Voice: {voiceInfo.voiceLabel}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5 text-[#27251F] dark:text-[#F5F2EB]">
                  <span>Mic Accent</span>
                  <select
                    disabled={!settings.voiceCommandsEnabled}
                    value={settings.voiceControlLocale}
                    onChange={(e) =>
                      updateSetting(
                        'voiceControlLocale',
                        e.target.value as VoiceControlLocale,
                      )
                    }
                    className="px-2 py-1 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-lg text-[#27251F] dark:text-[#F5F2EB] text-xs disabled:opacity-50"
                  >
                    <option value="ja-JP">Japanese WKF (Free)</option>
                    <option value="en-IN">English IN (Free)</option>
                    <option value="en-US">English US (Free)</option>
                  </select>
                </label>

                <label className="flex items-center gap-2 text-[#27251F] dark:text-[#F5F2EB]">
                  <span>Cadence</span>
                  <input
                    disabled={!settings.voiceCommandsEnabled}
                    type="range"
                    min={0.8}
                    max={1.1}
                    step={0.02}
                    value={settings.voiceRate}
                    onChange={(e) => updateSetting('voiceRate', Number(e.target.value))}
                    className="w-24 accent-[#B9954D] disabled:opacity-50"
                  />
                  <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] w-9">
                    {settings.voiceRate.toFixed(2)}x
                  </span>
                </label>

                <button
                  type="button"
                  disabled={!settings.voiceCommandsEnabled}
                  onClick={() =>
                    speakIndianCallout(
                      'Attention Tatami 1. Aarav Sharma from Dragon Shotokan Dojo, please report to the mat.',
                      { playChime: true, force: true, rate: settings.voiceRate },
                    )
                  }
                  className="px-3 py-1.5 rounded-[10px] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#B9954D]/40 font-semibold text-[#8A692B] dark:text-[#DFBE76] transition-colors disabled:opacity-50"
                >
                  Test Voice
                </button>

                <button
                  type="button"
                  disabled={!settings.voiceCommandsEnabled}
                  onClick={() =>
                    updateSetting('voiceCalloutsEnabled', !settings.voiceCalloutsEnabled)
                  }
                  className={`px-3 py-1.5 rounded-[10px] font-bold border transition-colors disabled:opacity-50 ${
                    settings.voiceCalloutsEnabled
                      ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197]'
                      : 'bg-[#F1EDE4] dark:bg-[#0A0A0A] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298]'
                  }`}
                >
                  {settings.voiceCalloutsEnabled ? 'On' : 'Muted'}
                </button>
              </div>
            </div>

            <div
              className={`pt-3 border-t border-[#E8E2D8] dark:border-[#22201D] space-y-2 transition-opacity ${
                settings.voiceCommandsEnabled ? 'opacity-100' : 'opacity-50 pointer-events-none'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                  External Microphone &amp; Recognition Engine
                </div>
                <button
                  type="button"
                  disabled={!settings.voiceCommandsEnabled}
                  onClick={() => setMicTestOn((v) => !v)}
                  className={`px-3 py-1 rounded-[8px] text-xs font-semibold border transition-colors ${
                    micTestOn
                      ? 'bg-[#32835C] text-white border-[#32835C]'
                      : 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] border-[#D8D0C2] dark:border-[#302D28]'
                  }`}
                >
                  {micTestOn ? 'Stop Mic Test' : 'Test Mic Level'}
                </button>
              </div>
              <VoiceMicSetupPanel
                compact
                selectedMicId={settings.selectedMicId}
                locale={settings.voiceControlLocale}
                engineMode={settings.voiceEngineMode}
                micLevel={micTestLevel}
                micActiveLabel={micTestLabel}
                micFellBack={micTestFellBack}
                isListening={micTestOn}
                onSelectMic={(deviceId) => updateSetting('selectedMicId', deviceId)}
                onSelectLocale={(loc) => updateSetting('voiceControlLocale', loc)}
                onSelectEngineMode={(mode: VoiceEngineMode) =>
                  updateSetting('voiceEngineMode', mode)
                }
              />
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 2B: OPTIONAL BROADCAST WALKOUTS & VIDEO REPLAY */}
      <section className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] divide-y divide-[#EEE9E0] dark:divide-[#1B1A17] shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
        <div className="px-6 py-4 flex items-center gap-3">
          <Clapperboard className="w-4 h-4 text-[#2861CE] dark:text-[#6CA2FF] shrink-0" />
          <div>
            <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
              Broadcast Walkouts &amp; Video Replay (Optional)
            </h2>
            <p className="text-xs text-[#716D65] dark:text-[#A8A298]">
              Keep these off for a clean, minimal Kumite console, or turn them on when running Arena TV walkouts and mat-side replay review.
            </p>
          </div>
        </div>

        <div className="p-6 grid md:grid-cols-2 gap-5 text-xs">
          <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Clapperboard className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E] mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                  Arena Fight Card Walkouts
                </div>
                <p className="text-[#716D65] dark:text-[#A8A298] mt-1 leading-relaxed">
                  Shows the Walkout (W) button on the Kumite scoreboard and triggers a 4.5s VS intro screen with fanfare audio on Arena TV.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.arenaWalkoutEnabled}
              onClick={() => updateSetting('arenaWalkoutEnabled', !settings.arenaWalkoutEnabled)}
              className={`px-3 py-1.5 rounded-lg font-bold border transition-colors whitespace-nowrap shrink-0 ${
                settings.arenaWalkoutEnabled
                  ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197]'
                  : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298]'
              }`}
            >
              {settings.arenaWalkoutEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Video className="w-4 h-4 text-[#296D4C] dark:text-[#5AD197] mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                  WKF Video Review (VR) &amp; Mat Cam Replay
                </div>
                <p className="text-[#716D65] dark:text-[#A8A298] mt-1 leading-relaxed">
                  Adds AKA/AO VR challenge cards, rolling 15-second mat camera buffer, and slow-motion replay (V) to the Kumite console &amp; TV.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.videoReplayEnabled}
              onClick={() => updateSetting('videoReplayEnabled', !settings.videoReplayEnabled)}
              className={`px-3 py-1.5 rounded-lg font-bold border transition-colors whitespace-nowrap shrink-0 ${
                settings.videoReplayEnabled
                  ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197]'
                  : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298]'
              }`}
            >
              {settings.videoReplayEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Gauge className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37] mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                  Metrics Sidebar &amp; Judge Consistency Analytics
                </div>
                <p className="text-[#716D65] dark:text-[#A8A298] mt-1 leading-relaxed">
                  Off by default. Turn On to show the <strong className="text-[#27251F] dark:text-[#F5F2EB]">Metrics</strong> heading in the sidebar with Judge Analytics, Latency &amp; Sync, and Bias &amp; Spread tabs.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.judgeAnalyticsEnabled}
              onClick={() => updateSetting('judgeAnalyticsEnabled', !settings.judgeAnalyticsEnabled)}
              className={`px-3 py-1.5 rounded-lg font-bold border transition-colors whitespace-nowrap shrink-0 ${
                settings.judgeAnalyticsEnabled
                  ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197]'
                  : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298]'
              }`}
            >
              {settings.judgeAnalyticsEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Users className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37] mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                  Team Events (Team Kata &amp; Team Kumite)
                </div>
                <p className="text-[#716D65] dark:text-[#A8A298] mt-1 leading-relaxed">
                  Enabled by default. Shows the dedicated Team Events section in Divisions, Team Squad builder with DB athlete picker in Athletes, and Teams filter in Brackets.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.teamEventsEnabled}
              onClick={() => updateSetting('teamEventsEnabled', !settings.teamEventsEnabled)}
              className={`px-3 py-1.5 rounded-lg font-bold border transition-colors whitespace-nowrap shrink-0 ${
                settings.teamEventsEnabled
                  ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197]'
                  : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298]'
              }`}
            >
              {settings.teamEventsEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <Video className="w-4 h-4 text-[#4776AD] dark:text-[#75ACE8] mt-0.5 shrink-0" />
                <div>
                  <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                    AI Live Cam Commentary (EXPERIMENTAL - STILL IN WORK)
                  </div>
                  <p className="text-[#716D65] dark:text-[#A8A298] mt-1 leading-relaxed">
                    Disabled by default. Generates AI live play-by-play commentary from camera feeds and overlays tournament fighter intro walkouts on live video.
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={settings.aiCamCommentaryEnabled}
                onClick={() => updateSetting('aiCamCommentaryEnabled', !settings.aiCamCommentaryEnabled)}
                className={`px-3 py-1.5 rounded-lg font-bold border transition-colors whitespace-nowrap shrink-0 ${
                  settings.aiCamCommentaryEnabled
                    ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197]'
                    : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298]'
                }`}
              >
                {settings.aiCamCommentaryEnabled ? 'On' : 'Off'}
              </button>
            </div>

            <div className="pt-2 border-t border-[#E8E2D8] dark:border-[#22201D] space-y-1.5">
              <label className="block text-xs font-medium text-[#27251F] dark:text-[#F5F2EB]">
                Select Camera Feed Input Device for Walkouts &amp; Replays
              </label>
              <select
                value={settings.selectedCameraId}
                onChange={(e) => updateSetting('selectedCameraId', e.target.value)}
                className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] text-xs font-semibold focus:outline-none focus:border-[#4776AD]"
              >
                <option value="">Default System Camera Feed</option>
                {videoDevices.map((dev) => (
                  <option key={dev.deviceId} value={dev.deviceId}>
                    {dev.label || `Camera (${dev.deviceId.slice(0, 6)}...)`}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 2C: SEEDING & 5-TABLET CORNER JUDGE KEYPADS (OPTIONAL) */}
      <section className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] divide-y divide-[#EEE9E0] dark:divide-[#1B1A17] shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
        <div className="px-6 py-4 flex items-center gap-3">
          <Tablet className="w-4 h-4 text-[#4776AD] dark:text-[#75ACE8] shrink-0" />
          <div>
            <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
              Bracket Seeding &amp; Corner Judge Keypads (Optional)
            </h2>
            <p className="text-xs text-[#716D65] dark:text-[#A8A298]">
              All three competition modules are turned off by default. Enable only what your tournament uses.
            </p>
          </div>
        </div>

        <div className="p-6 grid md:grid-cols-3 gap-5 text-xs">
          <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <GitBranch className="w-4 h-4 text-[#4776AD] dark:text-[#75ACE8] mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                  Same-Dojo First-Round Separation
                </div>
                <p className="text-[#716D65] dark:text-[#A8A298] mt-1 leading-relaxed">
                  Automatically separates teammates from the same dojo/club in Round 1 when generating brackets.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.sameDojoSeparationEnabled}
              onClick={() =>
                updateSetting('sameDojoSeparationEnabled', !settings.sameDojoSeparationEnabled)
              }
              className={`px-3 py-1.5 rounded-lg font-bold border transition-colors whitespace-nowrap shrink-0 ${
                settings.sameDojoSeparationEnabled
                  ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197]'
                  : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298]'
              }`}
            >
              {settings.sameDojoSeparationEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Smartphone className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E] mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                  Athlete QR (Spectator / Athlete Companion Pass)
                </div>
                <p className="text-[#716D65] dark:text-[#A8A298] mt-1 leading-relaxed">
                  Show or hide Athlete QR button in navigation and tatami management bars.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.athleteQrEnabled}
              onClick={() => updateSetting('athleteQrEnabled', !settings.athleteQrEnabled)}
              className={`px-3 py-1.5 rounded-lg font-bold border transition-colors whitespace-nowrap shrink-0 ${
                settings.athleteQrEnabled
                  ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197]'
                  : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298]'
              }`}
            >
              {settings.athleteQrEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <QrCode className="w-4 h-4 text-[#296D4C] dark:text-[#5AD197] mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                  Coach QR (Matside Coach Video &amp; Medical Sign)
                </div>
                <p className="text-[#716D65] dark:text-[#A8A298] mt-1 leading-relaxed">
                  Show or hide Coach QR button in navigation and match control bars.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.coachQrEnabled}
              onClick={() => updateSetting('coachQrEnabled', !settings.coachQrEnabled)}
              className={`px-3 py-1.5 rounded-lg font-bold border transition-colors whitespace-nowrap shrink-0 ${
                settings.coachQrEnabled
                  ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197]'
                  : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298]'
              }`}
            >
              {settings.coachQrEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Tablet className="w-4 h-4 text-[#2861CE] dark:text-[#6CA2FF] mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                  5-Tablet Corner Judge Keypads (Judge QR)
                </div>
                <p className="text-[#716D65] dark:text-[#A8A298] mt-1 leading-relaxed">
                  Connect up to 4 corner judge tablets + 1 Shushin via QR for live Kumite taps, Hantei flags, and Kata scores.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.judgeKeypadsEnabled}
              onClick={() => updateSetting('judgeKeypadsEnabled', !settings.judgeKeypadsEnabled)}
              className={`px-3 py-1.5 rounded-lg font-bold border transition-colors whitespace-nowrap shrink-0 ${
                settings.judgeKeypadsEnabled
                  ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197]'
                  : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298]'
              }`}
            >
              {settings.judgeKeypadsEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Zap className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E] mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                  Instant &ldquo;2-Second Sync Rule&rdquo;
                </div>
                <p className="text-[#716D65] dark:text-[#A8A298] mt-1 leading-relaxed">
                  Auto-awards Kumite points (+1/+2/+3) whenever 2+ judge tablets tap the same corner &amp; score within 2.0s.
                </p>
              </div>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={settings.twoSecondSyncRuleEnabled}
              onClick={() =>
                updateSetting('twoSecondSyncRuleEnabled', !settings.twoSecondSyncRuleEnabled)
              }
              className={`px-3 py-1.5 rounded-lg font-bold border transition-colors whitespace-nowrap shrink-0 ${
                settings.twoSecondSyncRuleEnabled
                  ? 'bg-[#EBF5F0] dark:bg-[#0E2118] border-[#32835C]/40 text-[#296D4C] dark:text-[#5AD197]'
                  : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298]'
              }`}
            >
              {settings.twoSecondSyncRuleEnabled ? 'On' : 'Off'}
            </button>
          </div>
        </div>
      </section>

      {/* SECTION 3: CERTIFICATES & DUAL-PASSWORD LOCK */}
      <div className="grid md:grid-cols-2 gap-6">
        <section className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 flex flex-col justify-between gap-4 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <div className="flex items-start gap-3">
            <Award className="w-5 h-5 text-[#B9954D] dark:text-[#D9B76E] mt-0.5 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">Certificate Template &amp; Signatures</h2>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-1">
                Mode:{' '}
                <span className="text-[#27251F] dark:text-[#F5F2EB] font-semibold">
                  {certSettings.mode === 'template'
                    ? `Custom Template (${certSettings.templateFileName || 'No image attached'})`
                    : 'Built-In Pro Championship Design'}
                </span>{' '}
                · {certSettings.signatories.length} signature blank(s) configured.
              </p>
            </div>
          </div>
          <div>
            <button
              type="button"
              onClick={() => onNavigate('certificate-studio')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
            >
              <Sliders className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" />
              Open Certificate Studio
            </button>
          </div>
        </section>

        <section className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 flex flex-col justify-between gap-4 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <div className="flex items-start gap-3">
            <ShieldCheck
              className={`w-5 h-5 mt-0.5 shrink-0 ${
                securityStatus.tatamiManagerConfigured && securityStatus.officialConfigured
                  ? 'text-[#32835C] dark:text-[#4BC489]'
                  : 'text-[#C28A35] dark:text-[#E5AC4E]'
              }`}
            />
            <div>
              <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Dual-Password Bout &amp; Podium Lock
              </h2>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-1">
                {securityStatus.tatamiManagerConfigured && securityStatus.officialConfigured
                  ? 'Both Tatami Manager and Official passwords are active.'
                  : 'Configure both passwords before making manual bout or podium edits.'}
              </p>
            </div>
          </div>
          <div>
            <button
              type="button"
              onClick={onOpenSecuritySettings}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
            >
              <KeyRound className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" />
              {securityStatus.tatamiManagerConfigured && securityStatus.officialConfigured
                ? 'Update Dual Passwords'
                : 'Configure Dual Passwords'}
            </button>
          </div>
        </section>
      </div>

      {/* SECTION 4: BACKUP, OFFLINE APP & GOOGLE DRIVE */}
      <section className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 space-y-5 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-[#32835C] dark:text-[#4BC489] mt-0.5 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Storage, Offline Packaging &amp; Backups
              </h2>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
                {pendingSync
                  ? 'Changes saved locally on device · waiting to sync'
                  : 'All data saved locally and synced'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleExportBackup}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Export Backup (.json)
            </button>

            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
            >
              <Upload className="w-3.5 h-3.5" />
              Restore Backup (.json)
            </button>
            <input
              ref={backupInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={handleImportBackup}
            />

            <button
              type="button"
              disabled={downloadingHtml}
              onClick={async () => {
                setDownloadingHtml(true);
                try {
                  await downloadStandaloneAppHtml(state);
                  onNotify('Standalone app downloaded as .html file.', 'success');
                } catch (err) {
                  onNotify(
                    err instanceof Error ? err.message : 'Could not download standalone HTML app.',
                    'error',
                  );
                } finally {
                  setDownloadingHtml(false);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#2861CE] hover:bg-[#2050AE] disabled:opacity-50 rounded-[10px] transition-colors"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              {downloadingHtml ? 'Packaging HTML...' : 'Download App (.html)'}
            </button>
            <PWAInstallButton />
          </div>
        </div>
      </section>

      <FirebaseCloudPanel
        state={state}
        onRestoreBackup={onRestoreBackup}
        onNotify={onNotify}
      />

      <GoogleDriveBackupPanel
        state={state}
        onRestoreBackup={onRestoreBackup}
        onNotify={onNotify}
      />

      {/* SECTION 5: DANGER ZONE - FACTORY RESET */}
      <section className="rounded-2xl bg-[#FCEEEC] dark:bg-[#241010] border border-[#C83E35]/30 p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-[#FFFFFF] dark:bg-[#161616] border border-[#C83E35]/30 flex items-center justify-center shrink-0 mt-0.5">
            <Trash2 className="w-4 h-4 text-[#C83E35] dark:text-[#F26B61]" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-[#8D251E] dark:text-[#F88E86]">
              Factory Reset &amp; Wipe Everything
            </h2>
            <p className="text-xs text-[#8D251E]/80 dark:text-[#F88E86]/85 mt-0.5">
              Permanently wipe all athletes, divisions, brackets, scores, and custom settings. Requires dual-authorization passwords and double confirmation.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenFactoryReset}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#C83E35] hover:bg-[#B2332B] border border-[#C83E35] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Factory Reset App...
        </button>
      </section>
    </div>
  );
}
