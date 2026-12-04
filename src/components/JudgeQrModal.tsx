import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  ExternalLink,
  MapPin,
  Printer,
  ShieldCheck,
  Tablet,
  X,
  Zap,
} from 'lucide-react';
import type { JudgeSlot } from '../types';
import {
  fetchLanNetworkInfo,
  getStoredQrBaseUrl,
  isLocalLoopbackUrl,
  type LanNetworkInfo,
} from '../utils/athleteStats';
import { getJoinedRemoteServerUrl } from '../utils/serverEndpoint';
import { getActiveMatNames, loadTatamiConfig } from '../utils/tatamiConfig';
import { getJudgeKeypadHref, openJudgeKeypadWindow } from './JudgeKeypadPage';

interface JudgeQrModalProps {
  open: boolean;
  defaultTatami?: string | null;
  twoSecondSyncRuleEnabled: boolean;
  onClose: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

const SEAT_LABELS: Record<JudgeSlot, string> = {
  1: 'Judge 1 (Corner 1)',
  2: 'Judge 2 (Corner 2)',
  3: 'Judge 3 (Corner 3)',
  4: 'Judge 4 (Corner 4)',
  5: 'Judge 5 (Shushin)',
};

export function JudgeQrModal({
  open,
  defaultTatami,
  twoSecondSyncRuleEnabled,
  onClose,
  onNotify,
}: JudgeQrModalProps) {
  const mats = useMemo(() => getActiveMatNames(loadTatamiConfig()), [open]);
  const [selectedMat, setSelectedMat] = useState<string>(defaultTatami || mats[0] || 'Tatami 1');
  const [selectedSeat, setSelectedSeat] = useState<'any' | JudgeSlot>('any');
  const [networkInfo, setNetworkInfo] = useState<LanNetworkInfo | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open && defaultTatami) {
      setSelectedMat(defaultTatami);
    }
  }, [open, defaultTatami]);

  useEffect(() => {
    if (!open) return;
    void fetchLanNetworkInfo().then((info) => {
      setNetworkInfo(info);
    });
  }, [open]);

  const effectiveBaseUrl = useMemo(() => {
    const joinedRemote = getJoinedRemoteServerUrl();
    if (joinedRemote) return joinedRemote;
    const stored = getStoredQrBaseUrl();
    if (networkInfo?.publicUrl && (isLocalLoopbackUrl(stored) || isLocalLoopbackUrl(window.location.origin))) {
      return networkInfo.publicUrl;
    }
    if (isLocalLoopbackUrl(stored) && networkInfo?.recommendedUrl) {
      return networkInfo.recommendedUrl;
    }
    return stored;
  }, [networkInfo, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const buildUrlForSeat = (seat: 'any' | JudgeSlot): string => {
    const seatParam = seat === 'any' ? undefined : seat;
    try {
      const u = new URL(effectiveBaseUrl);
      u.searchParams.set('judge', '1');
      if (selectedMat && selectedMat !== 'all') {
        u.searchParams.set('tatami', selectedMat);
      } else {
        u.searchParams.delete('tatami');
      }
      if (seatParam) {
        u.searchParams.set('seat', String(seatParam));
      } else {
        u.searchParams.delete('seat');
      }
      const hashParts = ['judge=1'];
      if (selectedMat && selectedMat !== 'all') {
        hashParts.push(`tatami=${encodeURIComponent(selectedMat)}`);
      }
      if (seatParam) {
        hashParts.push(`seat=${seatParam}`);
      }
      u.hash = hashParts.join('&');
      return u.toString();
    } catch {
      return getJudgeKeypadHref(
        selectedMat !== 'all' ? selectedMat : undefined,
        seatParam,
      );
    }
  };

  const targetUrl = useMemo(
    () => buildUrlForSeat(selectedSeat),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedMat, selectedSeat, effectiveBaseUrl],
  );

  useEffect(() => {
    if (!open) return;
    QRCode.toDataURL(targetUrl, {
      width: 480,
      margin: 2,
      color: {
        dark: '#0B1120',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => {});
  }, [open, targetUrl]);

  if (!open) return null;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopied(true);
      onNotify('Judge keypad link copied to clipboard.', 'success');
      setTimeout(() => setCopied(false), 2500);
    } catch {
      onNotify('Could not copy judge keypad link.', 'error');
    }
  }

  async function handlePrintAllFiveSeats() {
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;
    const matLabel = selectedMat !== 'all' ? selectedMat : 'All Tatami Mats';
    const slots: JudgeSlot[] = [1, 2, 3, 4, 5];
    const qrCards = await Promise.all(
      slots.map(async (slot) => {
        const url = buildUrlForSeat(slot);
        const img = await QRCode.toDataURL(url, {
          width: 300,
          margin: 2,
          color: { dark: '#0B1120', light: '#FFFFFF' },
          errorCorrectionLevel: 'M',
        });
        return { slot, label: SEAT_LABELS[slot], img };
      }),
    );

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>5-Tablet Corner Judge QR Cards — ${matLabel}</title>
          <style>
            body {
              font-family: system-ui, -apple-system, sans-serif;
              padding: 28px;
              color: #0F172A;
            }
            h1 {
              text-align: center;
              font-size: 24px;
              margin: 0 0 6px;
              text-transform: uppercase;
            }
            p {
              text-align: center;
              font-size: 13px;
              color: #475569;
              margin: 0 0 24px;
            }
            .grid {
              display: grid;
              grid-template-columns: repeat(3, 1fr);
              gap: 18px;
            }
            .card {
              border: 2px solid #0F172A;
              border-radius: 16px;
              padding: 16px;
              text-align: center;
              page-break-inside: avoid;
            }
            .mat {
              font-size: 11px;
              font-weight: 800;
              text-transform: uppercase;
              color: #2563EB;
              letter-spacing: 0.8px;
            }
            .seat {
              font-size: 18px;
              font-weight: 900;
              margin: 4px 0 12px;
            }
            img {
              width: 190px;
              height: 190px;
              display: block;
              margin: 0 auto;
            }
          </style>
        </head>
        <body>
          <h1>${matLabel} — 5-Tablet Corner Judge Keypads</h1>
          <p>Each corner judge / Shushin scans their assigned QR card below to pair their tablet.</p>
          <div class="grid">
            ${qrCards
              .map(
                (c) => `
              <div class="card">
                <div class="mat">${matLabel}</div>
                <div class="seat">${c.label}</div>
                <img src="${c.img}" alt="${c.label}" />
              </div>
            `,
              )
              .join('')}
          </div>
          <script>window.onload = function() { window.print(); };</script>
        </body>
      </html>
    `);
    printWindow.document.close();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="judge-qr-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#0B1120] border border-slate-700/80 p-6 space-y-5 shadow-2xl text-center max-h-[94vh] overflow-y-auto scrollbar-thin"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2 text-left">
            <Tablet className="w-5 h-5 text-blue-400" />
            <div>
              <h3 id="judge-qr-title" className="text-base font-extrabold text-white">
                5-Tablet Corner Judge Keypads
              </h3>
              <p className="text-xs text-slate-400">
                Pair up to 4 corner judges + 1 Shushin tablet via QR code
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-white rounded"
            aria-label="Close dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* MAT & SEAT SELECTORS */}
        <div className="grid grid-cols-2 gap-3 text-left">
          <div className="space-y-1.5">
            <label
              htmlFor="judge-qr-mat-select"
              className="text-xs font-semibold text-slate-300 flex items-center gap-1.5"
            >
              <MapPin className="w-3.5 h-3.5 text-blue-400" />
              Tatami Mat
            </label>
            <select
              id="judge-qr-mat-select"
              value={selectedMat}
              onChange={(e) => setSelectedMat(e.target.value)}
              className="w-full px-3 py-2 text-xs font-semibold bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
            >
              <option value="all">Any Mat (Pick on tablet)</option>
              {mats.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="judge-qr-seat-select"
              className="text-xs font-semibold text-slate-300 flex items-center gap-1.5"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
              Judge Seat
            </label>
            <select
              id="judge-qr-seat-select"
              value={selectedSeat}
              onChange={(e) =>
                setSelectedSeat(
                  e.target.value === 'any' ? 'any' : (Number(e.target.value) as JudgeSlot),
                )
              }
              className="w-full px-3 py-2 text-xs font-semibold bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
            >
              <option value="any">Any Seat (Pick on tablet)</option>
              <option value={1}>Judge 1 (Corner 1)</option>
              <option value={2}>Judge 2 (Corner 2)</option>
              <option value={3}>Judge 3 (Corner 3)</option>
              <option value={4}>Judge 4 (Corner 4)</option>
              <option value={5}>Judge 5 (Shushin)</option>
            </select>
          </div>
        </div>

        {/* 2-SECOND SYNC STATUS BADGE */}
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 ${
            twoSecondSyncRuleEnabled
              ? 'bg-emerald-950/50 border-emerald-600/70 text-emerald-200'
              : 'bg-slate-900 border-slate-800 text-slate-300'
          }`}
        >
          <span className="flex items-center gap-1.5 font-bold">
            <Zap
              className={`w-3.5 h-3.5 ${
                twoSecondSyncRuleEnabled ? 'text-emerald-400' : 'text-slate-400'
              }`}
            />
            2-Second Sync Rule:
          </span>
          <span className="font-mono-tabular font-extrabold">
            {twoSecondSyncRuleEnabled ? 'ON (Auto-Awards 2+ Agree)' : 'OFF (Live Display Only)'}
          </span>
        </div>

        {/* QR IMAGE */}
        <div className="flex flex-col items-center gap-2">
          <div className="p-3 bg-white rounded-2xl border-4 border-blue-400/70 shadow-lg">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt="Judge Keypad QR" className="w-52 h-52 rounded-xl" />
            ) : (
              <div className="w-52 h-52 flex items-center justify-center text-xs text-slate-400">
                Generating QR...
              </div>
            )}
          </div>
          <div className="text-[11px] font-mono-tabular text-slate-400 truncate max-w-full px-2">
            {networkInfo?.publicUrl && effectiveBaseUrl === networkInfo.publicUrl ? (
              <span className="text-emerald-400 font-bold mr-1.5">Public Internet ·</span>
            ) : (
              <span className="text-amber-400 font-bold mr-1.5">LAN Wi-Fi ·</span>
            )}
            {effectiveBaseUrl}
          </div>
        </div>

        {/* ACTION BUTTONS */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              openJudgeKeypadWindow(
                selectedMat !== 'all' ? selectedMat : undefined,
                selectedSeat === 'any' ? 1 : selectedSeat,
              );
              onClose();
            }}
            className="flex-1 py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Launch Keypad Preview
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors border border-slate-700"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>

          <button
            type="button"
            onClick={() => void handlePrintAllFiveSeats()}
            title="Print QR Placards for All 5 Seats (J1-J4 + Shushin)"
            className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors border border-slate-700"
          >
            <Printer className="w-3.5 h-3.5" />
            Print 5 Cards
          </button>
        </div>
      </div>
    </div>
  );
}
