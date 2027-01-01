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
import { auth, getActiveCloudTournamentId } from '../lib/firebase';
import { resolveWorkspaceUid } from '../utils/workspaceRoles';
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
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);

  const ownerUid = resolveWorkspaceUid(auth.currentUser?.uid);
  const tournamentId = getActiveCloudTournamentId();

  const effectiveBaseUrl =
    typeof window !== 'undefined'
      ? window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, '')
      : '';

  const targetUrl = (() => {
    const query = new URLSearchParams();
    query.set('companion', '1');
    if (ownerUid) query.set('owner', ownerUid);
    if (tournamentId) query.set('tournament', tournamentId);
    const base = effectiveBaseUrl.replace(/\/+$/, '');
    return base
      ? `${base}/?${query.toString()}#companion=1`
      : getSpectatorCompanionHref(ownerUid, tournamentId);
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-6 space-y-5 shadow-[0_24px_60px_rgba(39,37,31,0.16)] text-center"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between pb-3 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
          <div className="flex items-center gap-2 text-left">
            <Smartphone className="w-5 h-5 text-[#B9954D] dark:text-[#D9B76E]" />
            <div>
              <h3 id="companion-qr-title" className="text-base font-extrabold text-[#27251F] dark:text-[#F5F2EB]">
                Spectator Phone Companion
              </h3>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298]">Scan from mobile camera to follow live</p>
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

        {/* QR IMAGE CONTAINER */}
        <div className="flex flex-col items-center gap-2">
          <div className="p-3 bg-white rounded-2xl border-2 border-[#B9954D]/50 shadow-sm">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt="Spectator Companion QR" className="w-56 h-56 rounded-xl" />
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

        {/* FEATURES LIST */}
        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="p-2.5 rounded-xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D]">
            <MapPin className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E] mx-auto mb-1" />
            <div className="font-bold text-[#27251F] dark:text-[#F5F2EB] text-[11px]">All Tatamis</div>
            <div className="text-[10px] text-[#716D65] dark:text-[#A8A298]">Live scores &amp; ETA</div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D]">
            <Bell className="w-4 h-4 text-[#296D4C] dark:text-[#5AD197] mx-auto mb-1" />
            <div className="font-bold text-[#27251F] dark:text-[#F5F2EB] text-[11px]">Next Alerts</div>
            <div className="text-[10px] text-[#716D65] dark:text-[#A8A298]">2 bouts before mat</div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D]">
            <Flame className="w-4 h-4 text-[#C83E35] dark:text-[#F26B61] mx-auto mb-1" />
            <div className="font-bold text-[#27251F] dark:text-[#F5F2EB] text-[11px]">Crowd Hype</div>
            <div className="text-[10px] text-[#716D65] dark:text-[#A8A298]">Vote on Arena TV</div>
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
            className="flex-1 py-2.5 px-3 rounded-[10px] bg-[#B9954D] hover:bg-[#A7833D] text-white text-xs font-extrabold flex items-center justify-center gap-1.5 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Launch Preview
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
            title="Print Venue Sign Poster"
          >
            <Printer className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
