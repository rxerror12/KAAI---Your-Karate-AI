import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Cloud,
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
import { auth, getActiveCloudTournamentId } from '../lib/firebase';
import { buildJudgeCloudUrl, normalizeMatNumber } from '../utils/judgeSync';
import { getActiveMatNames, loadTatamiConfig } from '../utils/tatamiConfig';
import { resolveWorkspaceUid } from '../utils/workspaceRoles';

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
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);

  const ownerUid = resolveWorkspaceUid(auth.currentUser?.uid);
  const tournamentId = getActiveCloudTournamentId();
  const matNumber = normalizeMatNumber(selectedMat);

  useEffect(() => {
    if (open && defaultTatami) {
      setSelectedMat(defaultTatami);
    }
  }, [open, defaultTatami]);

  const buildUrlForSeat = (seat: 'any' | JudgeSlot): string =>
    buildJudgeCloudUrl({
      baseUrl:
        typeof window !== 'undefined'
          ? window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, '')
          : '',
      ownerUid,
      tournamentId,
      matNumber,
      judgeId: seat,
    });

  const targetUrl = useMemo(
    () => buildUrlForSeat(selectedSeat),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ownerUid, tournamentId, matNumber, selectedSeat, open],
  );

  useEffect(() => {
    if (!open || !ownerUid) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(targetUrl, {
      width: 480,
      margin: 2,
      color: {
        dark: '#0C0D10',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => {});
  }, [open, ownerUid, targetUrl]);

  if (!open) return null;

  function openJudgePreviewWindow(seat: JudgeSlot) {
    const url = buildUrlForSeat(seat);
    const width = Math.min(540, window.screen.availWidth);
    const height = Math.min(880, window.screen.availHeight);
    const left = Math.floor((window.screen.availWidth - width) / 2);
    const top = Math.floor((window.screen.availHeight - height) / 2);
    window.open(
      url,
      'KAAI_JUDGE_KEYPAD',
      `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes`,
    );
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopied(true);
      onNotify('Cloud Judge keypad link copied to clipboard.', 'success');
      setTimeout(() => setCopied(false), 2500);
    } catch {
      onNotify('Could not copy judge keypad link.', 'error');
    }
  }

  async function handlePrintAllFiveSeats() {
    if (!ownerUid) {
      onNotify('Sign in to generate cloud Judge QR cards.', 'error');
      return;
    }
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;
    const matLabel = `Tatami ${matNumber}`;
    const slots: JudgeSlot[] = [1, 2, 3, 4, 5];
    const qrCards = await Promise.all(
      slots.map(async (slot) => {
        const url = buildUrlForSeat(slot);
        const img = await QRCode.toDataURL(url, {
          width: 300,
          margin: 2,
          color: { dark: '#0C0D10', light: '#FFFFFF' },
          errorCorrectionLevel: 'M',
        });
        return { slot, label: SEAT_LABELS[slot], img, url };
      }),
    );

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>5-Judge Cloud QR Cards — ${matLabel}</title>
          <style>
            body {
              font-family: system-ui, -apple-system, sans-serif;
              padding: 28px;
              color: #0C0D10;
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
              border: 2px solid #0C0D10;
              border-radius: 16px;
              padding: 16px;
              text-align: center;
              page-break-inside: avoid;
            }
            .mat {
              font-size: 11px;
              font-weight: 800;
              text-transform: uppercase;
              color: #8A692B;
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
          <h1>${matLabel} — 5-Judge Cloud Keypads</h1>
          <p>Scan on any phone or tablet with internet access. Scores sync live via KAAI Cloud API.</p>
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0C0D10]/80 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-[18px] bg-[#14161B] border border-[#262A33] p-6 space-y-5 shadow-[0_24px_60px_rgba(0,0,0,0.6)] text-center max-h-[94vh] overflow-y-auto scrollbar-thin text-[#F5F2EB]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#262A33]">
          <div className="flex items-center gap-2.5 text-left">
            <Tablet className="w-5 h-5 text-[#D4AF37]" />
            <div>
              <h3 id="judge-qr-title" className="text-base font-extrabold text-[#F5F2EB]">
                5-Judge Cloud Keypads
              </h3>
              <p className="text-xs text-[#9CA3AF]">
                Live scoring over the internet via KAAI MySQL Cloud
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#9CA3AF] hover:text-[#F5F2EB] hover:bg-[#1C1F26] rounded-lg transition-colors"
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
              className="text-xs font-semibold text-[#F5F2EB] flex items-center gap-1.5"
            >
              <MapPin className="w-3.5 h-3.5 text-[#D4AF37]" />
              Tatami Mat
            </label>
            <select
              id="judge-qr-mat-select"
              value={selectedMat}
              onChange={(e) => setSelectedMat(e.target.value)}
              className="w-full px-3 py-2 text-xs font-semibold bg-[#0C0D10] border border-[#262A33] rounded-[10px] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
            >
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
              className="text-xs font-semibold text-[#F5F2EB] flex items-center gap-1.5"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#D4AF37]" />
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
              className="w-full px-3 py-2 text-xs font-semibold bg-[#0C0D10] border border-[#262A33] rounded-[10px] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
            >
              <option value="any">Any Seat (Pick on phone)</option>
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
              ? 'bg-[#0E2118] border-[#32835C]/40 text-[#5AD197]'
              : 'bg-[#0C0D10] border-[#262A33] text-[#9CA3AF]'
          }`}
        >
          <span className="flex items-center gap-1.5 font-bold">
            <Zap
              className={`w-3.5 h-3.5 ${
                twoSecondSyncRuleEnabled ? 'text-[#4BC489]' : 'text-[#6B7280]'
              }`}
            />
            2-Second Sync Rule:
          </span>
          <span className="font-mono-tabular font-extrabold">
            {twoSecondSyncRuleEnabled ? 'ON (Pause + Beep)' : 'OFF (Manual)'}
          </span>
        </div>

        {/* QR IMAGE */}
        <div className="flex flex-col items-center gap-2.5">
          {!ownerUid ? (
            <div className="w-full rounded-xl bg-[#C83E35]/10 border border-[#C83E35]/40 p-4 text-xs text-[#F26B61]">
              Please sign in first to generate a live cloud Judge QR code.
            </div>
          ) : (
            <>
              <div className="p-3 bg-white rounded-2xl border-2 border-[#D4AF37]/60 shadow-sm">
                {qrDataUrl ? (
                  <img src={qrDataUrl} alt="Judge Keypad QR" className="w-52 h-52 rounded-xl" />
                ) : (
                  <div className="w-52 h-52 flex items-center justify-center text-xs text-[#716D65]">
                    Generating QR...
                  </div>
                )}
              </div>
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] bg-[#0C0D10] border border-[#262A33] text-[11px] font-semibold text-[#5AD197]">
                <Cloud className="w-3.5 h-3.5" />
                <span>MySQL Cloud Live · Internet Ready</span>
              </div>
              <div className="text-[10px] font-mono-tabular text-[#9CA3AF] break-all px-2 leading-relaxed">
                {targetUrl}
              </div>
            </>
          )}
        </div>

        {/* ACTION BUTTONS */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            disabled={!ownerUid}
            onClick={() => {
              openJudgePreviewWindow(selectedSeat === 'any' ? 1 : selectedSeat);
              onClose();
            }}
            className="flex-1 py-2.5 px-3 rounded-[10px] bg-[#D4AF37] hover:bg-[#E0BD4D] disabled:opacity-50 text-[#0C0D10] text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Launch Keypad
          </button>

          <button
            type="button"
            disabled={!ownerUid}
            onClick={handleCopy}
            className="py-2.5 px-3 rounded-[10px] bg-[#0C0D10] hover:bg-[#1C1F26] disabled:opacity-50 text-[#F5F2EB] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors border border-[#262A33]"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-[#4BC489]" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-[#9CA3AF]" />
            )}
            {copied ? 'Copied' : 'Copy'}
          </button>

          <button
            type="button"
            disabled={!ownerUid}
            onClick={() => void handlePrintAllFiveSeats()}
            title="Print QR Placards for All 5 Seats (J1-J4 + Shushin)"
            className="py-2.5 px-3 rounded-[10px] bg-[#1C1810] hover:bg-[#2B2416] disabled:opacity-50 text-[#D4AF37] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors border border-[#D4AF37]/40"
          >
            <Printer className="w-3.5 h-3.5" />
            Print 5 Cards
          </button>
        </div>
      </div>
    </div>
  );
}
