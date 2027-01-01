import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Layers,
  QrCode,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tv,
} from 'lucide-react';
import { auth, getActiveCloudTournamentId } from '../lib/firebase';
import { getConfiguredAppBaseUrl } from '../lib/mysqlApi';
import {
  loadGrandChampionshipConfig,
  subscribeGrandChampionship,
} from '../utils/grandChampionship';
import {
  formatMatLabel,
  normalizeMatNumber,
  publishMatBroadcastOverride,
  publishProgramSwitch,
  subscribeActiveMatSession,
  subscribeProgramSwitch,
  triggerSponsorBumper,
  type ActiveMatSessionDoc,
  type BroadcastProgramDoc,
} from '../utils/judgeSync';
import { getActiveMatNames, loadTatamiConfig } from '../utils/tatamiConfig';
import { resolveWorkspaceUid } from '../utils/workspaceRoles';
import {
  buildBroadcastOverlayUrl,
  type BroadcastOverlayLayout,
  type BroadcastOverlayTheme,
} from './BroadcastOverlayPage';
import type { SponsorBugPosition } from './WkfBroadcastStinger';

export function isDirectorMode(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('director') === '1';
}

export function buildDirectorUrl(params?: {
  baseUrl?: string;
  ownerUid?: string;
  tournamentId?: string;
}): string {
  const origin =
    params?.baseUrl?.trim().replace(/\/+$/, '') || getConfiguredAppBaseUrl();
  const owner = params?.ownerUid ?? resolveWorkspaceUid(auth.currentUser?.uid);
  const tournamentId = params?.tournamentId ?? getActiveCloudTournamentId();
  const qs = new URLSearchParams();
  qs.set('director', '1');
  if (owner) qs.set('owner', owner);
  if (tournamentId) qs.set('tournament', tournamentId);
  return origin ? `${origin}/?${qs.toString()}` : `?${qs.toString()}`;
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function computeLiveClockSec(session: ActiveMatSessionDoc | null, nowMs: number): number {
  if (!session) return 0;
  if (!session.isRunning) return Math.max(0, session.remainingSeconds ?? 0);
  if (typeof session.clockEndsAt === 'number') {
    return Math.max(0, Math.ceil((session.clockEndsAt - nowMs) / 1000));
  }
  const base = Math.max(0, session.remainingSeconds ?? 0);
  const elapsed = session.updatedAt ? Math.max(0, Math.floor((nowMs - session.updatedAt) / 1000)) : 0;
  return Math.max(0, base - elapsed);
}

type DirectorMode = 'program' | 'multi';

export function DirectorSwitcherPage() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const ownerUid = params.get('owner') || resolveWorkspaceUid(auth.currentUser?.uid);
  const tournamentId = params.get('tournament') || getActiveCloudTournamentId();

  const matNumbers = useMemo(() => {
    const names = getActiveMatNames(loadTatamiConfig());
    const nums = Array.from(new Set(names.map((n) => normalizeMatNumber(n))));
    return nums.length > 0 ? nums : ['1', '2', '3', '4'];
  }, []);

  const [directorMode, setDirectorMode] = useState<DirectorMode>('multi');
  const [feedLayout, setFeedLayout] = useState<BroadcastOverlayLayout>('lower-third');
  const [feedTheme, setFeedTheme] = useState<BroadcastOverlayTheme>('obsidian');
  const [feedStingers, setFeedStingers] = useState(true);
  const [feedSponsorPos, setFeedSponsorPos] = useState<SponsorBugPosition>('top-right');
  const [feedSponsorCycle, setFeedSponsorCycle] = useState(7);

  const [program, setProgram] = useState<BroadcastProgramDoc>({
    targetMat: matNumbers[0] ?? '1',
    showStreamQr: false,
    showSponsors: true,
    updatedAt: 0,
  });
  const [sessions, setSessions] = useState<Record<string, ActiveMatSessionDoc | null>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [bumperIdx, setBumperIdx] = useState(0);
  const [localSponsors, setLocalSponsors] = useState(
    () => loadGrandChampionshipConfig(tournamentId).sponsors,
  );

  // Force dark control-room backdrop
  useEffect(() => {
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    document.documentElement.style.background = '#0B0E14';
    document.body.style.background = '#0B0E14';
    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
    };
  }, []);

  // Keep sponsors synced from Grand Championship config
  useEffect(() => {
    setLocalSponsors(loadGrandChampionshipConfig(tournamentId).sponsors);
    return subscribeGrandChampionship(tournamentId, (cfg) => {
      setLocalSponsors(cfg.sponsors);
    });
  }, [tournamentId]);

  // Subscribe to current Program & per-Mat override state
  useEffect(() => {
    return subscribeProgramSwitch(ownerUid, tournamentId, setProgram);
  }, [ownerUid, tournamentId]);

  // Subscribe to every active Tatami feed side-by-side
  useEffect(() => {
    const unsubs = matNumbers.map((matNum) =>
      subscribeActiveMatSession(ownerUid, tournamentId, matNum, (doc) => {
        setSessions((prev) => ({ ...prev, [matNum]: doc }));
      }),
    );
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [ownerUid, tournamentId, matNumbers]);

  // Smooth local 250ms clock tick for all running mats
  useEffect(() => {
    const hasRunning = Object.values(sessions).some((s) => Boolean(s?.isRunning));
    if (!hasRunning) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [sessions]);

  function getMatOverlayUrl(matNum: string): string {
    const override = program.matOverrides?.[matNum];
    const qrOn = Boolean(override?.showStreamQr);
    const spOn =
      override?.showSponsors !== undefined
        ? Boolean(override.showSponsors)
        : program.showSponsors !== false;
    return buildBroadcastOverlayUrl({
      ownerUid,
      tournamentId,
      matNumber: matNum,
      layout: feedLayout,
      theme: feedTheme,
      stingers: feedStingers,
      showQr: qrOn,
      showSponsors: spOn,
      sponsorPos: feedSponsorPos,
      sponsorCycle: feedSponsorCycle,
    });
  }

  const masterProgramUrl = buildBroadcastOverlayUrl({
    ownerUid,
    tournamentId,
    matNumber: 'program',
    layout: feedLayout,
    theme: feedTheme,
    stingers: feedStingers,
    showQr: program.showStreamQr,
    showSponsors: program.showSponsors !== false,
    sponsorPos: feedSponsorPos,
    sponsorCycle: feedSponsorCycle,
  });

  function markCopied(key: string) {
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 2000);
  }

  async function handleCopyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      markCopied(key);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleCopyAllStreamUrls() {
    const lines = matNumbers.map((m) => `Tatami ${m}: ${getMatOverlayUrl(m)}`);
    await handleCopyText('all', lines.join('\n'));
  }

  function handleSendToStream(matNum: string) {
    void publishProgramSwitch(ownerUid, tournamentId, matNum, {
      showStreamQr: Boolean(program.showStreamQr),
    });
  }

  function handleToggleQrBug() {
    void publishProgramSwitch(ownerUid, tournamentId, program.targetMat, {
      showStreamQr: !program.showStreamQr,
    });
  }

  const sponsorsOn = program.showSponsors !== false;
  function handleToggleSponsorsGlobal() {
    void publishProgramSwitch(ownerUid, tournamentId, program.targetMat, {
      showSponsors: !sponsorsOn,
    });
  }

  function handleToggleMatQr(matNum: string) {
    const cur = Boolean(program.matOverrides?.[matNum]?.showStreamQr);
    void publishMatBroadcastOverride(ownerUid, tournamentId, matNum, { showStreamQr: !cur });
  }

  function handleToggleMatSponsors(matNum: string) {
    const override = program.matOverrides?.[matNum];
    const cur = override?.showSponsors !== undefined ? Boolean(override.showSponsors) : sponsorsOn;
    void publishMatBroadcastOverride(ownerUid, tournamentId, matNum, { showSponsors: !cur });
  }

  function handleFireSponsorBumper(targetMat?: string) {
    const pool = localSponsors.length > 0 ? localSponsors : program.sponsors ?? [];
    const nextIdx = pool.length > 0 ? bumperIdx % pool.length : 0;
    const sponsorsToInclude = localSponsors.length > 0 ? localSponsors : undefined;
    void triggerSponsorBumper(ownerUid, tournamentId, nextIdx, targetMat, sponsorsToInclude);
    setBumperIdx((i) => i + 1);
    markCopied(targetMat ? `stinger-${targetMat}` : 'stinger-all');
  }

  return (
    <div className="min-h-screen bg-[#0B0E14] text-white flex flex-col">
      {/* DIRECTOR MASTER HEADER */}
      <header className="sticky top-0 z-30 border-b-2 border-white/15 bg-[#0B0E14]/95 backdrop-blur-md px-5 py-3.5">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-[#E10600] border-2 border-white flex items-center justify-center">
              <Tv className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-wkf-display text-lg sm:text-xl font-bold uppercase tracking-[0.14em] text-white">
                  Broadcast Director Wall
                </span>
                <span className="px-2 py-0.5 bg-[#E10600] text-white font-wkf-display text-[11px] font-bold uppercase tracking-[0.18em]">
                  {directorMode === 'multi'
                    ? `${matNumbers.length} INDEPENDENT STREAMS`
                    : `PGM · ${formatMatLabel(program.targetMat)}`}
                </span>
              </div>
              <p className="text-xs text-white/65">
                {directorMode === 'multi'
                  ? 'Run separate live streams for each Tatami simultaneously with per-mat QR, sponsors & stingers.'
                  : 'Monitor all Tatamis live and cut one master OBS Program feed in a single click.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* MODE TOGGLE */}
            <div className="inline-flex border-2 border-white/25 bg-[#141923] p-0.5">
              <button
                type="button"
                onClick={() => setDirectorMode('multi')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-black uppercase tracking-wider transition-colors ${
                  directorMode === 'multi'
                    ? 'bg-[#F5B800] text-[#0B0E14]'
                    : 'text-white/75 hover:text-white'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Multi-Stream ({matNumbers.length})
              </button>
              <button
                type="button"
                onClick={() => setDirectorMode('program')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-black uppercase tracking-wider transition-colors ${
                  directorMode === 'program'
                    ? 'bg-[#F5B800] text-[#0B0E14]'
                    : 'text-white/75 hover:text-white'
                }`}
              >
                <Tv className="w-3.5 h-3.5" />
                Single Program
              </button>
            </div>

            {directorMode === 'program' && (
              <button
                type="button"
                onClick={handleToggleQrBug}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold uppercase tracking-wider border-2 transition-colors ${
                  program.showStreamQr
                    ? 'bg-[#F5B800] border-[#F5B800] text-[#0B0E14]'
                    : 'bg-[#141923] border-white/25 text-white hover:border-[#F5B800]'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" />
                QR {program.showStreamQr ? 'ON' : 'OFF'}
              </button>
            )}

            <button
              type="button"
              onClick={handleToggleSponsorsGlobal}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold uppercase tracking-wider border-2 transition-colors ${
                sponsorsOn
                  ? 'bg-[#141923] border-[#D4AF37] text-[#F5B800]'
                  : 'bg-[#141923] border-white/25 text-white/60 hover:border-[#F5B800]'
              }`}
              title="Default sponsor visibility across all streams"
            >
              <Sparkles className="w-3.5 h-3.5" />
              All Sponsors {sponsorsOn ? 'ON' : 'OFF'}
            </button>

            <button
              type="button"
              onClick={() => handleFireSponsorBumper()}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-black uppercase tracking-wider border-2 transition-colors ${
                copiedKey === 'stinger-all'
                  ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0B0E14]'
                  : 'bg-[#141923] hover:bg-[#1E2534] border-[#D4AF37] text-[#FDE68A]'
              }`}
              title="Fire full-screen sponsor bumper stinger on ALL live streams at once"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {copiedKey === 'stinger-all' ? 'All Fired!' : 'All Stinger'}
            </button>

            {directorMode === 'multi' ? (
              <button
                type="button"
                onClick={() => void handleCopyAllStreamUrls()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-black uppercase tracking-wider bg-[#F5B800] hover:bg-[#FACC15] text-[#0B0E14] transition-colors"
              >
                {copiedKey === 'all' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedKey === 'all' ? `Copied ${matNumbers.length} URLs` : `Copy All ${matNumbers.length} URLs`}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void handleCopyText('program', masterProgramUrl)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold uppercase tracking-wider bg-[#141923] hover:bg-[#1E2534] border-2 border-white/25 text-white transition-colors"
                >
                  {copiedKey === 'program' ? <Check className="w-3.5 h-3.5 text-[#6EE7B7]" /> : <Copy className="w-3.5 h-3.5 text-[#F5B800]" />}
                  {copiedKey === 'program' ? 'Copied' : 'Copy Program URL'}
                </button>
                <a
                  href={masterProgramUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-black uppercase tracking-wider bg-[#F5B800] hover:bg-[#FACC15] text-[#0B0E14] transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Open Program Feed
                </a>
              </>
            )}
          </div>
        </div>

        {/* FEED PRESET BAR (APPLIES TO GENERATED OBS STREAM URLS) */}
        <div className="max-w-7xl mx-auto mt-3 pt-2.5 border-t border-white/10 flex flex-wrap items-center gap-3 text-[11px]">
          <span className="font-wkf-display font-bold uppercase tracking-[0.16em] text-[#F5B800]">
            Stream URL Defaults:
          </span>
          <label className="inline-flex items-center gap-1.5 text-white/75">
            Layout
            <select
              value={feedLayout}
              onChange={(e) => setFeedLayout(e.target.value as BroadcastOverlayLayout)}
              className="px-2 py-1 bg-[#141923] border border-white/20 text-white text-[11px] font-semibold"
            >
              <option value="lower-third">Lower Third</option>
              <option value="corner">Top Corner</option>
              <option value="strip">Ticker Strip</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-white/75">
            Theme
            <select
              value={feedTheme}
              onChange={(e) => setFeedTheme(e.target.value as BroadcastOverlayTheme)}
              className="px-2 py-1 bg-[#141923] border border-white/20 text-white text-[11px] font-semibold"
            >
              <option value="obsidian">Obsidian</option>
              <option value="gold">Gold</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-white/75">
            Sponsor Pos
            <select
              value={feedSponsorPos}
              onChange={(e) => setFeedSponsorPos(e.target.value as SponsorBugPosition)}
              className="px-2 py-1 bg-[#141923] border border-white/20 text-white text-[11px] font-semibold"
            >
              <option value="top-right">Top Right</option>
              <option value="bottom-right">Bottom Right</option>
              <option value="bottom-left">Bottom Left</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 text-white/75">
            Rotate
            <select
              value={feedSponsorCycle}
              onChange={(e) => setFeedSponsorCycle(Number(e.target.value))}
              className="px-2 py-1 bg-[#141923] border border-white/20 text-white text-[11px] font-semibold"
            >
              {[5, 7, 10, 15].map((s) => (
                <option key={s} value={s}>
                  {s}s
                </option>
              ))}
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer text-white/80 font-semibold">
            <input
              type="checkbox"
              checked={feedStingers}
              onChange={(e) => setFeedStingers(e.target.checked)}
              className="accent-[#F5B800]"
            />
            WKF Stingers
          </label>
        </div>
      </header>

      {/* MULTI-TATAMI MONITOR WALL */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-5 sm:p-6">
        {!ownerUid && (
          <div className="mb-5 border-2 border-[#F5B800]/60 bg-[#F5B800]/10 px-4 py-3 text-xs text-[#FDE68A]">
            Running in Local Broadcast Bus mode (same browser). Open from a signed-in tournament or pass <span className="font-mono-tabular">?owner=&lt;uid&gt;&amp;tournament=&lt;id&gt;</span> for cross-device cloud switching.
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {matNumbers.map((matNum) => {
            const session = sessions[matNum] ?? null;
            const isLiveProgram = normalizeMatNumber(program.targetMat) === matNum;
            const isMulti = directorMode === 'multi';
            const matOverride = program.matOverrides?.[matNum];
            const matQrOn = Boolean(matOverride?.showStreamQr);
            const matSponsorsOn =
              matOverride?.showSponsors !== undefined
                ? Boolean(matOverride.showSponsors)
                : sponsorsOn;
            const matUrl = getMatOverlayUrl(matNum);
            const clockSec = computeLiveClockSec(session, nowMs);
            const isAtoshi =
              Boolean(session?.discipline === 'kumite' && session.isRunning && !session.winnerSide) &&
              clockSec > 0 &&
              clockSec <= (session?.atoshiBarakuSeconds ?? 15);
            const isVrReview = session?.videoReview?.status === 'reviewing';
            const isKata = session?.discipline === 'kata';

            return (
              <section
                key={matNum}
                className={`flex flex-col justify-between border-2 transition-all bg-[#11151E] ${
                  isMulti
                    ? session
                      ? 'border-[#D4AF37]/80 shadow-[0_0_24px_rgba(212,175,55,0.16)]'
                      : 'border-white/20 hover:border-white/40'
                    : isLiveProgram
                      ? 'border-[#E10600] shadow-[0_0_32px_rgba(225,6,0,0.3)]'
                      : 'border-white/20 hover:border-white/45'
                }`}
              >
                {/* MONITOR HEADER */}
                <div className="px-4 py-2.5 bg-[#0B0E14] border-b border-white/15 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="font-wkf-display text-base font-bold uppercase tracking-[0.14em] text-[#F5B800]">
                      {isMulti ? `STREAM ${matNum} · ${formatMatLabel(matNum)}` : formatMatLabel(matNum)}
                    </span>
                    {isMulti ? (
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 font-wkf-display text-[10px] font-bold uppercase tracking-[0.16em] ${
                          session
                            ? 'bg-[#10B981]/20 border border-[#10B981]/70 text-[#6EE7B7]'
                            : 'bg-white/10 text-white/55'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            session ? 'bg-[#34D399] animate-pulse' : 'bg-white/40'
                          }`}
                        />
                        {session ? 'FEED ACTIVE' : 'IDLE'}
                      </span>
                    ) : isLiveProgram ? (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-[#E10600] text-white font-wkf-display text-[11px] font-bold uppercase tracking-[0.16em]">
                        <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                        ON AIR · PROGRAM
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 bg-white/10 text-white/60 font-wkf-display text-[10px] font-semibold uppercase tracking-[0.14em]">
                        PREVIEW
                      </span>
                    )}
                    {isVrReview && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-[#F5B800] text-[#0B0E14] font-wkf-display text-[10px] font-bold uppercase tracking-[0.14em]">
                        <RefreshCw className="w-3 h-3 animate-spin" />
                        VR
                      </span>
                    )}
                    {isAtoshi && (
                      <span className="px-2 py-0.5 bg-[#E10600]/25 border border-[#E10600] text-[#FCA5A5] font-wkf-display text-[10px] font-bold uppercase tracking-[0.14em]">
                        ATOSHI
                      </span>
                    )}
                  </div>

                  <span className="text-[11px] font-mono-tabular text-white/65 truncate max-w-[180px]">
                    {session ? `${session.discipline.toUpperCase()} · ${session.divisionName}` : 'No active bout'}
                  </span>
                </div>

                {/* LIVE MATCH MONITOR BODY */}
                <div className="p-4 flex-1 flex flex-col justify-center">
                  {!session ? (
                    <div className="py-8 flex flex-col items-center justify-center text-white/40 gap-2">
                      <Radio className="w-5 h-5" />
                      <span className="text-xs uppercase tracking-widest font-semibold">
                        Standing By — Mat Idle
                      </span>
                    </div>
                  ) : isKata ? (
                    session.mode === 'pool_top4' ? (
                      <div className="flex items-center justify-between gap-4 py-3">
                        <div className="min-w-0">
                          <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-[#F5B800]">
                            Kata Pool · R{session.round}
                          </div>
                          <div className="text-xl font-black text-white truncate mt-0.5">
                            {session.competitorName || session.akaName || 'Competitor'}
                          </div>
                          <div className="text-xs text-white/65 truncate">
                            {session.dojo || 'Independent'}
                          </div>
                        </div>
                        <div className="px-4 py-2 bg-[#0B0E14] border border-[#F5B800]/60 text-right shrink-0">
                          <div className="text-[9px] font-bold uppercase tracking-[0.16em] text-white/60">
                            Total
                          </div>
                          <div className="font-mono-tabular text-3xl font-black text-[#F5B800]">
                            {typeof session.kataTotal === 'number' && session.kataTotal > 0
                              ? session.kataTotal.toFixed(1)
                              : '—'}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 py-3">
                        <div className="p-3 bg-[#E10600]/20 border-l-4 border-[#E10600]">
                          <div className="text-[10px] font-bold text-[#FCA5A5] uppercase">AKA</div>
                          <div className="text-sm font-black text-white truncate">{session.akaName || 'AKA'}</div>
                          <div className="font-mono-tabular text-2xl font-black text-white mt-1">
                            {session.mode === '1v1_flags'
                              ? `${session.akaFlags ?? 0} Flags`
                              : typeof session.akaKataTotal === 'number' && session.akaKataTotal > 0
                                ? session.akaKataTotal.toFixed(1)
                                : '—'}
                          </div>
                        </div>
                        <div className="font-wkf-display text-xs font-bold text-[#F5B800]">VS</div>
                        <div className="p-3 bg-[#0055D4]/20 border-r-4 border-[#0055D4] text-right">
                          <div className="text-[10px] font-bold text-[#93C5FD] uppercase">AO</div>
                          <div className="text-sm font-black text-white truncate">{session.aoName || 'AO'}</div>
                          <div className="font-mono-tabular text-2xl font-black text-white mt-1">
                            {session.mode === '1v1_flags'
                              ? `${session.aoFlags ?? 0} Flags`
                              : typeof session.aoKataTotal === 'number' && session.aoKataTotal > 0
                                ? session.aoKataTotal.toFixed(1)
                                : '—'}
                          </div>
                        </div>
                      </div>
                    )
                  ) : (
                    <div className="grid grid-cols-[1fr_auto_1fr] items-stretch gap-2">
                      {/* AKA */}
                      <div className="p-3 bg-gradient-to-r from-[#E10600]/35 to-transparent border-l-4 border-[#E10600] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-black text-[#FCA5A5] tracking-wider">AKA</span>
                            {session.akaSenshu && (
                              <span className="px-1 bg-[#F5B800] text-[#0B0E14] text-[9px] font-black">S</span>
                            )}
                          </div>
                          <div className="text-base font-black text-white truncate">
                            {session.akaName || 'AKA'}
                          </div>
                          <div className="text-[11px] text-white/60 truncate">
                            {session.akaDojo || ''}
                          </div>
                        </div>
                        <span className="font-mono-tabular text-4xl font-black text-white">
                          {session.akaScore ?? 0}
                        </span>
                      </div>

                      {/* CLOCK */}
                      <div className="px-3.5 py-2 bg-[#0B0E14] border border-white/15 flex flex-col items-center justify-center min-w-[92px]">
                        <span className="text-[9px] font-bold uppercase tracking-widest text-white/55">
                          {session.winnerSide ? 'FINAL' : session.isRunning ? 'LIVE' : 'PAUSED'}
                        </span>
                        <span
                          className={`font-mono-tabular text-2xl font-black mt-0.5 ${
                            isAtoshi
                              ? 'text-[#FCA5A5]'
                              : session.isRunning
                                ? 'text-[#F5B800]'
                                : 'text-white'
                          }`}
                        >
                          {formatClock(clockSec)}
                        </span>
                      </div>

                      {/* AO */}
                      <div className="p-3 bg-gradient-to-l from-[#0055D4]/35 to-transparent border-r-4 border-[#0055D4] flex items-center justify-between gap-2">
                        <span className="font-mono-tabular text-4xl font-black text-white">
                          {session.aoScore ?? 0}
                        </span>
                        <div className="min-w-0 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {session.aoSenshu && (
                              <span className="px-1 bg-[#F5B800] text-[#0B0E14] text-[9px] font-black">S</span>
                            )}
                            <span className="text-[10px] font-black text-[#93C5FD] tracking-wider">AO</span>
                          </div>
                          <div className="text-base font-black text-white truncate">
                            {session.aoName || 'AO'}
                          </div>
                          <div className="text-[11px] text-white/60 truncate">
                            {session.aoDojo || ''}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* PER-TATAMI INDEPENDENT STREAM CONTROLS */}
                <div className="px-4 py-2 bg-[#0B0E14]/80 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleToggleMatQr(matNum)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 font-bold uppercase tracking-wider border transition-colors ${
                        matQrOn
                          ? 'bg-[#F5B800] border-[#F5B800] text-[#0B0E14]'
                          : 'bg-[#141923] border-white/20 text-white/75 hover:border-[#F5B800]'
                      }`}
                      title={`Toggle Match QR only on Tatami ${matNum} stream`}
                    >
                      <QrCode className="w-3 h-3" />
                      QR {matQrOn ? 'ON' : 'OFF'}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleMatSponsors(matNum)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 font-bold uppercase tracking-wider border transition-colors ${
                        matSponsorsOn
                          ? 'bg-[#141923] border-[#D4AF37] text-[#F5B800]'
                          : 'bg-[#141923] border-white/20 text-white/55 hover:border-[#F5B800]'
                      }`}
                      title={`Toggle Sponsor Bug only on Tatami ${matNum} stream`}
                    >
                      <Sparkles className="w-3 h-3" />
                      Sponsors {matSponsorsOn ? 'ON' : 'OFF'}
                    </button>

                    <button
                      type="button"
                      onClick={() => handleFireSponsorBumper(matNum)}
                      className={`inline-flex items-center gap-1 px-2.5 py-1 font-black uppercase tracking-wider border transition-colors ${
                        copiedKey === `stinger-${matNum}`
                          ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0B0E14]'
                          : 'bg-[#141923] border-[#D4AF37]/70 text-[#FDE68A] hover:bg-[#1E2534]'
                      }`}
                      title={`Fire full-screen Sponsor Stinger ONLY on Tatami ${matNum} stream`}
                    >
                      <Sparkles className="w-3 h-3" />
                      {copiedKey === `stinger-${matNum}` ? 'Fired!' : 'Stinger'}
                    </button>
                  </div>

                  <span className="text-[10px] font-mono-tabular text-white/45 hidden sm:inline">
                    ?mat={matNum}
                  </span>
                </div>

                {/* ACTION FOOTER */}
                <div className="px-4 py-3 bg-[#0B0E14] border-t border-white/15 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyText(`mat-${matNum}`, matUrl)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold bg-[#141923] hover:bg-[#1E2534] border border-white/25 text-white transition-colors"
                    >
                      {copiedKey === `mat-${matNum}` ? (
                        <Check className="w-3.5 h-3.5 text-[#6EE7B7]" />
                      ) : (
                        <Copy className="w-3.5 h-3.5 text-[#F5B800]" />
                      )}
                      {copiedKey === `mat-${matNum}` ? 'Copied OBS URL' : 'Copy OBS URL'}
                    </button>

                    <a
                      href={matUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white/75 hover:text-white border border-white/15 hover:border-white/35 transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open Feed
                    </a>
                  </div>

                  {directorMode === 'program' && (
                    <button
                      type="button"
                      onClick={() => handleSendToStream(matNum)}
                      className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-black uppercase tracking-[0.14em] transition-colors ${
                        isLiveProgram
                          ? 'bg-[#E10600] text-white cursor-default'
                          : 'bg-[#F5B800] hover:bg-[#FACC15] text-[#0B0E14]'
                      }`}
                    >
                      <ShieldCheck className="w-4 h-4" />
                      {isLiveProgram ? 'Currently On Program' : 'Send to Stream'}
                    </button>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      </main>
    </div>
  );
}
