import { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  Copy,
  ExternalLink,
  HeartPulse,
  MapPin,
  Printer,
  ShieldAlert,
  Smartphone,
  Video,
  X,
} from 'lucide-react';
import { getActiveMatNames, loadTatamiConfig } from '../utils/tatamiConfig';
import {
  getCoachCompanionHref,
  openCoachCompanionWindow,
} from './CoachCompanionPage';

interface CoachQrModalProps {
  open: boolean;
  defaultTatami?: string | null;
  onClose: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function CoachQrModal({
  open,
  defaultTatami,
  onClose,
  onNotify,
}: CoachQrModalProps) {
  const mats = useMemo(() => getActiveMatNames(loadTatamiConfig()), [open]);
  const [selectedMat, setSelectedMat] = useState<string>(defaultTatami || 'all');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open && defaultTatami) {
      setSelectedMat(defaultTatami);
    }
  }, [open, defaultTatami]);

  const effectiveBaseUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, '');
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const targetUrl = useMemo(() => {
    const query = new URLSearchParams();
    query.set('coach', '1');
    if (selectedMat && selectedMat !== 'all') {
      query.set('tatami', selectedMat);
    }
    const base = effectiveBaseUrl.replace(/\/+$/, '');
    const hash =
      selectedMat && selectedMat !== 'all'
        ? `coach=1&tatami=${encodeURIComponent(selectedMat)}`
        : 'coach=1';
    return base
      ? `${base}/?${query.toString()}#${hash}`
      : getCoachCompanionHref(selectedMat !== 'all' ? selectedMat : undefined);
  }, [effectiveBaseUrl, selectedMat]);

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
      onNotify('Coach ringside link copied to clipboard.', 'success');
      setTimeout(() => setCopied(false), 2500);
    } catch {
      onNotify('Could not copy coach link.', 'error');
    }
  }

  function handlePrintPoster() {
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;
    const matLabel = selectedMat !== 'all' ? selectedMat : 'All Tatami Mats';
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Coach Ringside QR — ${matLabel}</title>
          <style>
            body {
              font-family: system-ui, -apple-system, sans-serif;
              text-align: center;
              padding: 40px;
              color: #0F172A;
            }
            .badge {
              display: inline-block;
              padding: 6px 14px;
              border-radius: 999px;
              background: #0F172A;
              color: #FFFFFF;
              font-size: 13px;
              font-weight: 800;
              text-transform: uppercase;
              letter-spacing: 1px;
              margin-bottom: 12px;
            }
            .title {
              font-size: 32px;
              font-weight: 900;
              text-transform: uppercase;
              letter-spacing: 0.5px;
              margin-bottom: 8px;
            }
            .sub {
              font-size: 17px;
              color: #475569;
              margin-bottom: 28px;
            }
            .qr-wrap {
              display: inline-block;
              padding: 20px;
              border: 3px solid #0F172A;
              border-radius: 20px;
            }
            img {
              width: 320px;
              height: 320px;
              display: block;
            }
            .features {
              margin-top: 28px;
              font-size: 15px;
              font-weight: 700;
              line-height: 1.8;
              color: #1E293B;
            }
          </style>
        </head>
        <body>
          <div class="badge">${matLabel}</div>
          <div class="title">Coach Ringside Console</div>
          <div class="sub">Scan to connect your phone to the mat table for instant Video Review &amp; Medical alerts</div>
          <div class="qr-wrap">
            <img src="${qrDataUrl}" alt="Coach Ringside QR" />
          </div>
          <div class="features">
            ✓ Instant Video Review (VR) Challenge &nbsp;|&nbsp;
            ✓ 3:00 Medical Timeout Request &nbsp;|&nbsp;
            ✓ Kiken / Table Notices
          </div>
          <script>
            window.onload = function() {
              window.print();
            };
          </script>
        </body>
      </html>
    `);
    printWindow.document.close();
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="coach-qr-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-6 space-y-5 shadow-[0_24px_60px_rgba(39,37,31,0.16)] text-center"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
          <div className="flex items-center gap-2 text-left">
            <Smartphone className="w-5 h-5 text-[#296D4C] dark:text-[#5AD197]" />
            <div>
              <h3 id="coach-qr-title" className="text-base font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
                Coach Ringside QR Connect
              </h3>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298]">
                Coaches scan to send VR challenges &amp; mat requests from their phone
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] rounded-lg transition-colors"
            aria-label="Close dialog"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* MAT LOCK SELECTOR */}
        <div className="text-left space-y-1.5">
          <label
            htmlFor="coach-qr-mat-select"
            className="text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-1.5"
          >
            <MapPin className="w-3.5 h-3.5 text-[#296D4C] dark:text-[#5AD197]" />
            Target Tatami Mat
          </label>
          <select
            id="coach-qr-mat-select"
            value={selectedMat}
            onChange={(e) => setSelectedMat(e.target.value)}
            className="w-full px-3 py-2 text-xs font-semibold bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#32835C]"
          >
            <option value="all">Any Mat (Coach chooses on phone)</option>
            {mats.map((m) => (
              <option key={m} value={m}>
                Lock to {m}
              </option>
            ))}
          </select>
        </div>

        {/* QR IMAGE */}
        <div className="flex flex-col items-center gap-2">
          <div className="p-3 bg-white rounded-2xl border-2 border-[#32835C]/40 shadow-sm">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt="Coach Ringside QR" className="w-56 h-56 rounded-xl" />
            ) : (
              <div className="w-56 h-56 flex items-center justify-center text-xs text-[#A09A90] dark:text-[#787268]">
                Generating QR...
              </div>
            )}
          </div>
          <div className="text-[11px] font-mono-tabular text-[#716D65] dark:text-[#A8A298] truncate max-w-full px-2">
            <span className="text-[#296D4C] dark:text-[#5AD197] font-bold mr-1.5">Cloud Internet ·</span>
            {effectiveBaseUrl}
          </div>
        </div>

        {/* CAPABILITIES */}
        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="p-2.5 rounded-xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D]">
            <Video className="w-4 h-4 text-[#296D4C] dark:text-[#5AD197] mx-auto mb-1" />
            <div className="font-bold text-[#27251F] dark:text-[#F5F2EB] text-[11px]">VR Challenge</div>
            <div className="text-[10px] text-[#716D65] dark:text-[#A8A298]">Live replay alert</div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D]">
            <HeartPulse className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E] mx-auto mb-1" />
            <div className="font-bold text-[#27251F] dark:text-[#F5F2EB] text-[11px]">3:00 Medical</div>
            <div className="text-[10px] text-[#716D65] dark:text-[#A8A298]">Injury clock req</div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D]">
            <ShieldAlert className="w-4 h-4 text-[#C83E35] dark:text-[#F26B61] mx-auto mb-1" />
            <div className="font-bold text-[#27251F] dark:text-[#F5F2EB] text-[11px]">Kiken Notice</div>
            <div className="text-[10px] text-[#716D65] dark:text-[#A8A298]">Withdrawal / note</div>
          </div>
        </div>

        {/* ACTION BUTTONS */}
        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              openCoachCompanionWindow(selectedMat !== 'all' ? selectedMat : undefined);
              onClose();
            }}
            className="flex-1 py-2.5 px-3 rounded-[10px] bg-[#32835C] hover:bg-[#296D4C] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Launch Coach View
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="py-2.5 px-3 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] text-[#27251F] dark:text-[#F5F2EB] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors border border-[#D8D0C2] dark:border-[#302D28]"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#32835C] dark:text-[#4BC489]" /> : <Copy className="w-3.5 h-3.5 text-[#716D65] dark:text-[#A8A298]" />}
            {copied ? 'Copied' : 'Copy URL'}
          </button>

          <button
            type="button"
            onClick={handlePrintPoster}
            className="py-2.5 px-3 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] text-[#27251F] dark:text-[#F5F2EB] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors border border-[#D8D0C2] dark:border-[#302D28]"
            title="Print Matside Coach QR Sign"
          >
            <Printer className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
