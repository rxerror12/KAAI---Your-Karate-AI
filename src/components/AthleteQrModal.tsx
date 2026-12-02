import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  QrCode,
  Volume2,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { Athlete, TournamentState } from '../types';
import { loadAppSettings } from '../utils/appSettings';
import {
  buildOfflinePassQrText,
  computeAthleteProfileStats,
  getAthletePassCode,
  getAthleteProfileQrUrl,
  getStoredQrBaseUrl,
  openAthleteProfileWindow,
} from '../utils/athleteStats';
import { announcePlayerName } from '../utils/audio';
import { downloadAthleteQrPassesPdf } from '../utils/pdfPassesAndCerts';

interface AthleteQrModalProps {
  athlete: Athlete | null;
  state: TournamentState;
  onClose: () => void;
  onToggleCheckIn: (athleteId: string, checkedIn: boolean) => Promise<void>;
  onOpenInlineProfile?: (athleteId: string) => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function AthleteQrModal({
  athlete,
  state,
  onClose,
  onToggleCheckIn,
  onOpenInlineProfile,
  onNotify,
}: AthleteQrModalProps) {
  const appSettings = loadAppSettings();
  const [qrMode, setQrMode] = useState<'smart-link' | 'offline-text'>(
    () => appSettings.defaultQrMode,
  );
  const baseUrl = getStoredQrBaseUrl();
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [togglingCheckIn, setTogglingCheckIn] = useState(false);

  const stats = useMemo(
    () => (athlete ? computeAthleteProfileStats(athlete, state) : null),
    [athlete, state],
  );

  const qrContent = useMemo(() => {
    if (!athlete || !stats) return '';
    if (qrMode === 'offline-text') {
      return buildOfflinePassQrText(stats);
    }
    return getAthleteProfileQrUrl(athlete, state, baseUrl);
  }, [athlete, stats, state, qrMode, baseUrl]);

  useEffect(() => {
    if (!qrContent) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    void QRCode.toDataURL(qrContent, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 320,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    }).then((url) => {
      if (!cancelled) setQrDataUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [qrContent]);

  useEffect(() => {
    if (!athlete) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [athlete, onClose]);

  if (!athlete || !stats) return null;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(qrContent);
      setCopied(true);
      onNotify(
        qrMode === 'offline-text' ? 'Offline pass text copied.' : 'Athlete QR profile link copied.',
        'success',
      );
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify('Could not copy to clipboard.', 'error');
    }
  }

  async function handleToggleCheckIn() {
    if (!athlete) return;
    setTogglingCheckIn(true);
    try {
      await onToggleCheckIn(athlete.id, !athlete.checkedIn);
      onNotify(
        !athlete.checkedIn
          ? `${athlete.name} checked in.`
          : `${athlete.name} marked pending check-in.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to update check-in status.',
        'error',
      );
    } finally {
      setTogglingCheckIn(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="athlete-qr-modal-title"
        className="w-full max-w-2xl rounded-2xl bg-[#111827] border border-slate-700/80 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* HEADER */}
        <div className="px-6 py-4 bg-[#0F172A] border-b border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <QrCode className="w-5 h-5 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h2 id="athlete-qr-modal-title" className="text-base font-extrabold text-white truncate">
                {athlete.name} · Athlete QR Pass
              </h2>
              <p className="text-xs text-slate-400 truncate">
                {athlete.dojo} · {athlete.discipline}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white bg-slate-900 border border-slate-700"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 grid md:grid-cols-2 gap-6 items-start">
          {/* LEFT: QR PREVIEW */}
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-950 border border-slate-800">
              <button
                type="button"
                onClick={() => setQrMode('smart-link')}
                className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-bold rounded-lg transition-colors ${
                  qrMode === 'smart-link'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Wifi className="w-3.5 h-3.5" />
                Live + Offline URL
              </button>
              <button
                type="button"
                onClick={() => setQrMode('offline-text')}
                className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-bold rounded-lg transition-colors ${
                  qrMode === 'offline-text'
                    ? 'bg-amber-400 text-slate-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <WifiOff className="w-3.5 h-3.5" />
                0-Internet Text QR
              </button>
            </div>

            <div className="rounded-2xl bg-white p-4 flex flex-col items-center justify-center shadow-inner">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`QR Code for ${athlete.name}`}
                  className="w-56 h-56 object-contain"
                />
              ) : (
                <div className="w-56 h-56 flex items-center justify-center text-xs text-slate-500">
                  Generating QR...
                </div>
              )}
              <div className="text-[11px] font-extrabold text-slate-900 uppercase tracking-wider mt-1">
                {athlete.name} ·{' '}
                <span className="font-mono-tabular text-blue-700">
                  {getAthletePassCode(athlete.id)}
                </span>
              </div>
              <div className="text-[10px] text-slate-600 font-semibold">
                {qrMode === 'offline-text'
                  ? 'Scan offline with any camera · No browser needed'
                  : 'Opens Fighter Stats Page (Embedded Offline Fallback)'}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copied' : qrMode === 'offline-text' ? 'Copy Text' : 'Copy Link'}
              </button>

              <button
                type="button"
                onClick={() =>
                  void downloadAthleteQrPassesPdf([athlete], state, {
                    qrMode,
                    baseUrl,
                  })
                }
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-amber-400" />
                Pass PDF
              </button>
            </div>
          </div>

          {/* RIGHT: CHECK-IN, CALLOUT & PROFILE CONTROLS */}
          <div className="space-y-4">
            {appSettings.qrCheckInEnabled && (
              <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-300">
                    Check-In &amp; Weigh-In ·{' '}
                    <span className="font-mono-tabular text-amber-300">
                      {getAthletePassCode(athlete.id)}
                    </span>
                  </span>
                  <span
                    className={`text-[11px] font-extrabold uppercase ${
                      athlete.checkedIn ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    {athlete.checkedIn ? 'Checked In' : 'Pending'}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={togglingCheckIn}
                  onClick={() => void handleToggleCheckIn()}
                  className={`w-full py-2.5 px-4 rounded-lg text-xs font-extrabold flex items-center justify-center gap-2 transition-colors ${
                    athlete.checkedIn
                      ? 'bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700'
                      : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {togglingCheckIn
                    ? 'Updating...'
                    : athlete.checkedIn
                      ? 'Undo Check-In'
                      : 'Mark Athlete Checked In'}
                </button>
              </div>
            )}

            <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-4 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">Pass Code</span>
                <span className="font-mono-tabular font-extrabold text-amber-300">
                  {getAthletePassCode(athlete.id)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Kata Division</span>
                <span className="text-slate-200 font-semibold text-right">
                  {stats.discipline === 'Kumite' ? '—' : stats.kataDivision}
                  {stats.kataTatami ? ` (${stats.kataTatami})` : ''}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Kumite Division</span>
                <span className="text-slate-200 font-semibold text-right">
                  {stats.discipline === 'Kata' ? '—' : stats.kumiteDivision}
                  {stats.kumiteTatami ? ` (${stats.kumiteTatami})` : ''}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Record &amp; Medals</span>
                <span className="text-amber-300 font-mono-tabular font-bold">
                  {stats.wins}W-{stats.losses}L · {stats.medals.length} podium
                </span>
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  announcePlayerName(
                    athlete.name,
                    athlete.dojo,
                    stats.kataTatami || stats.kumiteTatami || null,
                  )
                }
                className="w-full py-2.5 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-2 transition-colors"
              >
                <Volume2 className="w-4 h-4" />
                Call Out Athlete Name (Indian Voice)
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => openAthleteProfileWindow(athlete, state)}
                  className="py-2 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Stats Window
                </button>
                {onOpenInlineProfile && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenInlineProfile(athlete.id);
                    }}
                    className="py-2 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-bold transition-colors"
                  >
                    Preview Full Page
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
