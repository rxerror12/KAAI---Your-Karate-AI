import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, Crown, ExternalLink, Layers, Tv, X } from 'lucide-react';
import { auth, getActiveCloudTournamentId } from '../lib/firebase';
import {
  loadGrandChampionshipConfig,
  subscribeGrandChampionship,
  type GrandChampionshipConfig,
} from '../utils/grandChampionship';
import { syncBroadcastSponsors } from '../utils/judgeSync';
import { getActiveMatNames } from '../utils/tatamiConfig';
import { normalizeMatNumber } from '../utils/judgeSync';
import { resolveWorkspaceUid } from '../utils/workspaceRoles';
import {
  buildBroadcastOverlayUrl,
  type BroadcastOverlayLayout,
  type BroadcastOverlayTheme,
} from './BroadcastOverlayPage';
import { buildDirectorUrl } from './DirectorSwitcherPage';
import { SponsorManagerModal } from './SponsorManagerModal';
import type { SponsorBugPosition } from './WkfBroadcastStinger';

interface BroadcastOverlayModalProps {
  open: boolean;
  defaultTatami?: string | null;
  onClose: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function BroadcastOverlayModal({
  open,
  defaultTatami,
  onClose,
  onNotify,
}: BroadcastOverlayModalProps) {
  const matOptions = useMemo(() => {
    const names = getActiveMatNames();
    const nums = Array.from(new Set(names.map((n) => normalizeMatNumber(n))));
    return nums.length > 0 ? nums : ['1', '2', '3', '4'];
  }, [open]);

  const ownerUid = resolveWorkspaceUid(auth.currentUser?.uid);
  const tournamentId = getActiveCloudTournamentId();

  const [matNumber, setMatNumber] = useState<string>(() =>
    normalizeMatNumber(defaultTatami || matOptions[0] || '1'),
  );
  const [layout, setLayout] = useState<BroadcastOverlayLayout>('lower-third');
  const [theme, setTheme] = useState<BroadcastOverlayTheme>('obsidian');
  const [showClock, setShowClock] = useState(true);
  const [showQr, setShowQr] = useState(false);
  const [stingers, setStingers] = useState(true);
  const [showSponsors, setShowSponsors] = useState(true);
  const [sponsorBadge, setSponsorBadge] = useState(true);
  const [sponsorPos, setSponsorPos] = useState<SponsorBugPosition>('top-right');
  const [sponsorCycle, setSponsorCycle] = useState(7);
  const [copied, setCopied] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);
  const [sponsorModalOpen, setSponsorModalOpen] = useState(false);
  const [galaConfig, setGalaConfig] = useState<GrandChampionshipConfig>(() =>
    loadGrandChampionshipConfig(tournamentId),
  );

  useEffect(() => {
    if (!open) return;
    setMatNumber(normalizeMatNumber(defaultTatami || matOptions[0] || '1'));
    const latest = loadGrandChampionshipConfig(tournamentId);
    setGalaConfig(latest);
    if (latest.sponsors.length > 0) {
      void syncBroadcastSponsors(ownerUid, tournamentId, latest.sponsors);
    }
    return subscribeGrandChampionship(tournamentId, setGalaConfig);
  }, [open, defaultTatami, matOptions, tournamentId, ownerUid]);

  if (!open) return null;

