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
import {
  fetchLanNetworkInfo,
  getStoredQrBaseUrl,
  isLocalLoopbackUrl,
  type LanNetworkInfo,
} from '../utils/athleteStats';
import { getJoinedRemoteServerUrl } from '../utils/serverEndpoint';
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

  const targetUrl = useMemo(() => {
    try {
      const u = new URL(effectiveBaseUrl);
      u.searchParams.set('coach', '1');
      if (selectedMat && selectedMat !== 'all') {
        u.searchParams.set('tatami', selectedMat);
        u.hash = `coach=1&tatami=${encodeURIComponent(selectedMat)}`;
      } else {
        u.searchParams.delete('tatami');
        u.hash = 'coach=1';
      }
      return u.toString();
    } catch {
      return getCoachCompanionHref(selectedMat !== 'all' ? selectedMat : undefined);
    }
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#0B1120] border border-slate-700/80 p-6 space-y-5 shadow-2xl text-center"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2 text-left">
            <Smartphone className="w-5 h-5 text-emerald-400" />
            <div>
              <h3 id="coach-qr-title" className="text-base font-extrabold text-white">
                Coach Ringside QR Connect
              </h3>
              <p className="text-xs text-slate-400">
                Coaches scan to send VR challenges &amp; mat requests from their phone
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

        {/* MAT LOCK SELECTOR */}
        <div className="text-left space-y-1.5">
          <label
            htmlFor="coach-qr-mat-select"
            className="text-xs font-semibold text-slate-300 flex items-center gap-1.5"
          >
            <MapPin className="w-3.5 h-3.5 text-emerald-400" />
            Target Tatami Mat
          </label>
          <select
            id="coach-qr-mat-select"
            value={selectedMat}
            onChange={(e) => setSelectedMat(e.target.value)}
            className="w-full px-3 py-2 text-xs font-semibold bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-emerald-500"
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
          <div className="p-3 bg-white rounded-2xl border-4 border-emerald-400/70 shadow-lg">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt="Coach Ringside QR" className="w-56 h-56 rounded-xl" />
            ) : (
              <div className="w-56 h-56 flex items-center justify-center text-xs text-slate-400">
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

        {/* CAPABILITIES */}
        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
            <Video className="w-4 h-4 text-emerald-400 mx-auto mb-1" />
            <div className="font-bold text-white text-[11px]">VR Challenge</div>
            <div className="text-[10px] text-slate-400">Live replay alert</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
            <HeartPulse className="w-4 h-4 text-amber-400 mx-auto mb-1" />
            <div className="font-bold text-white text-[11px]">3:00 Medical</div>
            <div className="text-[10px] text-slate-400">Injury clock req</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
            <ShieldAlert className="w-4 h-4 text-rose-400 mx-auto mb-1" />
            <div className="font-bold text-white text-[11px]">Kiken Notice</div>
            <div className="text-[10px] text-slate-400">Withdrawal / note</div>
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
            className="flex-1 py-2.5 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Launch Coach View
          </button>

          <button
            type="button"
            onClick={handleCopy}
            className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors border border-slate-700"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy URL'}
          </button>

          <button
            type="button"
            onClick={handlePrintPoster}
            className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors border border-slate-700"
            title="Print Matside Coach QR Sign"
          >
            <Printer className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
