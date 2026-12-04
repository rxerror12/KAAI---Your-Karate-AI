import { useEffect, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Clapperboard,
  Download,
  FileCode2,
  GitBranch,
  Globe,
  KeyRound,
  MapPin,
  Minus,
  Plus,
  QrCode,
  RotateCcw,
  Server,
  ShieldCheck,
  Sliders,
  Smartphone,
  Tablet,
  Trash2,
  Upload,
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
} from '../utils/appSettings';
import type { VoiceControlLocale } from '../utils/voiceCommands';
import {
  DEFAULT_SHARED_QR_BASE_URL,
  fetchLanNetworkInfo,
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
import { GoogleDriveBackupPanel } from './GoogleDriveBackupPanel';
import { PWAInstallButton } from './PWAInstallButton';
import { updateServerJudgeSettings } from '../utils/judgeSync';

import { getJoinedRemoteServerUrl } from '../utils/serverEndpoint';

interface SettingsViewProps {
  state: TournamentState;
  pendingSync: boolean;
  securityStatus: SecurityStatus;
  onNavigate: (view: ViewId) => void;
  onOpenServerHub: () => void;
  onOpenSecuritySettings: () => void;
  onOpenFactoryReset: () => void;
  onRestoreBackup: (backup: TournamentState) => Promise<void>;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function SettingsView({
  state,
  pendingSync,
  securityStatus,
  onNavigate,
  onOpenServerHub,
  onOpenSecuritySettings,
  onOpenFactoryReset,
  onRestoreBackup,
  onNotify,
}: SettingsViewProps) {
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());
  const [qrBaseUrl, setQrBaseUrl] = useState<string>(() => getStoredQrBaseUrl());
  const [tatamiConfig, setTatamiConfig] = useState<TatamiConfig>(() => loadTatamiConfig());
  const [newMatName, setNewMatName] = useState('');
  const [downloadingHtml, setDownloadingHtml] = useState(false);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [lanRecommendedUrl, setLanRecommendedUrl] = useState<string | null>(null);
  const [publicRecommendedUrl, setPublicRecommendedUrl] = useState<string | null>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices.enumerateDevices().then((devices) => {
        setVideoDevices(devices.filter((d) => d.kind === 'videoinput'));
      }).catch(() => {});
    }
    void fetchLanNetworkInfo().then((info) => {
      if (info?.publicUrl) {
        setPublicRecommendedUrl(info.publicUrl);
      }
      if (info?.lanUrls && info.lanUrls.length > 0) {
        setLanRecommendedUrl(info.lanUrls[0]);
      } else if (info?.recommendedUrl) {
        setLanRecommendedUrl(info.recommendedUrl);
      }
    });
  }, []);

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
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white">
            Tournament Settings &amp; Defaults
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Configure QR Check-In, active Tatamis, default scoring rules, voice announcements, security locks, and backups in one place.
          </p>
        </div>

        <button
          type="button"
          onClick={handleResetAllDefaults}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset App Defaults
        </button>
      </div>

      {/* SECTION 0: MULTIPLAYER SERVER HUB (PUBLIC INTERNET & LAN) */}
      <section className="rounded-xl bg-[#0F1624] border border-emerald-800/50 p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0 mt-0.5">
            <Globe className="w-4 h-4 text-emerald-400" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-white">
              Multiplayer Server Hub (Public Internet &amp; LAN)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {getJoinedRemoteServerUrl()
                ? `Connected to remote server: ${getJoinedRemoteServerUrl()}`
                : publicRecommendedUrl
                  ? `Public Internet access active (${publicRecommendedUrl}) · LAN: ${lanRecommendedUrl || 'Local'}`
                  : 'Host this tournament on the public internet (1-click) or local Wi-Fi LAN, or join a remote server.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenServerHub}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Server className="w-3.5 h-3.5" />
          Open Server Hub
        </button>
      </section>

      {/* SECTION 1: QR CHECK-IN & ATHLETE PASSES */}
      <section className="rounded-xl bg-[#0F1624] border border-slate-800 divide-y divide-slate-800">
        <div className="px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <QrCode className="w-4 h-4 text-emerald-400 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-white">QR &amp; Laptop Check-In</h2>
              <p className="text-xs text-slate-400">
                Turn check-in tracking on or off across the roster, QR passes, and check-in desk.
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={settings.qrCheckInEnabled}
            onClick={() => updateSetting('qrCheckInEnabled', !settings.qrCheckInEnabled)}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold border transition-colors whitespace-nowrap shrink-0 ${
              settings.qrCheckInEnabled
                ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-300'
                : 'bg-slate-900 border-slate-700 text-slate-400'
            }`}
          >
            {settings.qrCheckInEnabled ? 'Enabled · On' : 'Disabled · Off'}
          </button>
        </div>

        <div className="p-6 grid md:grid-cols-2 gap-6 text-xs">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-4 rounded-xl bg-slate-950/60 border border-slate-800 p-3.5">
              <div>
                <div className="font-semibold text-slate-200">
                  Standalone QR Passes (Athletes Page)
                </div>
                <div className="text-slate-400 mt-0.5 leading-relaxed">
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
                    ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-300'
                    : 'bg-slate-900 border-slate-700 text-slate-400'
                }`}
              >
                {settings.qrPassesEnabled ? 'On' : 'Off'}
              </button>
            </div>

            <label className="flex items-start justify-between gap-4 cursor-pointer">
              <div>
                <div className="font-semibold text-slate-200">
                  Announce Athlete Name on Check-In
                </div>
                <div className="text-slate-400 mt-0.5">
                  Plays confirmation tone and Indian voice announcement when scanned at the desk.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.announceOnCheckIn}
                onChange={(e) => updateSetting('announceOnCheckIn', e.target.checked)}
                className="mt-0.5 rounded border-slate-700 bg-slate-950 text-emerald-500"
              />
            </label>

            <div>
              <div className="font-semibold text-slate-200 mb-2">Default QR Pass Format</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => updateSetting('defaultQrMode', 'smart-link')}
                  className={`px-3 py-2 rounded-lg border text-left font-semibold transition-colors ${
                    settings.defaultQrMode === 'smart-link'
                      ? 'bg-blue-600/20 border-blue-500 text-white'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Live + Offline URL
                </button>
                <button
                  type="button"
                  onClick={() => updateSetting('defaultQrMode', 'offline-text')}
                  className={`px-3 py-2 rounded-lg border text-left font-semibold transition-colors ${
                    settings.defaultQrMode === 'offline-text'
                      ? 'bg-amber-500/20 border-amber-400 text-amber-200'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  0-Internet Text QR
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <label className="block font-semibold text-slate-200">
              QR Web Host URL (Used for Smart URL Passes)
            </label>
            <input
              type="text"
              value={qrBaseUrl}
              onChange={(e) => handleQrBaseUrlChange(e.target.value)}
              placeholder={DEFAULT_SHARED_QR_BASE_URL}
              className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-blue-500"
            />
            <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px]">
              {publicRecommendedUrl && (
                <button
                  type="button"
                  onClick={() => handleQrBaseUrlChange(publicRecommendedUrl)}
                  className="text-emerald-400 hover:text-emerald-300 font-semibold"
                >
                  Use Public Internet URL ({publicRecommendedUrl})
                </button>
              )}
              {lanRecommendedUrl && (
                <button
                  type="button"
                  onClick={() => handleQrBaseUrlChange(lanRecommendedUrl)}
                  className="text-amber-400 hover:text-amber-300 font-semibold"
                >
                  Use LAN Wi-Fi URL ({lanRecommendedUrl})
                </button>
              )}
              {typeof window !== 'undefined' &&
                (window.location.protocol === 'http:' ||
                  window.location.protocol === 'https:') && (
                  <button
                    type="button"
                    onClick={() => handleQrBaseUrlChange(window.location.origin)}
                    className="text-blue-400 hover:text-blue-300 font-semibold"
                  >
                    Use Current URL
                  </button>
                )}
              <button
                type="button"
                onClick={() => handleQrBaseUrlChange(DEFAULT_SHARED_QR_BASE_URL)}
                className="text-slate-400 hover:text-slate-200 font-semibold"
              >
                Use Shared Cloud URL
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 2: TATAMI MATS & COMPETITION DEFAULTS */}
      <section className="rounded-xl bg-[#0F1624] border border-slate-800 divide-y divide-slate-800">
        <div className="px-6 py-4 flex items-center gap-3">
          <MapPin className="w-4 h-4 text-amber-400 shrink-0" />
          <div>
            <h2 className="text-sm font-bold text-white">Active Tatamis &amp; Competition Defaults</h2>
            <p className="text-xs text-slate-400">
              Set how many competition mats are running plus default judging and voice announcement settings.
            </p>
          </div>
        </div>

        <div className="p-6 space-y-6 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-4">
              <div>
                <div className="font-semibold text-slate-200">Active Numbered Tatamis</div>
                <div className="text-slate-400 mt-0.5">
                  Syncs across Tatami Manager, Brackets, and Lobby TV ({MIN_TATAMI_COUNT}–{MAX_TATAMI_COUNT})
                </div>
              </div>

              <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-700 rounded-lg p-1">
                <button
                  type="button"
                  disabled={tatamiConfig.activeCount <= MIN_TATAMI_COUNT}
                  onClick={() => handleSetActiveTatamiCount(tatamiConfig.activeCount - 1)}
                  className="w-7 h-7 rounded flex items-center justify-center bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-slate-200"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="w-9 text-center text-sm font-extrabold font-mono-tabular text-amber-300">
                  {tatamiConfig.activeCount}
                </span>
                <button
                  type="button"
                  disabled={tatamiConfig.activeCount >= MAX_TATAMI_COUNT}
                  onClick={() => handleSetActiveTatamiCount(tatamiConfig.activeCount + 1)}
                  className="w-7 h-7 rounded flex items-center justify-center bg-slate-900 hover:bg-slate-800 disabled:opacity-40 text-slate-200"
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
                className="px-3 py-1.5 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 font-semibold text-white whitespace-nowrap"
              >
                Add Mat
              </button>
            </form>
          </div>

          {tatamiConfig.customMats.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-slate-400">
              <span>Custom Mats:</span>
              {tatamiConfig.customMats.map((m) => (
                <span
                  key={m}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-950 border border-slate-800 text-slate-200 font-semibold"
                >
                  {m}
                  <button
                    type="button"
                    onClick={() => handleRemoveCustomMat(m)}
                    className="text-slate-500 hover:text-rose-400"
                    title={`Remove ${m}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 pt-4 border-t border-slate-800/80">
            <div>
              <label className="block font-semibold text-slate-200 mb-1.5">
                Default Kata Judging Mode
              </label>
              <select
                value={settings.defaultKataMode}
                onChange={(e) =>
                  updateSetting('defaultKataMode', e.target.value as KataJudgingMode)
                }
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100"
              >
                <option value="pool">Category Pool (Top 4 · Default)</option>
                <option value="points">1v1 Flowchart (5-Judge Points)</option>
                <option value="flags">1v1 Flowchart (Flags)</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-200 mb-1.5">
                Default Kumite Bout Duration
              </label>
              <select
                value={settings.defaultKumiteDurationSec}
                onChange={(e) =>
                  updateSetting('defaultKumiteDurationSec', Number(e.target.value))
                }
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono-tabular"
              >
                <option value={60}>1:00 (60 sec)</option>
                <option value={90}>1:30 (90 sec)</option>
                <option value={120}>2:00 (120 sec)</option>
                <option value={180}>3:00 (180 sec)</option>
              </select>
            </div>

            <div>
              <label className="block font-semibold text-slate-200 mb-1.5">
                Default Kumite Point Gap (Senshu / Mercy)
              </label>
              <select
                value={settings.defaultKumitePointGap}
                onChange={(e) =>
                  updateSetting('defaultKumitePointGap', Number(e.target.value))
                }
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono-tabular"
              >
                <option value={6}>6 Points</option>
                <option value={8}>8 Points (WKF Standard)</option>
                <option value={10}>10 Points</option>
              </select>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <Volume2 className="w-4 h-4 text-amber-400 shrink-0" />
              <div>
                <div className="font-semibold text-slate-200">
                  Indian English Voice Announcements
                </div>
                <div className="text-slate-400">
                  Active Voice: {voiceInfo.voiceLabel}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-slate-300">
                <span>Mic Accent</span>
                <select
                  value={settings.voiceControlLocale}
                  onChange={(e) =>
                    updateSetting(
                      'voiceControlLocale',
                      e.target.value as VoiceControlLocale,
                    )
                  }
                  className="px-2 py-1 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 text-xs"
                >
                  <option value="en-IN">India (en-IN)</option>
                  <option value="en-US">Global (en-US)</option>
                  <option value="ja-JP">Japanese (ja-JP)</option>
                </select>
              </label>

              <label className="flex items-center gap-2 text-slate-300">
                <span>Cadence</span>
                <input
                  type="range"
                  min={0.8}
                  max={1.1}
                  step={0.02}
                  value={settings.voiceRate}
                  onChange={(e) => updateSetting('voiceRate', Number(e.target.value))}
                  className="w-24 accent-amber-400"
                />
                <span className="font-mono-tabular text-slate-200 w-9">
                  {settings.voiceRate.toFixed(2)}x
                </span>
              </label>

              <button
                type="button"
                onClick={() =>
                  speakIndianCallout(
                    'Attention Tatami 1. Aarav Sharma from Dragon Shotokan Dojo, please report to the mat.',
                    { playChime: true, force: true, rate: settings.voiceRate },
                  )
                }
                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 font-semibold text-amber-300"
              >
                Test Voice
              </button>

              <button
                type="button"
                onClick={() =>
                  updateSetting('voiceCalloutsEnabled', !settings.voiceCalloutsEnabled)
                }
                className={`px-3 py-1.5 rounded-lg font-bold border ${
                  settings.voiceCalloutsEnabled
                    ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-300'
                    : 'bg-slate-900 border-slate-700 text-slate-400'
                }`}
              >
                {settings.voiceCalloutsEnabled ? 'On' : 'Muted'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* SECTION 2B: OPTIONAL BROADCAST WALKOUTS & VIDEO REPLAY */}
      <section className="rounded-xl bg-[#0F1624] border border-slate-800 divide-y divide-slate-800">
        <div className="px-6 py-4 flex items-center gap-3">
          <Clapperboard className="w-4 h-4 text-blue-400 shrink-0" />
          <div>
            <h2 className="text-sm font-bold text-white">
              Broadcast Walkouts &amp; Video Replay (Optional)
            </h2>
            <p className="text-xs text-slate-400">
              Keep these off for a clean, minimal Kumite console, or turn them on when running Arena TV walkouts and mat-side replay review.
            </p>
          </div>
        </div>

        <div className="p-6 grid md:grid-cols-2 gap-5 text-xs">
          <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Clapperboard className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-slate-100">
                  Arena Fight Card Walkouts
                </div>
                <p className="text-slate-400 mt-1 leading-relaxed">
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
                  ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-300'
                  : 'bg-slate-900 border-slate-700 text-slate-400'
              }`}
            >
              {settings.arenaWalkoutEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Video className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-slate-100">
                  WKF Video Review (VR) &amp; Mat Cam Replay
                </div>
                <p className="text-slate-400 mt-1 leading-relaxed">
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
                  ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-300'
                  : 'bg-slate-900 border-slate-700 text-slate-400'
              }`}
            >
              {settings.videoReplayEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 space-y-3">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <Video className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
                <div>
                  <div className="font-semibold text-slate-100">
                    AI Live Cam Commentary (Off by default)
                  </div>
                  <p className="text-slate-400 mt-1 leading-relaxed">
                    Generates AI live play-by-play commentary from camera feeds and overlays tournament fighter intro walkouts on live video.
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
                    ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-300'
                    : 'bg-slate-900 border-slate-700 text-slate-400'
                }`}
              >
                {settings.aiCamCommentaryEnabled ? 'On' : 'Off'}
              </button>
            </div>

            <div className="pt-2 border-t border-slate-800 space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">
                Select Camera Feed Input Device for Walkouts &amp; Replays
              </label>
              <select
                value={settings.selectedCameraId}
                onChange={(e) => updateSetting('selectedCameraId', e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-slate-100 text-xs font-semibold focus:outline-none focus:border-blue-500"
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
      <section className="rounded-xl bg-[#0F1624] border border-slate-800 divide-y divide-slate-800">
        <div className="px-6 py-4 flex items-center gap-3">
          <Tablet className="w-4 h-4 text-violet-400 shrink-0" />
          <div>
            <h2 className="text-sm font-bold text-white">
              Bracket Seeding &amp; Corner Judge Keypads (Optional)
            </h2>
            <p className="text-xs text-slate-400">
              All three competition modules are turned off by default. Enable only what your tournament uses.
            </p>
          </div>
        </div>

        <div className="p-6 grid md:grid-cols-3 gap-5 text-xs">
          <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <GitBranch className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-slate-100">
                  Same-Dojo First-Round Separation
                </div>
                <p className="text-slate-400 mt-1 leading-relaxed">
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
                  ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-300'
                  : 'bg-slate-900 border-slate-700 text-slate-400'
              }`}
            >
              {settings.sameDojoSeparationEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Smartphone className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-slate-100">
                  Athlete QR (Spectator / Athlete Companion Pass)
                </div>
                <p className="text-slate-400 mt-1 leading-relaxed">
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
                  ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-300'
                  : 'bg-slate-900 border-slate-700 text-slate-400'
              }`}
            >
              {settings.athleteQrEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <QrCode className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-slate-100">
                  Coach QR (Matside Coach Video &amp; Medical Sign)
                </div>
                <p className="text-slate-400 mt-1 leading-relaxed">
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
                  ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-300'
                  : 'bg-slate-900 border-slate-700 text-slate-400'
              }`}
            >
              {settings.coachQrEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Tablet className="w-4 h-4 text-blue-400 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-slate-100">
                  5-Tablet Corner Judge Keypads (Judge QR)
                </div>
                <p className="text-slate-400 mt-1 leading-relaxed">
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
                  ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-300'
                  : 'bg-slate-900 border-slate-700 text-slate-400'
              }`}
            >
              {settings.judgeKeypadsEnabled ? 'On' : 'Off'}
            </button>
          </div>

          <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <Zap className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold text-slate-100">
                  Instant &ldquo;2-Second Sync Rule&rdquo;
                </div>
                <p className="text-slate-400 mt-1 leading-relaxed">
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
                  ? 'bg-emerald-600/20 border-emerald-500/60 text-emerald-300'
                  : 'bg-slate-900 border-slate-700 text-slate-400'
              }`}
            >
              {settings.twoSecondSyncRuleEnabled ? 'On' : 'Off'}
            </button>
          </div>
        </div>
      </section>

      {/* SECTION 3: CERTIFICATES & DUAL-PASSWORD LOCK */}
      <div className="grid md:grid-cols-2 gap-6">
        <section className="rounded-xl bg-[#0F1624] border border-slate-800 p-6 flex flex-col justify-between gap-4">
          <div className="flex items-start gap-3">
            <Award className="w-5 h-5 text-amber-400 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-white">Certificate Template &amp; Signatures</h2>
              <p className="text-xs text-slate-400 mt-1">
                Mode:{' '}
                <span className="text-slate-200 font-semibold">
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
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors"
            >
              <Sliders className="w-3.5 h-3.5 text-amber-400" />
              Open Certificate Studio
            </button>
          </div>
        </section>

        <section className="rounded-xl bg-[#0F1624] border border-slate-800 p-6 flex flex-col justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldCheck
              className={`w-5 h-5 mt-0.5 shrink-0 ${
                securityStatus.tatamiManagerConfigured && securityStatus.officialConfigured
                  ? 'text-emerald-400'
                  : 'text-amber-400'
              }`}
            />
            <div>
              <h2 className="text-sm font-bold text-white">
                Dual-Password Bout &amp; Podium Lock
              </h2>
              <p className="text-xs text-slate-400 mt-1">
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
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors"
            >
              <KeyRound className="w-3.5 h-3.5 text-amber-400" />
              {securityStatus.tatamiManagerConfigured && securityStatus.officialConfigured
                ? 'Update Dual Passwords'
                : 'Configure Dual Passwords'}
            </button>
          </div>
        </section>
      </div>

      {/* SECTION 4: BACKUP, OFFLINE APP & GOOGLE DRIVE */}
      <section className="rounded-xl bg-[#0F1624] border border-slate-800 p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 mt-0.5 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-white">
                Storage, Offline Packaging &amp; Backups
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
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
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Export Backup (.json)
            </button>

            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors"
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
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              {downloadingHtml ? 'Packaging HTML...' : 'Download App (.html)'}
            </button>
            <PWAInstallButton />
          </div>
        </div>
      </section>

      <GoogleDriveBackupPanel
        state={state}
        onRestoreBackup={onRestoreBackup}
        onNotify={onNotify}
      />

      {/* SECTION 5: DANGER ZONE - FACTORY RESET */}
      <section className="rounded-xl bg-rose-950/20 border border-rose-900/50 p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-lg bg-rose-500/20 border border-rose-500/40 flex items-center justify-center shrink-0 mt-0.5">
            <Trash2 className="w-4 h-4 text-rose-400" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-rose-200">
              Factory Reset &amp; Wipe Everything
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Permanently wipe all athletes, divisions, brackets, scores, and custom settings. Requires dual-authorization passwords and double confirmation.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenFactoryReset}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 border border-rose-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Factory Reset App...
        </button>
      </section>
    </div>
  );
}