  const overlayUrl = buildBroadcastOverlayUrl({
    ownerUid,
    tournamentId,
    matNumber,
    layout,
    theme,
    showClock,
    showQr,
    stingers,
    showSponsors,
    sponsorPos,
    sponsorCycle,
    sponsorBadge,
  });
  const directorUrl = buildDirectorUrl({ ownerUid, tournamentId });

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(overlayUrl);
      setCopied(true);
      onNotify(
        matNumber === 'program'
          ? 'Master Program OBS URL copied.'
          : `OBS Overlay URL copied for Tatami ${matNumber}.`,
        'success',
      );
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify('Could not copy automatically. Select the URL field and copy manually.', 'error');
    }
  }

  async function handleCopyAllMats() {
    const lines = matOptions.map((m) => {
      const url = buildBroadcastOverlayUrl({
        ownerUid,
        tournamentId,
        matNumber: m,
        layout,
        theme,
        showClock,
        showQr,
        stingers,
        showSponsors,
        sponsorPos,
        sponsorCycle,
        sponsorBadge,
      });
      return `Tatami ${m}: ${url}`;
    });
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedAll(true);
      onNotify(`Copied all ${matOptions.length} independent Tatami OBS URLs.`, 'success');
      window.setTimeout(() => setCopiedAll(false), 2000);
    } catch {
      onNotify('Could not copy automatically. Open Director Wall to copy individually.', 'error');
    }
  }

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="obs-overlay-modal-title"
      >
        <div className="w-full max-w-xl rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] shadow-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#EEE9E0] dark:border-[#1F232B] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#F5F0E5] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] flex items-center justify-center">
                <Tv className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37]" />
              </div>
              <div>
                <h2
                  id="obs-overlay-modal-title"
                  className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]"
                >
                  OBS / YouTube Live Broadcast Overlay
                </h2>
                <p className="text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
                  Transparent browser source with live scores, stingers &amp; sponsor branding
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close overlay modal"
              className="p-1.5 rounded-lg text-[#716D65] dark:text-[#9CA3AF] hover:bg-[#F1EDE4] dark:hover:bg-[#1C1F26]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 space-y-4 text-xs max-h-[82vh] overflow-y-auto">
            {!ownerUid && (
              <div className="rounded-xl bg-[#C83E35]/10 border border-[#C83E35]/30 px-3.5 py-2.5 text-[#C83E35] dark:text-[#F26B61]">
                Sign in to your cloud workspace first so the overlay URL includes your live tournament ID.
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block font-semibold text-[#27251F] dark:text-[#F3F4F6]">
                  Tatami Mat / Feed
                </label>
                <select
                  value={matNumber}
                  onChange={(e) => setMatNumber(e.target.value)}
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6]"
                >
                  <option value="program">Master Program (Director Switcher)</option>
                  {matOptions.map((m) => (
                    <option key={m} value={m}>
                      Tatami {m}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block font-semibold text-[#27251F] dark:text-[#F3F4F6]">
                  Layout
                </label>
                <select
                  value={layout}
                  onChange={(e) => setLayout(e.target.value as BroadcastOverlayLayout)}
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6]"
                >
                  <option value="lower-third">Lower Third (Full)</option>
                  <option value="corner">Top Corner Card</option>
                  <option value="strip">Minimal Ticker Strip</option>
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-[#27251F] dark:text-[#F3F4F6]">Theme:</span>
                {(['obsidian', 'gold'] as BroadcastOverlayTheme[]).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setTheme(opt)}
                    className={`px-3 py-1 rounded-lg font-semibold capitalize border transition-colors ${
                      theme === opt
                        ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0C0D10]'
                        : 'bg-[#FFFFFF] dark:bg-[#0C0D10] border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB]'
                    }`}
                  >
                    {opt}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#27251F] dark:text-[#E5E7EB]">
                  <input
                    type="checkbox"
                    checked={showClock}
                    onChange={(e) => setShowClock(e.target.checked)}
                    className="rounded border-[#D8D0C2] accent-[#D4AF37]"
                  />
                  Clock
                </label>

                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#27251F] dark:text-[#E5E7EB]">
                  <input
                    type="checkbox"
                    checked={stingers}
                    onChange={(e) => setStingers(e.target.checked)}
                    className="rounded border-[#D8D0C2] accent-[#D4AF37]"
                  />
                  WKF Stingers
                </label>

                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#27251F] dark:text-[#E5E7EB]">
                  <input
                    type="checkbox"
                    checked={showQr}
                    onChange={(e) => setShowQr(e.target.checked)}
                    className="rounded border-[#D8D0C2] accent-[#D4AF37]"
                  />
                  Match QR
                </label>
              </div>
            </div>

            {/* SPONSORS & BROADCAST STINGERS SECTION */}
            <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-[#27251F] dark:text-[#F5F2EB]">
                  <Crown className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37]" />
                  <span>Sponsors &amp; Stinger Branding</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSponsorModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] hover:opacity-95"
                >
                  <Crown className="w-3.5 h-3.5" />
                  Manage Sponsors ({galaConfig.sponsors.length})
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="inline-flex items-center gap-2 cursor-pointer text-[#27251F] dark:text-[#E5E7EB]">
                  <input
                    type="checkbox"
                    checked={showSponsors}
                    onChange={(e) => setShowSponsors(e.target.checked)}
                    className="rounded border-[#D8D0C2] accent-[#D4AF37]"
                  />
                  <span>Show rotating sponsor bug</span>
                </label>

                <label className="inline-flex items-center gap-2 cursor-pointer text-[#27251F] dark:text-[#E5E7EB]">
                  <input
                    type="checkbox"
                    checked={sponsorBadge}
                    onChange={(e) => setSponsorBadge(e.target.checked)}
                    className="rounded border-[#D8D0C2] accent-[#D4AF37]"
                  />
                  <span>&ldquo;Presented By&rdquo; on stingers</span>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-[#716D65] dark:text-[#9CA3AF] mb-1">
                    Sponsor Bug Corner
                  </label>
                  <select
                    value={sponsorPos}
                    onChange={(e) => setSponsorPos(e.target.value as SponsorBugPosition)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6]"
                  >
                    <option value="top-right">Top Right (below QR if ON)</option>
                    <option value="bottom-right">Bottom Right</option>
                    <option value="bottom-left">Bottom Left</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#716D65] dark:text-[#9CA3AF] mb-1">
                    Rotate Every ({sponsorCycle}s)
                  </label>
                  <input
                    type="range"
                    min={4}
                    max={20}
                    step={1}
                    value={sponsorCycle}
                    onChange={(e) => setSponsorCycle(Number(e.target.value))}
                    className="w-full accent-[#D4AF37] mt-1.5"
                  />
                </div>
              </div>
              {galaConfig.sponsors.length === 0 && (
                <p className="text-[11px] text-[#8A692B] dark:text-[#DFBE76]">
                  Tip: Click <strong>Manage Sponsors</strong> above to add partner names, taglines, and logos. They automatically rotate on OBS and fire as full-screen bumpers from the Director Wall.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="block font-semibold text-[#27251F] dark:text-[#F3F4F6]">
                OBS Browser Source URL (1920 × 1080, Transparent)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={overlayUrl}
                  className="flex-1 px-3 py-2 rounded-[10px] font-mono-tabular text-[11px] bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB]"
                />
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] font-bold bg-[#D4AF37] hover:bg-[#E0BD4D] text-[#0C0D10] shrink-0"
                >
                  {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
                  Streaming multiple rings separately?
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyAllMats()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] hover:border-[#D4AF37] text-[#27251F] dark:text-[#F3F4F6]"
                >
                  {copiedAll ? <Check className="w-3 h-3 text-[#10B981]" /> : <Copy className="w-3 h-3 text-[#D4AF37]" />}
                  {copiedAll ? `Copied ${matOptions.length} URLs` : `Copy All ${matOptions.length} Tatami URLs`}
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3 text-[11px] text-[#716D65] dark:text-[#9CA3AF] leading-relaxed space-y-1.5">
              <p>
                In <strong className="text-[#27251F] dark:text-[#F3F4F6]">OBS Studio</strong> or <strong className="text-[#27251F] dark:text-[#F3F4F6]">StreamYard</strong>, add a <strong className="text-[#27251F] dark:text-[#F3F4F6]">Browser Source</strong> at <span className="font-mono-tabular">1920 × 1080</span> and paste this URL. Use <strong className="text-[#27251F] dark:text-[#F3F4F6]">Director Wall</strong> to cut live between mats and fire full-screen <strong>Sponsor Bumpers</strong> on air.
              </p>
              <p className="text-[#8A692B] dark:text-[#DFBE76]">
                <strong>Preview tip:</strong> Hover the top-right corner of the overlay preview and click <strong>Test Anim</strong> to fire IPPON, Waza-Ari, Senshu, Winner, and Sponsor Stinger transitions immediately.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <a
                href={directorUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] font-bold bg-[#0B0E14] border border-[#D4AF37]/60 text-[#F5B800] hover:bg-[#161B26]"
              >
                <Layers className="w-3.5 h-3.5" />
                Open Director Wall
              </a>

              <div className="flex items-center gap-2">
                <a
                  href={overlayUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] font-semibold bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6] hover:border-[#D4AF37]"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Preview
                </a>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-[10px] font-semibold border border-[#D8D0C2] dark:border-[#262A33] text-[#716D65] dark:text-[#9CA3AF] hover:text-[#27251F] dark:hover:text-[#F3F4F6]"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <SponsorManagerModal
        open={sponsorModalOpen}
        config={galaConfig}
        tournamentId={tournamentId}
        onConfigChange={setGalaConfig}
        onClose={() => setSponsorModalOpen(false)}
        onNotify={onNotify}
      />
    </>
  );
}
