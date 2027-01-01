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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="athlete-qr-modal-title"
        className="w-full max-w-2xl rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] shadow-[0_24px_60px_rgba(39,37,31,0.16)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* HEADER */}
        <div className="px-6 py-4 bg-[#FFFDF9] dark:bg-[#111111] border-b border-[#EEE9E0] dark:border-[#1B1A17] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <QrCode className="w-5 h-5 text-[#B9954D] dark:text-[#D9B76E] shrink-0" />
            <div className="min-w-0">
              <h2 id="athlete-qr-modal-title" className="text-base font-extrabold text-[#27251F] dark:text-[#F5F2EB] truncate">
                {athlete.name} · Athlete QR Pass
              </h2>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298] truncate">
                {athlete.dojo} · {athlete.discipline}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#E8E2D8] dark:border-[#22201D] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 grid md:grid-cols-2 gap-6 items-start bg-[#F7F4ED] dark:bg-[#000000]">
          {/* LEFT: QR PREVIEW */}
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D]">
              <button
                type="button"
                onClick={() => setQrMode('smart-link')}
                className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-bold rounded-lg transition-colors ${
                  qrMode === 'smart-link'
                    ? 'bg-[#2861CE] text-white'
                    : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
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
                    ? 'bg-[#B9954D] text-white'
                    : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                }`}
              >
                <WifiOff className="w-3.5 h-3.5" />
                0-Internet Text QR
              </button>
            </div>

            <div className="rounded-2xl bg-white border border-[#E8E2D8] dark:border-[#22201D] p-4 flex flex-col items-center justify-center shadow-sm">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`QR Code for ${athlete.name}`}
                  className="w-56 h-56 object-contain"
                />
              ) : (
                <div className="w-56 h-56 flex items-center justify-center text-xs text-[#A09A90] dark:text-[#787268]">
                  Generating QR...
                </div>
              )}
              <div className="text-[11px] font-extrabold text-[#27251F] dark:text-[#F5F2EB] uppercase tracking-wider mt-1">
                {athlete.name} ·{' '}
                <span className="font-mono-tabular text-[#2861CE] dark:text-[#6CA2FF]">
                  {getAthletePassCode(athlete.id)}
                </span>
              </div>
              <div className="text-[10px] text-[#716D65] dark:text-[#A8A298] font-semibold">
                {qrMode === 'offline-text'
                  ? 'Scan offline with any camera · No browser needed'
                  : 'Opens Fighter Stats Page (Embedded Offline Fallback)'}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#32835C] dark:text-[#4BC489]" /> : <Copy className="w-3.5 h-3.5 text-[#716D65] dark:text-[#A8A298]" />}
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
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" />
                Pass PDF
              </button>
            </div>
          </div>

          {/* RIGHT: CHECK-IN, CALLOUT & PROFILE CONTROLS */}
          <div className="space-y-4">
            {appSettings.qrCheckInEnabled && (
              <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-2.5 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#27251F] dark:text-[#F5F2EB]">
                    Check-In &amp; Weigh-In ·{' '}
                    <span className="font-mono-tabular text-[#8A692B] dark:text-[#DFBE76]">
                      {getAthletePassCode(athlete.id)}
                    </span>
                  </span>
                  <span
                    className={`text-[11px] font-extrabold uppercase ${
                      athlete.checkedIn ? 'text-[#296D4C] dark:text-[#5AD197]' : 'text-[#9C6C22] dark:text-[#EAB354]'
                    }`}
                  >
                    {athlete.checkedIn ? 'Checked In' : 'Pending'}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={togglingCheckIn}
                  onClick={() => void handleToggleCheckIn()}
                  className={`w-full py-2.5 px-4 rounded-[10px] text-xs font-extrabold flex items-center justify-center gap-2 transition-colors ${
                    athlete.checkedIn
                      ? 'bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] text-[#27251F] dark:text-[#F5F2EB] border border-[#D8D0C2] dark:border-[#302D28]'
                      : 'bg-[#32835C] hover:bg-[#296D4C] text-white'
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

            <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-2 text-xs shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
              <div className="flex justify-between">
                <span className="text-[#716D65] dark:text-[#A8A298]">Pass Code</span>
                <span className="font-mono-tabular font-extrabold text-[#8A692B] dark:text-[#DFBE76]">
                  {getAthletePassCode(athlete.id)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#716D65] dark:text-[#A8A298]">Kata Division</span>
                <span className="text-[#27251F] dark:text-[#F5F2EB] font-semibold text-right">
                  {stats.discipline === 'Kumite' ? '—' : stats.kataDivision}
                  {stats.kataTatami ? ` (${stats.kataTatami})` : ''}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#716D65] dark:text-[#A8A298]">Kumite Division</span>
                <span className="text-[#27251F] dark:text-[#F5F2EB] font-semibold text-right">
                  {stats.discipline === 'Kata' ? '—' : stats.kumiteDivision}
                  {stats.kumiteTatami ? ` (${stats.kumiteTatami})` : ''}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#716D65] dark:text-[#A8A298]">Record &amp; Medals</span>
                <span className="text-[#8A692B] dark:text-[#DFBE76] font-mono-tabular font-bold">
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
                className="w-full py-2.5 px-4 rounded-[10px] bg-[#B9954D] hover:bg-[#A7833D] text-white font-extrabold text-xs flex items-center justify-center gap-2 transition-colors"
              >
                <Volume2 className="w-4 h-4" />
                Call Out Athlete Name (Indian Voice)
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => openAthleteProfileWindow(athlete, state)}
                  className="py-2 px-3 rounded-[10px] bg-[#2861CE] hover:bg-[#2050AE] text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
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
                    className="py-2 px-3 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] text-xs font-bold transition-colors"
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
