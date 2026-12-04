import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Bell,
  Check,
  Copy,
  ExternalLink,
  Flame,
  MapPin,
  Printer,
  QrCode,
  Smartphone,
  X,
} from 'lucide-react';
import {
  fetchLanNetworkInfo,
  getStoredQrBaseUrl,
  isLocalLoopbackUrl,
  type LanNetworkInfo,
} from '../utils/athleteStats';
import { getJoinedRemoteServerUrl } from '../utils/serverEndpoint';
import {
  getSpectatorCompanionHref,
  openSpectatorCompanionWindow,
} from './SpectatorCompanionPage';

interface SpectatorCompanionQrModalProps {
  open: boolean;
  onClose: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function SpectatorCompanionQrModal({
  open,
  onClose,
  onNotify,
}: SpectatorCompanionQrModalProps) {
  const [networkInfo, setNetworkInfo] = useState<LanNetworkInfo | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    void fetchLanNetworkInfo().then((info) => {
      setNetworkInfo(info);
    });
  }, [open]);

  const effectiveBaseUrl = (() => {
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
  })();

  const targetUrl = (() => {
    try {
      const u = new URL(effectiveBaseUrl);
      u.searchParams.set('companion', '1');
      u.hash = 'companion=1';
      return u.toString();
    } catch {
      return getSpectatorCompanionHref();
    }
  })();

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
      onNotify('Spectator companion link copied to clipboard.', 'success');
      setTimeout(() => setCopied(false), 2500);
    } catch {
      onNotify('Could not copy link.', 'error');
    }
  }

  function handlePrintPoster() {
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Spectator Phone Companion QR Code</title>
          <style>
            body {
              font-family: system-ui, -apple-system, sans-serif;
              text-align: center;
              padding: 40px;
              color: #0F172A;
            }
            .title {
              font-size: 32px;
              font-weight: 900;
              text-transform: uppercase;
              letter-spacing: 1px;
              margin-bottom: 8px;
            }
            .sub {
              font-size: 18px;
              color: #475569;
              margin-bottom: 30px;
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
              margin-top: 30px;
              font-size: 16px;
              font-weight: 700;
              line-height: 1.8;
              color: #1E293B;
            }
          </style>
        </head>
        <body>
          <div class="title">Scan For Live Tatami Radar</div>
          <div class="sub">Follow Live Scores · Get "Your Athlete Is Next" Alerts · Vote Crowd Hype</div>
          <div class="qr-wrap">
            <img src="${qrDataUrl}" alt="Spectator Companion QR" />
          </div>
          <div class="features">
            ✓ Live Tatami Schedules &amp; Bouts &nbsp;|&nbsp;
            ✓ Track Your Competitors &nbsp;|&nbsp;
            ✓ Live Stadium Cheer Bar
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
      aria-labelledby="companion-qr-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#0B1120] border border-slate-700/80 p-6 space-y-5 shadow-2xl text-center"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2 text-left">
            <Smartphone className="w-5 h-5 text-amber-400" />
            <div>
              <h3 id="companion-qr-title" className="text-base font-extrabold text-white">
                Spectator Phone Companion
              </h3>
              <p className="text-xs text-slate-400">Scan from mobile camera to follow live</p>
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

        {/* QR IMAGE CONTAINER */}
        <div className="flex flex-col items-center gap-2">
          <div className="p-3 bg-white rounded-2xl border-4 border-amber-400/70 shadow-lg">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt="Spectator Companion QR" className="w-56 h-56 rounded-xl" />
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

        {/* FEATURES LIST */}
        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
            <MapPin className="w-4 h-4 text-amber-400 mx-auto mb-1" />
            <div className="font-bold text-white text-[11px]">All Tatamis</div>
            <div className="text-[10px] text-slate-400">Live scores &amp; ETA</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
            <Bell className="w-4 h-4 text-emerald-400 mx-auto mb-1" />
            <div className="font-bold text-white text-[11px]">Next Alerts</div>
            <div className="text-[10px] text-slate-400">2 bouts before mat</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-900 border border-slate-800">
            <Flame className="w-4 h-4 text-rose-400 mx-auto mb-1" />
            <div className="font-bold text-white text-[11px]">Crowd Hype</div>
            <div className="text-[10px] text-slate-400">Vote on Arena TV</div>
          </div>
        </div>

        {/* ACTION BUTTONS */}
        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              openSpectatorCompanionWindow();
              onClose();
            }}
            className="flex-1 py-2.5 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Launch Preview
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
            title="Print Venue Sign Poster"
          >
            <Printer className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
