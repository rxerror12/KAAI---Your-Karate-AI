import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Award, Flag, Play, QrCode, Radio, ShieldAlert, Sparkles, Tv, X } from 'lucide-react';
import { getConfiguredAppBaseUrl } from '../lib/mysqlApi';
import {
  type GalaSponsor,
  loadGrandChampionshipConfig,
  subscribeGrandChampionship,
} from '../utils/grandChampionship';
import {
  calcTrimmedKataTotal,
  formatMatLabel,
  normalizeMatNumber,
  subscribeActiveMatSession,
  subscribeProgramSwitch,
  type ActiveMatSessionDoc,
} from '../utils/judgeSync';
import {
  getWkfStingerDuration,
  type SponsorBugPosition,
  WkfBroadcastStinger,
  WkfMatchIntroOverlay,
  WkfSponsorCornerBug,
  WkfSponsorStinger,
  WkfVideoReviewBug,
  type WkfStingerEvent,
  type WkfStingerKind,
} from './WkfBroadcastStinger';

export type BroadcastOverlayLayout = 'lower-third' | 'corner' | 'strip';
export type BroadcastOverlayTheme = 'obsidian' | 'gold';

export function isBroadcastOverlayMode(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('overlay') === '1';
}

export function buildBroadcastOverlayUrl(params: {
  baseUrl?: string;
  ownerUid: string;
  tournamentId: string;
  matNumber: string | number;
  layout?: BroadcastOverlayLayout;
  theme?: BroadcastOverlayTheme;
  showClock?: boolean;
  showQr?: boolean;
  stingers?: boolean;
  showSponsors?: boolean;
  sponsorPos?: SponsorBugPosition;
  sponsorCycle?: number;
  sponsorBadge?: boolean;
}): string {
  const origin =
    params.baseUrl?.trim().replace(/\/+$/, '') ||
    (typeof window !== 'undefined'
      ? window.location.origin +
        ((import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/').replace(/\/$/, '')
      : '');
  const qs = new URLSearchParams();
  qs.set('overlay', '1');
  if (params.ownerUid) qs.set('owner', params.ownerUid);
  if (params.tournamentId) qs.set('tournament', params.tournamentId);
  const rawMat = String(params.matNumber).trim().toLowerCase();
  qs.set('mat', rawMat === 'program' ? 'program' : normalizeMatNumber(String(params.matNumber)));
  if (params.layout && params.layout !== 'lower-third') qs.set('layout', params.layout);
  if (params.theme && params.theme !== 'obsidian') qs.set('theme', params.theme);
  if (params.showClock === false) qs.set('showClock', '0');
  if (params.showQr) qs.set('qr', '1');
  if (params.stingers === false) qs.set('stingers', '0');
  if (params.showSponsors === false) qs.set('sponsors', '0');
  if (params.sponsorPos && params.sponsorPos !== 'top-right') qs.set('sponsorPos', params.sponsorPos);
  if (params.sponsorCycle && params.sponsorCycle !== 7) qs.set('sponsorCycle', String(params.sponsorCycle));
  if (params.sponsorBadge === false) qs.set('sponsorBadge', '0');
  return origin ? `${origin}/?${qs.toString()}` : `?${qs.toString()}`;
}

interface OverlayCallout {
  id: number;
  side: 'aka' | 'ao';
  kind: 'ippon' | 'wazaari' | 'yuko' | 'score' | 'penalty' | 'senshu';
  title: string;
  subtitle?: string;
}

const PENALTY_CODES = ['C1', 'C2', 'C3', 'HC', 'H'] as const;
const PENALTY_CALLOUTS = ['CHUI 1', 'CHUI 2', 'CHUI 3', 'HANSOKU-CHUI', 'HANSOKU'] as const;

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getScoreCalloutMeta(delta: number): {
  kind: 'ippon' | 'wazaari' | 'yuko' | 'score';
  title: string;
  subtitle: string;
} {
  if (delta >= 3) return { kind: 'ippon', title: 'IPPON', subtitle: `+${delta}` };
  if (delta === 2) return { kind: 'wazaari', title: 'WAZA-ARI', subtitle: '+2' };
  if (delta === 1) return { kind: 'yuko', title: 'YUKO', subtitle: '+1' };
  return { kind: 'score', title: `+${delta}`, subtitle: 'POINT' };
}

function PenaltyCards({ count, side }: { count: number; side: 'aka' | 'ao' }) {
  return (
    <div className="flex items-center gap-1" aria-label={`${side} penalties: ${count}`}>
      {PENALTY_CODES.map((code, idx) => {
        const active = idx < count;
        const isDq = idx === 4;
        const isHc = idx === 3;
        return (
          <span
            key={code}
            className={`px-1 py-0.5 text-[8px] font-black leading-none tracking-tight rounded-[3px] border transition-colors ${
              active
                ? isDq
                  ? 'obs-penalty-pop bg-[#E10600] border-[#FCA5A5] text-white shadow-[0_0_8px_rgba(225,6,0,0.85)]'
                  : isHc
                    ? 'obs-penalty-pop bg-[#F97316] border-[#FDBA74] text-white shadow-[0_0_8px_rgba(249,115,22,0.75)]'
                    : 'obs-penalty-pop bg-[#F5B800] border-[#FDE68A] text-[#0C0D10] shadow-[0_0_8px_rgba(245,184,0,0.7)]'
                : 'bg-white/10 border-white/15 text-white/30'
            }`}
          >
            {code}
          </span>
        );
      })}
    </div>
  );
}

/**
 * Sequential J1 -> J5 Kata Dramatic Reveal hook.
 * When all 5 judge scores lock in (or replay is triggered), flips J1..J5 one by one (~300ms apart),
 * then crosses out Highest/Lowest scores and slams the Final Trimmed Total on step 6.
 */
function useKataDramaticReveal(
  scores: Array<number | null> | undefined,
  identityKey: string,
  manualPulse = 0,
): { revealStep: number; active: boolean } {
  const padded = Array.from({ length: 5 }, (_, i) =>
    scores && typeof scores[i] === 'number' && Number.isFinite(scores[i]) ? scores[i] : null,
  );
  const validCount = padded.filter((v) => v !== null).length;
  const sig = `${identityKey}|${padded.map((v) => (v === null ? 'x' : v.toFixed(1))).join(',')}|${manualPulse}`;
  const lastSigRef = useRef<string>('');
  const [revealStep, setRevealStep] = useState<number>(6);

  useEffect(() => {
    if (validCount < 5) {
      lastSigRef.current = '';
      setRevealStep(0);
      return;
    }
    if (lastSigRef.current === sig) return;
    lastSigRef.current = sig;

    let step = 1;
    setRevealStep(1);
    const id = window.setInterval(() => {
      step += 1;
      setRevealStep(step);
      if (step >= 6) {
        window.clearInterval(id);
      }
    }, 300);

    return () => window.clearInterval(id);
  }, [sig, validCount]);

  return { revealStep, active: validCount >= 5 };
}

function JudgeScoreStrip({
  scores,
  accent,
  compact = false,
  revealStep = 6,
  dramatic = false,
}: {
  scores: Array<number | null> | undefined;
  accent: 'gold' | 'aka' | 'ao';
  compact?: boolean;
  revealStep?: number;
  dramatic?: boolean;
}) {
  const padded: Array<number | null> = Array.from({ length: 5 }, (_, i) =>
    scores && typeof scores[i] === 'number' ? scores[i] : null,
  );
  const { droppedIndices } = calcTrimmedKataTotal(padded);
  const hasAny = padded.some((v) => v !== null);
  if (!hasAny) return null;

  const validNums = padded.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v !== null);
  let minIdx = -1;
  let maxIdx = -1;
  if (validNums.length >= 3) {
    const sorted = [...validNums].sort((a, b) => a.v - b.v || a.i - b.i);
    minIdx = sorted[0].i;
    maxIdx = sorted[sorted.length - 1].i;
  }

  const activeColor =
    accent === 'aka'
      ? 'border-[#FCA5A5]/60 bg-[#7F1D1D]/70 text-white'
      : accent === 'ao'
        ? 'border-[#93C5FD]/60 bg-[#1E3A8A]/70 text-white'
        : 'border-[#F5B800]/75 bg-[#2A220F]/85 text-[#FDE68A]';

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      {padded.map((val, idx) => {
        const isRevealed = !dramatic || revealStep >= idx + 1;
        const showDrops = !dramatic || revealStep >= 6;
        const dropped = showDrops && droppedIndices.has(idx);
        const dropTag = idx === maxIdx ? 'HIGH' : idx === minIdx ? 'LOW' : 'DROP';

        return (
          <div
            key={`${idx}-${val ?? 'x'}-${isRevealed ? 'rev' : 'hid'}-${dropped ? 'drop' : 'keep'}`}
            className={`${
              isRevealed && val !== null
                ? dropped
                  ? 'obs-kata-drop'
                  : dramatic
                    ? 'obs-kata-flip'
                    : 'obs-digit-roll'
                : ''
            } relative flex flex-col items-center justify-center border ${
              compact ? 'min-w-[38px] px-1.5 py-0.5' : 'min-w-[50px] px-2.5 py-1'
            } ${
              val === null || !isRevealed
                ? 'border-white/15 bg-white/5 text-white/25'
                : dropped
                  ? 'border-[#EF4444]/40 bg-black/75 text-white/40 line-through'
                  : activeColor
            }`}
            style={{ borderRadius: 0 }}
          >
            <span className="text-[7px] font-bold uppercase tracking-wider opacity-75 leading-none">
              J{idx + 1}
            </span>
            <span className={`font-mono-tabular font-black leading-tight ${compact ? 'text-[11px]' : 'text-xs'}`}>
              {val !== null && isRevealed ? val.toFixed(1) : '—'}
            </span>
            {dropped && val !== null && (
              <span className="mt-0.5 px-1 bg-[#E10600]/85 text-[7px] font-black uppercase tracking-wider text-white leading-tight">
                {dropTag}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function CalloutBanner({ callout }: { callout: OverlayCallout }) {
  const palette =
    callout.kind === 'ippon'
      ? 'bg-gradient-to-r from-[#D4AF37] via-[#FDE047] to-[#D4AF37] text-[#0C0D10] border-white/80 shadow-[0_0_28px_rgba(250,204,21,0.75)]'
      : callout.kind === 'senshu'
        ? 'bg-gradient-to-r from-[#B45309] via-[#F59E0B] to-[#B45309] text-white border-[#FDE68A]/80 shadow-[0_0_24px_rgba(245,158,11,0.65)]'
        : callout.kind === 'penalty'
          ? 'bg-[#1F1212]/95 text-[#FCA5A5] border-[#EF4444]/85 shadow-[0_0_24px_rgba(239,68,68,0.6)]'
          : callout.side === 'aka'
            ? 'bg-gradient-to-r from-[#991B1B] via-[#DC2626] to-[#991B1B] text-white border-[#FCA5A5]/80 shadow-[0_0_24px_rgba(220,38,38,0.65)]'
            : 'bg-gradient-to-r from-[#1E3A8A] via-[#2563EB] to-[#1E3A8A] text-white border-[#93C5FD]/80 shadow-[0_0_24px_rgba(37,99,235,0.65)]';

  return (
    <div
      key={callout.id}
      className={`obs-callout-burst relative overflow-hidden inline-flex items-center gap-2 rounded-lg border px-3.5 py-1 text-xs font-black uppercase tracking-[0.18em] ${palette}`}
    >
      <span className="pointer-events-none absolute inset-y-0 w-1/3 bg-white/30 obs-shimmer" aria-hidden="true" />
      <span className="relative">{callout.title}</span>
      {callout.subtitle && (
        <span className="relative font-mono-tabular opacity-90">{callout.subtitle}</span>
      )}
    </div>
  );
}

function makeDemoKumiteSession(matNumber: string): ActiveMatSessionDoc {
  return {
    discipline: 'kumite',
    mode: 'kumite',
    divisionId: 'demo-div',
    divisionName: 'Senior Male -67 kg · Final',
    boutId: 'demo-kumite-1',
    competitorId: null,
    competitorName: 'Aarav Rao vs Kenji Sato',
    dojo: '',
    akaName: 'Aarav Rao',
    aoName: 'Kenji Sato',
    akaDojo: 'KAAI Hombu',
    aoDojo: 'Rising Sun Dojo',
    akaScore: 2,
    aoScore: 1,
    akaPenalties: 0,
    aoPenalties: 1,
    akaSenshu: true,
    aoSenshu: false,
    remainingSeconds: 65,
    durationSeconds: 180,
    clockEndsAt: Date.now() + 65_000,
    atoshiBarakuSeconds: 15,
    pointGap: 8,
    isRunning: true,
    winnerSide: null,
    winnerName: '',
    winReason: '',
    round: 1,
    matNumber,
    status: 'scoring',
    updatedAt: Date.now(),
    taleOfTheTape: null,
  };
}

export function BroadcastOverlayPage() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const ownerUid = params.get('owner') ?? '';
  const tournamentId = params.get('tournament') ?? 'default';
  const rawMatParam = (params.get('mat') ?? '1').trim().toLowerCase();
  const isProgramMode = rawMatParam === 'program';
  const fixedMatNumber = isProgramMode ? '1' : normalizeMatNumber(rawMatParam);
  const initialLayout = (params.get('layout') as BroadcastOverlayLayout) || 'lower-third';
  const initialTheme = (params.get('theme') as BroadcastOverlayTheme) || 'obsidian';
  const showClock = params.get('showClock') !== '0';
  const initialStingers = params.get('stingers') !== '0';
  const initialSponsorPosRaw = params.get('sponsorPos');
  const sponsorPos: SponsorBugPosition =
    initialSponsorPosRaw === 'bottom-right' || initialSponsorPosRaw === 'bottom-left'
      ? initialSponsorPosRaw
      : 'top-right';
  const initialSponsorCycle = Math.max(
    3,
    Math.min(30, Number(params.get('sponsorCycle')) || 7),
  );
  const sponsorBadgeEnabled = params.get('sponsorBadge') !== '0';

  const [programTargetMat, setProgramTargetMat] = useState<string>('1');
  const [programShowQr, setProgramShowQr] = useState<boolean>(false);
  const [programShowSponsors, setProgramShowSponsors] = useState<boolean>(true);
  const [programSponsors, setProgramSponsors] = useState<GalaSponsor[] | null>(null);
  const [programSponsorCycle, setProgramSponsorCycle] = useState<number>(initialSponsorCycle);
  const [matQrRemote, setMatQrRemote] = useState<boolean | null>(null);
  const [matSponsorsRemote, setMatSponsorsRemote] = useState<boolean | null>(null);
  const [localSponsors, setLocalSponsors] = useState<GalaSponsor[]>(
    () => loadGrandChampionshipConfig(tournamentId).sponsors,
  );
  const [sponsorOverride, setSponsorOverride] = useState<boolean | null>(() =>
    params.get('sponsors') === '1' ? true : params.get('sponsors') === '0' ? false : null,
  );
  const [activeSponsorIdx, setActiveSponsorIdx] = useState(0);
  const [sponsorBumper, setSponsorBumper] = useState<{ id: number; sponsor: GalaSponsor } | null>(null);
  const sponsorBumpTimerRef = useRef<number | null>(null);
  const lastBumpAtRef = useRef<number | null>(null);
  const lastMatBumpAtRef = useRef<number | null>(null);
  const [qrOverride, setQrOverride] = useState<boolean | null>(() =>
    params.get('qr') === '1' ? true : params.get('qr') === '0' ? false : null,
  );
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const matNumber = isProgramMode ? programTargetMat : fixedMatNumber;
  const showQrBug =
    qrOverride !== null
      ? qrOverride
      : isProgramMode
        ? programShowQr
        : matQrRemote ?? false;
  const sponsors = useMemo<GalaSponsor[]>(
    () => (localSponsors.length > 0 ? localSponsors : programSponsors ?? []),
    [localSponsors, programSponsors],
  );
  const showSponsorsBug =
    (sponsorOverride !== null
      ? sponsorOverride
      : matSponsorsRemote !== null
        ? matSponsorsRemote
        : programShowSponsors) && sponsors.length > 0;
  const effectiveSponsorCycleSec = Math.max(3, Math.min(30, programSponsorCycle || initialSponsorCycle));
  const activeSponsor =
    sponsors.length > 0 ? sponsors[activeSponsorIdx % sponsors.length] : null;

  const [layout, setLayout] = useState<BroadcastOverlayLayout>(
    initialLayout === 'corner' || initialLayout === 'strip' ? initialLayout : 'lower-third',
  );
  const [theme, setTheme] = useState<BroadcastOverlayTheme>(
    initialTheme === 'gold' ? 'gold' : 'obsidian',
  );
  const [stingersEnabled, setStingersEnabled] = useState<boolean>(initialStingers);
  const [liveSession, setLiveSession] = useState<ActiveMatSessionDoc | null>(null);
  const [demoSession, setDemoSession] = useState<ActiveMatSessionDoc | null>(null);
  const [linkSource, setLinkSource] = useState<'none' | 'local' | 'cloud'>('none');
  const [cloudErrorKind, setCloudErrorKind] = useState<'none' | 'quota' | 'permission' | 'error'>('none');
  const [liveClockSec, setLiveClockSec] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [demoBarOpen, setDemoBarOpen] = useState(false);
  const [kataRevealPulse, setKataRevealPulse] = useState(0);

  // Animation states triggered by real score/penalty/senshu deltas
  const [akaCallout, setAkaCallout] = useState<OverlayCallout | null>(null);
  const [aoCallout, setAoCallout] = useState<OverlayCallout | null>(null);
  const [akaFlashKey, setAkaFlashKey] = useState(0);
  const [aoFlashKey, setAoFlashKey] = useState(0);
  const [akaScoreKey, setAkaScoreKey] = useState(0);
  const [aoScoreKey, setAoScoreKey] = useState(0);
  const [stinger, setStinger] = useState<WkfStingerEvent | null>(null);

  const prevSnapshotRef = useRef<{
    boutKey: string;
    akaScore: number;
    aoScore: number;
    akaPenalties: number;
    aoPenalties: number;
    akaSenshu: boolean;
    aoSenshu: boolean;
  } | null>(null);
  const prevWinnerRef = useRef<{
    boutKey: string;
    winnerSide: 'aka' | 'ao' | null;
  } | null>(null);
  const prevReviewRef = useRef<{
    boutKey: string;
    requestedAt: number;
    status: string;
  } | null>(null);
  const calloutSeqRef = useRef(0);
  const akaTimerRef = useRef<number | null>(null);
  const aoTimerRef = useRef<number | null>(null);
  const stingerTimerRef = useRef<number | null>(null);
  const stingerDelayTimerRef = useRef<number | null>(null);
  const hansokuJustFiredRef = useRef<number>(0);

  const session = demoSession ?? liveSession;

  // Force 100% transparent document background for OBS Studio / StreamYard Browser Source
  useEffect(() => {
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
    };
  }, []);

  // Keep local sponsor list updated live (same browser)
  useEffect(() => {
    setLocalSponsors(loadGrandChampionshipConfig(tournamentId).sponsors);
    return subscribeGrandChampionship(tournamentId, (cfg) => {
      setLocalSponsors(cfg.sponsors);
    });
  }, [tournamentId]);

  const fireSponsorBumper = (sponsorOverrideItem?: GalaSponsor | null) => {
    const chosen = sponsorOverrideItem ?? activeSponsor ?? {
      id: 'demo-sp',
      name: 'Championship Partner',
      tagline: 'Official Tournament Sponsor',
      accentColor: '#F5B800',
    };
    const id = ++calloutSeqRef.current;
    setSponsorBumper({ id, sponsor: chosen });
    if (sponsorBumpTimerRef.current) window.clearTimeout(sponsorBumpTimerRef.current);
    sponsorBumpTimerRef.current = window.setTimeout(() => {
      setSponsorBumper((cur) => (cur?.id === id ? null : cur));
    }, 3260);
  };

  // Subscribe to Broadcast Program channel for mat switching, cross-device sponsors, per-mat overrides & sponsor bumpers
  useEffect(() => {
    return subscribeProgramSwitch(ownerUid, tournamentId, (prog) => {
      if (isProgramMode) {
        setProgramTargetMat(normalizeMatNumber(prog.targetMat));
        setProgramShowQr(Boolean(prog.showStreamQr));
      }
      if (prog.showSponsors !== undefined) setProgramShowSponsors(Boolean(prog.showSponsors));
      if (Array.isArray(prog.sponsors)) setProgramSponsors(prog.sponsors);
      if (typeof prog.sponsorCycleSeconds === 'number' && !params.get('sponsorCycle')) {
        setProgramSponsorCycle(prog.sponsorCycleSeconds);
      }

      const activeKey = isProgramMode ? normalizeMatNumber(prog.targetMat) : fixedMatNumber;
      const matCfg = prog.matOverrides?.[activeKey];
      if (!isProgramMode) {
        setMatQrRemote(matCfg?.showStreamQr !== undefined ? Boolean(matCfg.showStreamQr) : null);
        setMatSponsorsRemote(matCfg?.showSponsors !== undefined ? Boolean(matCfg.showSponsors) : null);
      } else {
        setMatQrRemote(null);
        setMatSponsorsRemote(matCfg?.showSponsors !== undefined ? Boolean(matCfg.showSponsors) : null);
      }

      const pool =
        (Array.isArray(prog.sponsors) && prog.sponsors.length > 0 ? prog.sponsors : null) ??
        loadGrandChampionshipConfig(tournamentId).sponsors;

      // Global & per-mat bumpers — ignore the initial empty placeholder (updatedAt: 0)
      if (prog.updatedAt > 0) {
        const globalBumpAt = Number(prog.sponsorBumpAt || 0);
        if (lastBumpAtRef.current === null) {
          lastBumpAtRef.current = globalBumpAt;
        } else if (globalBumpAt > 0 && globalBumpAt !== lastBumpAtRef.current) {
          lastBumpAtRef.current = globalBumpAt;
          const idx = typeof prog.sponsorBumpIndex === 'number' ? prog.sponsorBumpIndex : 0;
          fireSponsorBumper(pool.length > 0 ? pool[idx % pool.length] : null);
        }

        const matBumpAt = Number(matCfg?.sponsorBumpAt || 0);
        if (lastMatBumpAtRef.current === null) {
          lastMatBumpAtRef.current = matBumpAt;
        } else if (matBumpAt > 0 && matBumpAt !== lastMatBumpAtRef.current) {
          lastMatBumpAtRef.current = matBumpAt;
          const idx = typeof matCfg?.sponsorBumpIndex === 'number' ? matCfg.sponsorBumpIndex : 0;
          fireSponsorBumper(pool.length > 0 ? pool[idx % pool.length] : null);
        }
      }
    });
  }, [isProgramMode, fixedMatNumber, ownerUid, tournamentId, params]);

  // Rotate active sponsor automatically
  useEffect(() => {
    if (sponsors.length <= 1) return;
    const id = window.setInterval(() => {
      setActiveSponsorIdx((idx) => (idx + 1) % sponsors.length);
    }, effectiveSponsorCycleSec * 1000);
    return () => window.clearInterval(id);
  }, [sponsors.length, effectiveSponsorCycleSec]);

  // Generate optional Match QR code pointing directly to live mobile spectator view for this mat
  const spectatorUrl = useMemo(() => {
    if (typeof window === 'undefined') return '';
    try {
      const base = getConfiguredAppBaseUrl() || window.location.origin;
      const u = new URL(base.endsWith('/') ? base : `${base}/`);
      u.searchParams.set('companion', '1');
      if (ownerUid) u.searchParams.set('owner', ownerUid);
      if (tournamentId) u.searchParams.set('tournament', tournamentId);
      if (matNumber) u.searchParams.set('mat', matNumber);
      u.hash = 'companion=1';
      return u.toString();
    } catch {
      return '';
    }
  }, [ownerUid, tournamentId, matNumber]);

  useEffect(() => {
    if (!showQrBug || !spectatorUrl) {
      setQrDataUrl('');
      return;
    }
    QRCode.toDataURL(spectatorUrl, {
      width: 240,
      margin: 1,
      color: { dark: '#0B0E14', light: '#FFFFFF' },
      errorCorrectionLevel: 'M',
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => {});
  }, [showQrBug, spectatorUrl]);

  // Dual-transport subscription: instant local BroadcastChannel/localStorage + Firestore cloud
  useEffect(() => {
    setLiveSession(null);
    const unsub = subscribeActiveMatSession(
      ownerUid,
      tournamentId,
      matNumber,
      (next) => {
        setLiveSession(next);
        if (next && typeof next.remainingSeconds === 'number') {
          if (next.isRunning && typeof next.clockEndsAt === 'number') {
            setLiveClockSec(Math.max(0, Math.ceil((next.clockEndsAt - Date.now()) / 1000)));
          } else {
            setLiveClockSec(Math.max(0, next.remainingSeconds));
          }
        }
      },
      (err) => {
        const msg = err.message.toLowerCase();
        const code = (err as { code?: string }).code ?? '';
        if (code === 'resource-exhausted' || msg.includes('quota')) {
          setCloudErrorKind('quota');
        } else if (code === 'permission-denied' || msg.includes('permission')) {
          setCloudErrorKind('permission');
        } else {
          setCloudErrorKind('error');
        }
      },
      (meta) => {
        setLinkSource(meta.source);
        if (meta.source === 'cloud') setCloudErrorKind('none');
      },
    );
    return () => unsub();
  }, [ownerUid, tournamentId, matNumber]);

  // Smooth live countdown synced from clockEndsAt (sub-second accurate) or remainingSeconds + updatedAt
  useEffect(() => {
    if (!session) return;
    if (typeof session.remainingSeconds === 'number' && !session.isRunning) {
      setLiveClockSec(Math.max(0, session.remainingSeconds));
      return;
    }
    if (session.discipline !== 'kumite' || !session.isRunning) return;
    const baseSec = Math.max(0, session.remainingSeconds ?? 0);
    const baseTs = session.updatedAt || Date.now();
    const endsAt = typeof session.clockEndsAt === 'number' ? session.clockEndsAt : null;
    const tick = () => {
      if (endsAt !== null) {
        const left = Math.ceil((endsAt - Date.now()) / 1000);
        setLiveClockSec(Math.max(0, Math.min(baseSec, left)));
      } else {
        const elapsed = Math.max(0, Math.floor((Date.now() - baseTs) / 1000));
        setLiveClockSec(Math.max(0, baseSec - elapsed));
      }
    };
    tick();
    const id = window.setInterval(tick, 200);
    return () => window.clearInterval(id);
  }, [
    session?.isRunning,
    session?.remainingSeconds,
    session?.clockEndsAt,
    session?.updatedAt,
    session?.discipline,
    session?.boutId,
  ]);

  const fireStinger = (
    side: 'aka' | 'ao',
    kind: WkfStingerKind,
    title: string,
    subtitle?: string,
    fighterName?: string,
    extra?: { points?: number; penaltyLevel?: number; fighterDojo?: string },
  ) => {
    if (!stingersEnabled) return;
    const id = ++calloutSeqRef.current;
    const duration = getWkfStingerDuration(kind);
    if (stingerDelayTimerRef.current) {
      window.clearTimeout(stingerDelayTimerRef.current);
      stingerDelayTimerRef.current = null;
    }
    setStinger({
      id,
      side,
      kind,
      title,
      subtitle,
      fighterName,
      fighterDojo: extra?.fighterDojo,
      points: extra?.points,
      penaltyLevel: extra?.penaltyLevel,
    });
    if (stingerTimerRef.current) window.clearTimeout(stingerTimerRef.current);
    stingerTimerRef.current = window.setTimeout(() => {
      setStinger((cur) => (cur?.id === id ? null : cur));
    }, duration + 60);
  };

  const fireCallout = (
    side: 'aka' | 'ao',
    kind: OverlayCallout['kind'],
    title: string,
    subtitle?: string,
    fighterName?: string,
    extra?: { points?: number; penaltyLevel?: number; fighterDojo?: string },
  ) => {
    const id = ++calloutSeqRef.current;
    const payload: OverlayCallout = { id, side, kind, title, subtitle };
    if (side === 'aka') {
      setAkaCallout(payload);
      if (akaTimerRef.current) window.clearTimeout(akaTimerRef.current);
      akaTimerRef.current = window.setTimeout(() => {
        setAkaCallout((cur) => (cur?.id === id ? null : cur));
      }, 2200);
    } else {
      setAoCallout(payload);
      if (aoTimerRef.current) window.clearTimeout(aoTimerRef.current);
      aoTimerRef.current = window.setTimeout(() => {
        setAoCallout((cur) => (cur?.id === id ? null : cur));
      }, 2200);
    }
    fireStinger(side, kind, title, subtitle, fighterName, extra);
  };

  // Detect live deltas for scoring bursts, penalty escalation, and senshu activation
  useEffect(() => {
    if (!session || session.discipline !== 'kumite') {
      prevSnapshotRef.current = null;
      return;
    }
    const boutKey = `${session.divisionId}:${session.boutId ?? ''}:${session.akaName}:${session.aoName}`;
    const curr = {
      boutKey,
      akaScore: session.akaScore ?? 0,
      aoScore: session.aoScore ?? 0,
      akaPenalties: session.akaPenalties ?? 0,
      aoPenalties: session.aoPenalties ?? 0,
      akaSenshu: Boolean(session.akaSenshu),
      aoSenshu: Boolean(session.aoSenshu),
    };
    const prev = prevSnapshotRef.current;
    prevSnapshotRef.current = curr;

    if (!prev || prev.boutKey !== curr.boutKey) {
      setAkaCallout(null);
      setAoCallout(null);
      setStinger(null);
      hansokuJustFiredRef.current = 0;
      if (stingerDelayTimerRef.current) {
        window.clearTimeout(stingerDelayTimerRef.current);
        stingerDelayTimerRef.current = null;
      }
      return;
    }

    const akaName = session.akaName || 'AKA';
    const aoName = session.aoName || 'AO';
    const akaDojo = session.akaDojo || session.dojo || '';
    const aoDojo = session.aoDojo || session.dojo || '';

    if (curr.akaScore !== prev.akaScore) {
      setAkaScoreKey((k) => k + 1);
      if (curr.akaScore > prev.akaScore) {
        const delta = curr.akaScore - prev.akaScore;
        const meta = getScoreCalloutMeta(delta);
        setAkaFlashKey((k) => k + 1);
        fireCallout('aka', meta.kind, meta.title, delta === 1 ? '1 POINT' : `${delta} POINTS`, akaName, { points: delta, fighterDojo: akaDojo });
      }
    }
    if (curr.aoScore !== prev.aoScore) {
      setAoScoreKey((k) => k + 1);
      if (curr.aoScore > prev.aoScore) {
        const delta = curr.aoScore - prev.aoScore;
        const meta = getScoreCalloutMeta(delta);
        setAoFlashKey((k) => k + 1);
        fireCallout('ao', meta.kind, meta.title, delta === 1 ? '1 POINT' : `${delta} POINTS`, aoName, { points: delta, fighterDojo: aoDojo });
      }
    }
    if (curr.akaPenalties > prev.akaPenalties) {
      const level = curr.akaPenalties;
      const label = PENALTY_CALLOUTS[Math.min(level - 1, PENALTY_CALLOUTS.length - 1)];
      const tag = level >= 5 ? 'DISQUALIFICATION' : level === 4 ? 'FINAL WARNING' : `WARNING ${level}`;
      if (level >= 5) hansokuJustFiredRef.current = Date.now();
      fireCallout('aka', 'penalty', label, tag, akaName, { penaltyLevel: level, fighterDojo: akaDojo });
    }
    if (curr.aoPenalties > prev.aoPenalties) {
      const level = curr.aoPenalties;
      const label = PENALTY_CALLOUTS[Math.min(level - 1, PENALTY_CALLOUTS.length - 1)];
      const tag = level >= 5 ? 'DISQUALIFICATION' : level === 4 ? 'FINAL WARNING' : `WARNING ${level}`;
      if (level >= 5) hansokuJustFiredRef.current = Date.now();
      fireCallout('ao', 'penalty', label, tag, aoName, { penaltyLevel: level, fighterDojo: aoDojo });
    }
    if (curr.akaSenshu && !prev.akaSenshu) {
      fireCallout('aka', 'senshu', 'SENSHU', 'FIRST POINT ADVANTAGE', akaName, { fighterDojo: akaDojo });
    }
    if (curr.aoSenshu && !prev.aoSenshu) {
      fireCallout('ao', 'senshu', 'SENSHU', 'FIRST POINT ADVANTAGE', aoName, { fighterDojo: aoDojo });
    }
  }, [
    session?.discipline,
    session?.divisionId,
    session?.boutId,
    session?.akaName,
    session?.aoName,
    session?.akaScore,
    session?.aoScore,
    session?.akaPenalties,
    session?.aoPenalties,
    session?.akaSenshu,
    session?.aoSenshu,
    stingersEnabled,
  ]);

  // Trigger dramatic WKF Winner stinger when a bout finishes (Kumite or Kata 1v1)
  useEffect(() => {
    if (!session) {
      prevWinnerRef.current = null;
      return;
    }
    const boutKey = `${session.discipline}:${session.divisionId}:${session.boutId ?? ''}:${session.akaName}:${session.aoName}`;
    const currWinner = session.winnerSide ?? null;
    const prev = prevWinnerRef.current;
    prevWinnerRef.current = { boutKey, winnerSide: currWinner };

    if (!currWinner) return;
    if (prev && prev.boutKey === boutKey && prev.winnerSide === currWinner) return;

    const name =
      session.winnerName ||
      (currWinner === 'aka' ? session.akaName || 'AKA' : session.aoName || 'AO');
    const winDojo =
      (currWinner === 'aka' ? session.akaDojo : session.aoDojo) || session.dojo || '';

    // When Hansoku (level 5) triggers a simultaneous win, let HANSOKU play first then KACHI.
    const elapsedSinceHansoku = Date.now() - hansokuJustFiredRef.current;
    if (elapsedSinceHansoku < 400 && stingersEnabled) {
      const delayMs = getWkfStingerDuration('penalty') + 100;
      if (stingerDelayTimerRef.current) window.clearTimeout(stingerDelayTimerRef.current);
      stingerDelayTimerRef.current = window.setTimeout(() => {
        stingerDelayTimerRef.current = null;
        fireStinger(currWinner, 'winner', 'KACHI', session.winReason || 'OFFICIAL WINNER', name, { fighterDojo: winDojo });
      }, delayMs);
    } else {
      fireStinger(currWinner, 'winner', 'KACHI', session.winReason || 'OFFICIAL WINNER', name, { fighterDojo: winDojo });
    }
  }, [
    session?.discipline,
    session?.divisionId,
    session?.boutId,
    session?.akaName,
    session?.aoName,
    session?.winnerSide,
    session?.winnerName,
    session?.winReason,
    stingersEnabled,
  ]);

  // Trigger WKF Video Review decision stingers ('CONFIRMED' / 'OVERTURNED') on resolution
  useEffect(() => {
    const vr = session?.videoReview;
    if (!session || !vr) {
      prevReviewRef.current = null;
      return;
    }
    const boutKey = `${session.divisionId}:${session.boutId ?? ''}:${session.akaName}:${session.aoName}`;
    const prev = prevReviewRef.current;
    prevReviewRef.current = {
      boutKey,
      requestedAt: vr.requestedAt,
      status: vr.status,
    };

    if (vr.status === 'reviewing') return;
    if (
      prev &&
      prev.boutKey === boutKey &&
      prev.requestedAt === vr.requestedAt &&
      prev.status === vr.status
    ) {
      return;
    }
    const fighterName = vr.side === 'aka' ? session.akaName || 'AKA' : session.aoName || 'AO';
    const fighterDojo = (vr.side === 'aka' ? session.akaDojo : session.aoDojo) || session.dojo || '';
    if (vr.status === 'upheld') {
      fireStinger(vr.side, 'vr_upheld', 'CONFIRMED', 'POINT UPHELD', fighterName, { fighterDojo });
    } else if (vr.status === 'rejected') {
      fireStinger(vr.side, 'vr_rejected', 'OVERTURNED', 'CHALLENGE REJECTED', fighterName, { fighterDojo });
    }
  }, [
    session?.divisionId,
    session?.boutId,
    session?.akaName,
    session?.aoName,
    session?.akaDojo,
    session?.aoDojo,
    session?.dojo,
    session?.videoReview?.side,
    session?.videoReview?.status,
    session?.videoReview?.requestedAt,
    stingersEnabled,
  ]);

  // Auto-expire Match Intro (walkout) client-side even when no extra Firestore write runs
  useEffect(() => {
    const wk = session?.walkout;
    if (!wk?.active) return;
    setNowMs(Date.now());
    const expiresAt = (wk.triggeredAt || Date.now()) + (wk.durationMs || 4500);
    const delay = Math.max(0, expiresAt - Date.now());
    const id = window.setTimeout(() => setNowMs(Date.now() + 20), delay + 30);
    return () => window.clearTimeout(id);
  }, [session?.walkout?.active, session?.walkout?.triggeredAt, session?.walkout?.durationMs]);

  useEffect(() => {
    return () => {
      if (akaTimerRef.current) window.clearTimeout(akaTimerRef.current);
      if (aoTimerRef.current) window.clearTimeout(aoTimerRef.current);
      if (stingerTimerRef.current) window.clearTimeout(stingerTimerRef.current);
      if (stingerDelayTimerRef.current) window.clearTimeout(stingerDelayTimerRef.current);
      if (sponsorBumpTimerRef.current) window.clearTimeout(sponsorBumpTimerRef.current);
    };
  }, []);

  const kataPoolReveal = useKataDramaticReveal(
    session?.kataJudgeScores,
    `pool:${session?.divisionId ?? ''}:${session?.competitorId ?? ''}`,
    kataRevealPulse,
  );
  const kataAkaReveal = useKataDramaticReveal(
    session?.akaKataScores,
    `1v1-aka:${session?.divisionId ?? ''}:${session?.boutId ?? ''}`,
    kataRevealPulse,
  );
  const kataAoReveal = useKataDramaticReveal(
    session?.aoKataScores,
    `1v1-ao:${session?.divisionId ?? ''}:${session?.boutId ?? ''}`,
    kataRevealPulse,
  );

  const shellClass =
    theme === 'gold'
      ? 'bg-[#110F0A]/94 border-[#D4AF37]/80 shadow-[0_14px_48px_rgba(0,0,0,0.72)]'
      : 'bg-[#090A0D]/92 border-white/15 shadow-[0_14px_48px_rgba(0,0,0,0.72)]';

  const isKata = session?.discipline === 'kata';
  const matLabel = formatMatLabel(matNumber);
  const winnerSide = session?.winnerSide ?? null;
  const winnerDisplay =
    session?.winnerName ||
    (winnerSide === 'aka' ? session?.akaName : winnerSide === 'ao' ? session?.aoName : '');

  const atoshiSec = session?.atoshiBarakuSeconds ?? 15;
  const isAtoshi =
    Boolean(session && session.discipline === 'kumite' && session.isRunning && !winnerSide) &&
    liveClockSec > 0 &&
    liveClockSec <= atoshiSec;
  const isTimeUp =
    Boolean(session && session.discipline === 'kumite' && !winnerSide) &&
    liveClockSec === 0 &&
    (session?.durationSeconds ?? 120) > 0 &&
    session?.status === 'scoring' &&
    Boolean(session?.akaScore || session?.aoScore || session?.isRunning);

  const boutSwapKey = session
    ? `${session.discipline}:${session.mode}:${session.boutId ?? session.competitorId ?? session.divisionId}`
    : 'standby';

  const positionClass =
    layout === 'corner'
      ? 'fixed top-5 left-5'
      : layout === 'strip'
        ? 'fixed bottom-4 inset-x-4 flex justify-center'
        : 'fixed bottom-7 inset-x-6 flex justify-center';

  const enterAnimClass = layout === 'corner' ? 'obs-enter-corner' : 'obs-enter-lower';

  const linkLabel =
    demoSession
      ? 'Demo Mode'
      : cloudErrorKind === 'quota'
        ? linkSource === 'local'
          ? 'Local Link (Cloud Quota Hit)'
          : 'Cloud Quota Hit'
        : linkSource === 'cloud'
          ? 'Cloud + Local Live'
          : linkSource === 'local'
            ? 'Local Live'
            : 'Standby';

  // Demo handlers for previewing every single animation directly inside OBS/browser
  const ensureDemo = () => demoSession ?? makeDemoKumiteSession(matNumber);
  const triggerDemoScore = (side: 'aka' | 'ao', delta: number) => {
    const base = ensureDemo();
    setDemoSession({
      ...base,
      discipline: 'kumite',
      mode: 'kumite',
      winnerSide: null,
      winnerName: '',
      winReason: '',
      akaScore: side === 'aka' ? (base.akaScore ?? 0) + delta : base.akaScore ?? 0,
      aoScore: side === 'ao' ? (base.aoScore ?? 0) + delta : base.aoScore ?? 0,
      updatedAt: Date.now(),
    });
  };
  const triggerDemoPenalty = (side: 'aka' | 'ao') => {
    const base = ensureDemo();
    const current = side === 'aka' ? base.akaPenalties ?? 0 : base.aoPenalties ?? 0;
    // Mirror live ScoreboardView: 0 -> C1(1) -> C2(2) -> C3(3) -> HC(4) -> H(5), then reset to 0
    const next = current >= 5 ? 0 : current + 1;
    const isHansoku = next === 5;
    setDemoSession({
      ...base,
      discipline: 'kumite',
      mode: 'kumite',
      isRunning: isHansoku ? false : base.isRunning,
      winnerSide: isHansoku ? (side === 'aka' ? 'ao' : 'aka') : next === 0 ? null : base.winnerSide,
      winnerName: isHansoku
        ? side === 'aka'
          ? base.aoName
          : base.akaName
        : next === 0
          ? ''
          : base.winnerName,
      winReason: isHansoku ? 'Hansoku (Disqualification)' : next === 0 ? '' : base.winReason,
      akaPenalties: side === 'aka' ? next : base.akaPenalties ?? 0,
      aoPenalties: side === 'ao' ? next : base.aoPenalties ?? 0,
      updatedAt: Date.now(),
    });
  };
  const triggerDemoSenshu = () => {
    const base = ensureDemo();
    const nextAka = !base.akaSenshu;
    setDemoSession({
      ...base,
      discipline: 'kumite',
      mode: 'kumite',
      akaSenshu: nextAka,
      aoSenshu: !nextAka,
      updatedAt: Date.now(),
    });
  };
  const triggerDemoAtoshi = () => {
    const base = ensureDemo();
    setDemoSession({
      ...base,
      discipline: 'kumite',
      mode: 'kumite',
      winnerSide: null,
      winnerName: '',
      remainingSeconds: 12,
      clockEndsAt: Date.now() + 12_000,
      isRunning: true,
      updatedAt: Date.now(),
    });
    setLiveClockSec(12);
  };
  const triggerDemoWinner = (side: 'aka' | 'ao') => {
    const base = ensureDemo();
    setDemoSession({
      ...base,
      discipline: 'kumite',
      mode: 'kumite',
      isRunning: false,
      winnerSide: side,
      winnerName: side === 'aka' ? base.akaName : base.aoName,
      winReason: '8-pt Gap',
      status: 'locked',
      updatedAt: Date.now(),
    });
  };
  const triggerDemoKataPool = (replayOnly = false) => {
    setKataRevealPulse((p) => p + 1);
    if (replayOnly && demoSession?.discipline === 'kata') return;
    setDemoSession({
      discipline: 'kata',
      mode: 'pool_top4',
      divisionId: 'demo-kata-pool',
      divisionName: 'Senior Female Kata · Pool A',
      boutId: null,
      competitorId: `demo-kp-${Date.now()}`,
      competitorName: 'Meera Nair',
      dojo: 'KAAI Academy',
      akaName: 'Meera Nair',
      aoName: '',
      kataTotal: 25.4,
      kataJudgeScores: [8.1, 8.4, 8.5, 8.5, 8.9],
      round: 1,
      matNumber,
      status: 'scoring',
      updatedAt: Date.now(),
      taleOfTheTape: null,
    });
  };
  const triggerDemoWalkout = () => {
    const base = ensureDemo();
    const now = Date.now();
    setNowMs(now);
    setDemoSession({
      ...base,
      discipline: 'kumite',
      mode: 'kumite',
      akaRecord: '3W - 0L',
      aoRecord: '2W - 1L',
      roundLabel: 'FINAL · GOLD MEDAL BOUT',
      walkout: {
        active: true,
        triggeredAt: now,
        durationMs: 4200,
        tatami: formatMatLabel(matNumber),
        akaRecord: '3W - 0L',
        aoRecord: '2W - 1L',
      },
      updatedAt: now,
    });
  };
  const triggerDemoVr = (status: 'reviewing' | 'upheld' | 'rejected') => {
    const base = ensureDemo();
    const now = Date.now();
    setDemoSession({
      ...base,
      discipline: 'kumite',
      mode: 'kumite',
      isRunning: false,
      videoReview: {
        side: 'aka',
        status,
        requestedAt: status === 'reviewing' ? now : base.videoReview?.requestedAt || now,
      },
      updatedAt: now,
    });
  };
  const triggerDemoKataFlags = () => {
    setDemoSession({
      discipline: 'kata',
      mode: '1v1_flags',
      divisionId: 'demo-kata-flags',
      divisionName: 'Junior Male Kata · Semi-Final',
      boutId: `demo-kf-${Date.now()}`,
      competitorId: null,
      competitorName: 'Rohan Das vs Haruto Tanaka',
      dojo: '',
      akaName: 'Rohan Das',
      aoName: 'Haruto Tanaka',
      akaDojo: 'KAAI Hombu',
      aoDojo: 'Kyoto Kai',
      akaFlags: 3,
      aoFlags: 2,
      flagJudgeCount: 5,
      judgeFlagVotes: ['aka', 'ao', 'aka', 'aka', 'ao'],
      winnerSide: 'aka',
      winnerName: 'Rohan Das',
      winReason: 'Flags 3–2',
      round: 1,
      matNumber,
      status: 'locked',
      updatedAt: Date.now(),
      taleOfTheTape: null,
    });
  };

  const akaDimmed = Boolean(winnerSide && winnerSide !== 'aka');
  const aoDimmed = Boolean(winnerSide && winnerSide !== 'ao');

  return (
    <div className="min-h-screen w-full bg-transparent text-[#F5F2EB] overflow-hidden select-none group">
      {/* Hover-only broadcast control bar (completely invisible during clean OBS feeds) */}
      <div className="fixed top-3 right-3 z-50 opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex flex-col items-end gap-2">
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-[#0C0D10]/92 border border-white/15 px-2.5 py-1.5 text-[11px] backdrop-blur-md">
          <Tv className="w-3.5 h-3.5 text-[#D4AF37]" />
          <span className="font-mono-tabular text-[#E5E7EB] font-semibold mr-1">
            {isProgramMode ? `PGM · ${matLabel}` : matLabel}
          </span>
          <span
            className={`mr-1 px-1.5 py-0.5 rounded text-[10px] font-semibold ${
              cloudErrorKind === 'quota'
                ? 'bg-[#F59E0B]/20 text-[#FCD34D]'
                : linkSource === 'cloud' || linkSource === 'local'
                  ? 'bg-[#10B981]/20 text-[#6EE7B7]'
                  : 'bg-white/10 text-[#9CA3AF]'
            }`}
          >
            {linkLabel}
          </span>
          {(['lower-third', 'corner', 'strip'] as BroadcastOverlayLayout[]).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setLayout(opt)}
              className={`px-2 py-0.5 rounded-md font-semibold capitalize ${
                layout === opt ? 'bg-[#D4AF37] text-[#0C0D10]' : 'text-[#E5E7EB] hover:bg-white/10'
              }`}
            >
              {opt.replace('-', ' ')}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'obsidian' ? 'gold' : 'obsidian'))}
            className="px-2 py-0.5 rounded-md font-semibold border border-white/15 text-[#D4AF37] hover:bg-white/10"
          >
            {theme === 'obsidian' ? 'Gold' : 'Obsidian'}
          </button>
          <button
            type="button"
            onClick={() =>
              setStingersEnabled((v) => {
                if (v) setStinger(null);
                return !v;
              })
            }
            className={`px-2 py-0.5 rounded-md font-semibold border ${
              stingersEnabled
                ? 'border-[#D4AF37]/70 bg-[#D4AF37]/15 text-[#FDE68A]'
                : 'border-white/15 text-[#9CA3AF] hover:bg-white/10'
            }`}
            title="Toggle full-screen WKF stinger transitions (URL: ?stingers=0 to start off)"
          >
            Stingers {stingersEnabled ? 'ON' : 'OFF'}
          </button>
            <button
              type="button"
              onClick={() => setQrOverride((prev) => !(prev ?? showQrBug))}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold border ${
                showQrBug
                  ? 'border-[#F5B800] bg-[#F5B800]/20 text-[#FDE68A]'
                  : 'border-white/15 text-[#9CA3AF] hover:bg-white/10'
              }`}
              title="Show or hide optional Match QR overlay (URL: ?qr=1)"
            >
              <QrCode className="w-3 h-3" />
              Match QR {showQrBug ? 'ON' : 'OFF'}
            </button>
            <button
              type="button"
              onClick={() => setSponsorOverride((prev) => !(prev ?? (sponsors.length > 0 ? showSponsorsBug : false)))}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold border ${
                showSponsorsBug
                  ? 'border-[#D4AF37] bg-[#D4AF37]/20 text-[#FDE68A]'
                  : 'border-white/15 text-[#9CA3AF] hover:bg-white/10'
              }`}
              title="Show or hide rotating Sponsor Bug (URL: ?sponsors=0 to hide)"
            >
              <Sparkles className="w-3 h-3" />
              Sponsors {showSponsorsBug ? 'ON' : 'OFF'}
            </button>
          <button
            type="button"
            onClick={() => setDemoBarOpen((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-semibold border ${
              demoBarOpen || demoSession
                ? 'bg-[#D4AF37]/20 border-[#D4AF37] text-[#FDE68A]'
                : 'border-white/15 text-[#E5E7EB] hover:bg-white/10'
            }`}
          >
            <Play className="w-3 h-3" />
            Test Anim
          </button>
        </div>

        {demoBarOpen && (
          <div className="flex flex-wrap items-center justify-end gap-1.5 max-w-[740px] rounded-xl bg-[#0C0D10]/94 border border-[#D4AF37]/40 px-2.5 py-2 text-[10px] backdrop-blur-md">
            <button type="button" onClick={triggerDemoWalkout} className="px-2 py-1 rounded bg-[#0B0E14] border border-[#F5B800] text-[#F5B800] font-black">Match Intro</button>
            <button type="button" onClick={() => triggerDemoScore('aka', 1)} className="px-2 py-1 rounded bg-[#B91C1C] text-white font-bold">AKA Yuko</button>
            <button type="button" onClick={() => triggerDemoScore('aka', 2)} className="px-2 py-1 rounded bg-[#B91C1C] text-white font-bold">AKA Waza-Ari</button>
            <button type="button" onClick={() => triggerDemoScore('aka', 3)} className="px-2 py-1 rounded bg-[#D4AF37] text-[#0C0D10] font-black">AKA Ippon</button>
            <button type="button" onClick={() => triggerDemoScore('ao', 2)} className="px-2 py-1 rounded bg-[#1D4ED8] text-white font-bold">AO Waza-Ari</button>
            <button type="button" onClick={() => triggerDemoScore('ao', 3)} className="px-2 py-1 rounded bg-[#D4AF37] text-[#0C0D10] font-black">AO Ippon</button>
            <button type="button" onClick={() => triggerDemoPenalty('aka')} className="px-2 py-1 rounded bg-[#92400E] text-[#FDE68A] font-bold">
              AKA Pen · {(demoSession?.akaPenalties ?? 0) >= 5 ? 'Reset' : PENALTY_CODES[demoSession?.akaPenalties ?? 0]}
            </button>
            <button type="button" onClick={() => triggerDemoPenalty('ao')} className="px-2 py-1 rounded bg-[#92400E] text-[#FDE68A] font-bold">
              AO Pen · {(demoSession?.aoPenalties ?? 0) >= 5 ? 'Reset' : PENALTY_CODES[demoSession?.aoPenalties ?? 0]}
            </button>
            <button type="button" onClick={triggerDemoSenshu} className="px-2 py-1 rounded border border-[#FDE047]/60 text-[#FDE047] font-bold">Senshu</button>
            <button type="button" onClick={triggerDemoAtoshi} className="px-2 py-1 rounded border border-[#EF4444]/70 text-[#FCA5A5] font-bold">Atoshi 12s</button>
            <button type="button" onClick={() => triggerDemoVr('reviewing')} className="px-2 py-1 rounded bg-[#F5B800] text-[#0B0E14] font-black">VR Review</button>
            <button type="button" onClick={() => triggerDemoVr('upheld')} className="px-2 py-1 rounded bg-[#15803D] text-white font-bold">VR Confirm</button>
            <button type="button" onClick={() => triggerDemoVr('rejected')} className="px-2 py-1 rounded bg-[#991B1B] text-white font-bold">VR Overturn</button>
            <button type="button" onClick={() => triggerDemoWinner('aka')} className="px-2 py-1 rounded bg-[#15803D] text-white font-bold">Winner</button>
            <button type="button" onClick={() => triggerDemoKataPool(false)} className="px-2 py-1 rounded border border-white/25 text-white font-bold">Kata Reveal</button>
            <button type="button" onClick={triggerDemoKataFlags} className="px-2 py-1 rounded border border-white/25 text-white font-bold">Kata Flags</button>
            <button type="button" onClick={() => fireSponsorBumper()} className="px-2 py-1 rounded bg-[#D4AF37] text-[#0B0E14] font-black">Sponsor Stinger</button>
            {demoSession && (
              <button
                type="button"
                onClick={() => {
                  if (stingerDelayTimerRef.current) {
                    window.clearTimeout(stingerDelayTimerRef.current);
                    stingerDelayTimerRef.current = null;
                  }
                  hansokuJustFiredRef.current = 0;
                  setDemoSession(null);
                  setStinger(null);
                }}
                className="inline-flex items-center gap-0.5 px-2 py-1 rounded bg-white/15 text-white font-bold"
              >
                <X className="w-3 h-3" />
                Exit
              </button>
            )}
          </div>
        )}
      </div>

      {/* Optional OBS Match QR Card (?qr=1 or Director Match QR Toggle) */}
      {showQrBug && qrDataUrl && (
        <div
          className="fixed top-6 right-6 z-30 pointer-events-none flex flex-col items-center bg-[#0B0E14] border-2 border-[#F5B800] p-2 shadow-[0_14px_38px_rgba(0,0,0,0.75)]"
          style={{ borderRadius: 0 }}
        >
          <div className="bg-white p-1">
            <img src={qrDataUrl} alt="Live Match QR" className="w-20 h-20 block" />
          </div>
          <div className="mt-1.5 font-wkf-display text-[10px] font-bold uppercase tracking-[0.18em] text-[#F5B800] leading-none">
            LIVE MATCH QR
          </div>
          <div className="font-wkf-display text-[8px] font-semibold uppercase tracking-[0.14em] text-white/75 mt-0.5 leading-none">
            {matNumber ? `TATAMI ${matNumber} · SCAN TO FOLLOW` : 'SCAN TO FOLLOW'}
          </div>
        </div>
      )}

      {/* Optional Rotating OBS Sponsor Partner Bug */}
      {showSponsorsBug && (
        <WkfSponsorCornerBug
          sponsors={sponsors}
          activeIndex={activeSponsorIdx}
          position={sponsorPos}
          avoidQr={showQrBug && Boolean(qrDataUrl)}
        />
      )}

      {/* Persistent WKF Video Review ('VR') Bug while officials review */}
      {session?.videoReview?.status === 'reviewing' && (
        <WkfVideoReviewBug side={session.videoReview.side} />
      )}

      {/* Full-Screen WKF Match Intro / Fighter Walkout Clash Card */}
      {session?.walkout?.active &&
      nowMs < (session.walkout.triggeredAt || nowMs) + (session.walkout.durationMs || 4500) ? (
        <WkfMatchIntroOverlay
          matLabel={session.walkout.tatami || matLabel}
          divisionName={session.divisionName}
          roundLabel={session.roundLabel}
          akaName={session.akaName}
          aoName={session.aoName}
          akaDojo={session.akaDojo || session.dojo}
          aoDojo={session.aoDojo}
          akaRecord={session.walkout.akaRecord || session.akaRecord}
          aoRecord={session.walkout.aoRecord || session.aoRecord}
          sponsor={sponsorBadgeEnabled && showSponsorsBug ? activeSponsor : null}
        />
      ) : !session ? (
        <div className={positionClass}>
          <div className={`${enterAnimClass} rounded-xl border px-4 py-2.5 backdrop-blur-md flex items-center gap-2.5 ${shellClass}`}>
            {cloudErrorKind === 'quota' ? (
              <ShieldAlert className="w-4 h-4 text-[#F59E0B]" />
            ) : (
              <Radio className={`w-3.5 h-3.5 ${linkSource !== 'none' ? 'text-[#D4AF37] animate-pulse' : 'text-[#9CA3AF]'}`} />
            )}
            <span className="text-[11px] font-bold tracking-[0.14em] uppercase text-[#D4AF37]">
              {matLabel}
            </span>
            <span className="text-xs font-semibold text-[#F5F2EB]">
              {cloudErrorKind === 'quota'
                ? 'Cloud quota reached — waiting for local scoreboard tab'
                : !ownerUid
                  ? 'Waiting for local scoreboard (or add ?owner & ?tournament)'
                  : 'Standing by for next bout'}
            </span>
          </div>
        </div>
      ) : (
        <div className={positionClass}>
          <div
            key={`${layout}-${boutSwapKey}`}
            className={`${enterAnimClass} obs-bout-wipe flex flex-col items-center gap-2.5 w-full ${
              layout === 'corner' ? 'max-w-[380px]' : layout === 'strip' ? 'max-w-[960px]' : 'max-w-[980px]'
            }`}
          >
            {/* Dynamic scoring/penalty/senshu callout strip above the graphic */}
            {(akaCallout || aoCallout) && layout !== 'corner' && (
              <div className="w-full grid grid-cols-2 gap-4 px-4 pointer-events-none min-h-[28px]">
                <div className="flex justify-start items-end">
                  {akaCallout && <CalloutBanner callout={akaCallout} />}
                </div>
                <div className="flex justify-end items-end">
                  {aoCallout && <CalloutBanner callout={aoCallout} />}
                </div>
              </div>
            )}

            {/* Pop-in gold-shimmer winner ribbon */}
            {winnerSide && winnerDisplay && (
              <div
                className={`obs-winner-reveal relative overflow-hidden inline-flex items-center gap-2.5 rounded-full border px-5 py-1.5 backdrop-blur-md shadow-2xl ${
                  winnerSide === 'aka'
                    ? 'bg-gradient-to-r from-[#7F1D1D]/95 via-[#B91C1C]/95 to-[#7F1D1D]/95 border-[#FDE047]/80'
                    : 'bg-gradient-to-r from-[#172554]/95 via-[#1D4ED8]/95 to-[#172554]/95 border-[#FDE047]/80'
                }`}
              >
                <span className="pointer-events-none absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-[#FDE047]/35 to-transparent obs-shimmer" aria-hidden="true" />
                <Award className="relative w-4 h-4 text-[#FDE047]" />
                <span className="relative text-[10px] font-black uppercase tracking-[0.2em] text-[#FDE047]">
                  Winner · {winnerSide.toUpperCase()}
                </span>
                <span className="relative text-sm font-black text-white">{winnerDisplay}</span>
                {session.winReason && (
                  <span className="relative text-[11px] font-semibold text-white/85">· {session.winReason}</span>
                )}
              </div>
            )}

            {/* KATA OVERLAYS */}
            {isKata ? (
              session.mode === 'pool_top4' ? (
                <div
                  className={`rounded-2xl border backdrop-blur-md overflow-hidden ${shellClass} ${
                    layout === 'corner' ? 'w-full' : 'w-full max-w-[780px]'
                  }`}
                >
                  <div className="px-4 py-1.5 flex items-center justify-between gap-4 border-b border-white/10 bg-black/45 text-[10px] font-bold uppercase tracking-[0.16em]">
                    <span className="text-[#D4AF37]">{matLabel} · Kata Pool</span>
                    <span className="text-[#D1D5DB] truncate">{session.divisionName}</span>
                    <span className="text-[#9CA3AF]">R{session.round}</span>
                  </div>
                  <div className="px-5 py-3 flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-lg sm:text-xl font-black tracking-tight text-white truncate">
                          {session.competitorName || session.akaName || 'Competitor'}
                        </div>
                        <div className="text-xs font-medium text-[#D4AF37] truncate">
                          {session.dojo || 'Independent'}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-[9px] font-bold uppercase tracking-[0.18em] text-[#9CA3AF]">
                          Trimmed Total
                        </div>
                        <div
                          key={`${typeof session.kataTotal === 'number' ? session.kataTotal.toFixed(1) : 'none'}-${kataPoolReveal.active && kataPoolReveal.revealStep >= 6 ? 'slam' : 'live'}`}
                          className={`${
                            kataPoolReveal.active && kataPoolReveal.revealStep >= 6
                              ? 'obs-kata-total-slam text-[#F5B800]'
                              : kataPoolReveal.active
                                ? 'opacity-25 text-white/40'
                                : 'obs-digit-roll text-[#F5DE8C]'
                          } font-mono-tabular text-3xl sm:text-4xl font-black leading-none transition-opacity`}
                        >
                          {kataPoolReveal.active && kataPoolReveal.revealStep < 6
                            ? '—'
                            : typeof session.kataTotal === 'number' && session.kataTotal > 0
                              ? session.kataTotal.toFixed(1)
                              : '—'}
                        </div>
                      </div>
                    </div>
                    <JudgeScoreStrip
                      scores={session.kataJudgeScores}
                      accent="gold"
                      compact={layout === 'corner'}
                      revealStep={kataPoolReveal.revealStep}
                      dramatic={kataPoolReveal.active}
                    />
                  </div>
                </div>
              ) : (
                <div
                  className={`rounded-2xl border backdrop-blur-md overflow-hidden ${shellClass} ${
                    layout === 'corner' ? 'w-full' : 'w-full max-w-[860px]'
                  }`}
                >
                  <div className="px-4 py-1.5 flex items-center justify-between gap-4 border-b border-white/10 bg-black/45 text-[10px] font-bold uppercase tracking-[0.16em]">
                    <span className="text-[#D4AF37]">
                      {matLabel} · Kata {session.mode === '1v1_flags' ? 'Flags' : '1v1'}
                    </span>
                    <span className="text-[#D1D5DB] truncate">{session.divisionName}</span>
                    <span className="text-[#9CA3AF]">{winnerSide ? 'FINAL' : 'LIVE'}</span>
                  </div>
                  <div className="grid grid-cols-[1fr_auto_1fr] items-stretch">
                    <div
                      className={`relative overflow-hidden px-4 py-3 bg-gradient-to-r from-[#B91C1C]/65 to-transparent flex flex-col justify-between gap-2 transition-opacity duration-500 ${
                        akaDimmed ? 'opacity-50' : 'opacity-100'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="text-[10px] font-extrabold uppercase tracking-widest text-[#FCA5A5]">AKA</div>
                          <div className="text-sm sm:text-base font-black text-white truncate">{session.akaName || 'AKA'}</div>
                        </div>
                        <div
                          key={`aka-k-${session.mode === '1v1_flags' ? session.akaFlags : session.akaKataTotal}-${kataAkaReveal.revealStep >= 6 ? 'slam' : 'live'}`}
                          className={`${
                            session.mode !== '1v1_flags' && kataAkaReveal.active && kataAkaReveal.revealStep >= 6
                              ? 'obs-kata-total-slam text-[#F5B800]'
                              : session.mode !== '1v1_flags' && kataAkaReveal.active
                                ? 'opacity-25 text-white/40'
                                : 'obs-score-pop text-white'
                          } font-mono-tabular text-3xl font-black`}
                        >
                          {session.mode === '1v1_flags'
                            ? (session.akaFlags ?? 0)
                            : kataAkaReveal.active && kataAkaReveal.revealStep < 6
                              ? '—'
                              : typeof session.akaKataTotal === 'number' && session.akaKataTotal > 0
                                ? session.akaKataTotal.toFixed(1)
                                : '—'}
                        </div>
                      </div>
                      {session.mode !== '1v1_flags' && (
                        <JudgeScoreStrip
                          scores={session.akaKataScores}
                          accent="aka"
                          compact
                          revealStep={kataAkaReveal.revealStep}
                          dramatic={kataAkaReveal.active}
                        />
                      )}
                    </div>
                    <div className="px-3 flex flex-col items-center justify-center bg-black/60 border-x border-white/10 text-[10px] font-black tracking-[0.16em] text-[#D4AF37]">
                      VS
                    </div>
                    <div
                      className={`relative overflow-hidden px-4 py-3 bg-gradient-to-l from-[#1D4ED8]/65 to-transparent flex flex-col justify-between gap-2 transition-opacity duration-500 ${
                        aoDimmed ? 'opacity-50' : 'opacity-100'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div
                          key={`ao-k-${session.mode === '1v1_flags' ? session.aoFlags : session.aoKataTotal}-${kataAoReveal.revealStep >= 6 ? 'slam' : 'live'}`}
                          className={`${
                            session.mode !== '1v1_flags' && kataAoReveal.active && kataAoReveal.revealStep >= 6
                              ? 'obs-kata-total-slam text-[#F5B800]'
                              : session.mode !== '1v1_flags' && kataAoReveal.active
                                ? 'opacity-25 text-white/40'
                                : 'obs-score-pop text-white'
                          } font-mono-tabular text-3xl font-black`}
                        >
                          {session.mode === '1v1_flags'
                            ? (session.aoFlags ?? 0)
                            : kataAoReveal.active && kataAoReveal.revealStep < 6
                              ? '—'
                              : typeof session.aoKataTotal === 'number' && session.aoKataTotal > 0
                                ? session.aoKataTotal.toFixed(1)
                                : '—'}
                        </div>
                        <div className="min-w-0 text-right">
                          <div className="text-[10px] font-extrabold uppercase tracking-widest text-[#93C5FD]">AO</div>
                          <div className="text-sm sm:text-base font-black text-white truncate">{session.aoName || 'AO'}</div>
                        </div>
                      </div>
                      {session.mode !== '1v1_flags' && (
                        <div className="flex justify-end">
                          <JudgeScoreStrip
                            scores={session.aoKataScores}
                            accent="ao"
                            compact
                            revealStep={kataAoReveal.revealStep}
                            dramatic={kataAoReveal.active}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                  {session.mode === '1v1_flags' && Array.isArray(session.judgeFlagVotes) && session.judgeFlagVotes.length > 0 && (
                    <div className="px-4 py-2 border-t border-white/10 bg-black/55 flex items-center justify-center gap-2">
                      {session.judgeFlagVotes.slice(0, session.flagJudgeCount ?? 5).map((vote, idx) => (
                        <div
                          key={`${idx}-${vote ?? 'none'}`}
                          className={`obs-flag-flip inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-black uppercase ${
                            vote === 'aka'
                              ? 'bg-[#DC2626] border-[#FCA5A5] text-white'
                              : vote === 'ao'
                                ? 'bg-[#2563EB] border-[#93C5FD] text-white'
                                : 'bg-white/5 border-white/15 text-white/35'
                          }`}
                        >
                          <Flag className="w-2.5 h-2.5" />
                          J{idx + 1}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )
            ) : layout === 'strip' ? (
              /* KUMITE: ULTRA-SLIM ANIMATED TICKER */
              <div className={`rounded-full border backdrop-blur-md px-4 py-1.5 flex items-center gap-3 ${shellClass}`}>
                <span className="text-[10px] font-black uppercase tracking-[0.16em] text-[#D4AF37] whitespace-nowrap">
                  {matLabel}
                </span>
                <span className={`text-xs font-extrabold text-[#FCA5A5] truncate max-w-[160px] ${akaDimmed ? 'opacity-45' : ''}`}>
                  {session.akaName || 'AKA'}
                </span>
                {session.akaSenshu && (
                  <span className="obs-senshu-pop px-1 rounded text-[9px] font-black bg-[#FDE047] text-[#0C0D10]" title="AKA Senshu">S</span>
                )}
                <span
                  key={`strip-aka-${akaScoreKey}`}
                  className="obs-score-pop font-mono-tabular text-base font-black text-white px-2 rounded bg-[#B91C1C]/90"
                >
                  {session.akaScore ?? 0}
                </span>
                {showClock && (
                  <span
                    className={`font-mono-tabular text-xs font-black px-2.5 py-0.5 rounded bg-black/80 border ${
                      isAtoshi
                        ? 'obs-atoshi-pulse border-[#EF4444] text-[#FCA5A5]'
                        : session.isRunning
                          ? 'border-[#D4AF37] text-[#F5DE8C]'
                          : 'border-white/15 text-[#E5E7EB]'
                    }`}
                  >
                    {formatClock(liveClockSec)}
                  </span>
                )}
                <span
                  key={`strip-ao-${aoScoreKey}`}
                  className="obs-score-pop font-mono-tabular text-base font-black text-white px-2 rounded bg-[#1D4ED8]/90"
                >
                  {session.aoScore ?? 0}
                </span>
                {session.aoSenshu && (
                  <span className="obs-senshu-pop px-1 rounded text-[9px] font-black bg-[#FDE047] text-[#0C0D10]" title="AO Senshu">S</span>
                )}
                <span className={`text-xs font-extrabold text-[#93C5FD] truncate max-w-[160px] ${aoDimmed ? 'opacity-45' : ''}`}>
                  {session.aoName || 'AO'}
                </span>
              </div>
            ) : (
              /* KUMITE: BROADCAST LOWER-THIRD OR CORNER SCOREBUG */
              <div
                className={`rounded-2xl border backdrop-blur-md overflow-hidden ${shellClass} ${
                  layout === 'corner' ? 'w-[356px]' : 'w-full max-w-[940px]'
                }`}
              >
                <div className="px-4 py-1 flex items-center justify-between gap-4 border-b border-white/10 bg-black/50 text-[10px] font-bold uppercase tracking-[0.16em]">
                  <span className="text-[#D4AF37] whitespace-nowrap">{matLabel} · Kumite</span>
                  <span className="text-[#D1D5DB] truncate">{session.divisionName}</span>
                  <span
                    className={`whitespace-nowrap ${
                      winnerSide
                        ? 'text-[#FDE047]'
                        : isAtoshi
                          ? 'text-[#FCA5A5]'
                          : session.isRunning
                            ? 'text-[#6EE7B7]'
                            : 'text-[#9CA3AF]'
                    }`}
                  >
                    {winnerSide ? 'FINAL' : isAtoshi ? 'ATOSHI BARAKU' : isTimeUp ? 'TIME UP' : session.isRunning ? 'LIVE' : 'PAUSED'}
                  </span>
                </div>

                {layout === 'corner' ? (
                  <div className="divide-y divide-white/10">
                    {(akaCallout || aoCallout) && (
                      <div className="px-3 py-1.5 bg-black/65 flex justify-center">
                        <CalloutBanner callout={(akaCallout ?? aoCallout)!} />
                      </div>
                    )}
                    <div className={`relative overflow-hidden px-3.5 py-2.5 flex items-center justify-between gap-2 bg-gradient-to-r from-[#B91C1C]/70 to-transparent transition-opacity duration-500 ${akaDimmed ? 'opacity-45' : ''}`}>
                      {akaFlashKey > 0 && (
                        <span key={akaFlashKey} className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-white/35 to-transparent obs-sweep-aka" aria-hidden="true" />
                      )}
                      <div className="min-w-0 relative">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-black text-white truncate">{session.akaName || 'AKA'}</span>
                          {session.akaSenshu && <span className="obs-senshu-pop px-1 rounded text-[9px] font-black bg-[#FDE047] text-[#0C0D10]">S</span>}
                        </div>
                        <div className="mt-1">
                          <PenaltyCards count={session.akaPenalties ?? 0} side="aka" />
                        </div>
                      </div>
                      <span key={`c-aka-${akaScoreKey}`} className="obs-score-pop relative font-mono-tabular text-3xl font-black text-white leading-none">
                        {session.akaScore ?? 0}
                      </span>
                    </div>
                    <div className={`relative overflow-hidden px-3.5 py-2.5 flex items-center justify-between gap-2 bg-gradient-to-r from-[#1D4ED8]/70 to-transparent transition-opacity duration-500 ${aoDimmed ? 'opacity-45' : ''}`}>
                      {aoFlashKey > 0 && (
                        <span key={aoFlashKey} className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-white/35 to-transparent obs-sweep-ao" aria-hidden="true" />
                      )}
                      <div className="min-w-0 relative">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-black text-white truncate">{session.aoName || 'AO'}</span>
                          {session.aoSenshu && <span className="obs-senshu-pop px-1 rounded text-[9px] font-black bg-[#FDE047] text-[#0C0D10]">S</span>}
                        </div>
                        <div className="mt-1">
                          <PenaltyCards count={session.aoPenalties ?? 0} side="ao" />
                        </div>
                      </div>
                      <span key={`c-ao-${aoScoreKey}`} className="obs-score-pop relative font-mono-tabular text-3xl font-black text-white leading-none">
                        {session.aoScore ?? 0}
                      </span>
                    </div>
                    {showClock && (
                      <div
                        className={`px-3.5 py-1.5 flex items-center justify-between ${
                          isAtoshi ? 'obs-atoshi-pulse bg-[#450A0A]/90' : 'bg-black/70'
                        }`}
                      >
                        <span className={`text-[10px] font-bold uppercase tracking-widest ${isAtoshi ? 'text-[#FCA5A5]' : 'text-[#9CA3AF]'}`}>
                          {isAtoshi ? 'Atoshi' : 'Clock'}
                        </span>
                        <span className={`font-mono-tabular text-lg font-black ${isAtoshi ? 'text-[#FCA5A5]' : session.isRunning ? 'text-[#F5DE8C]' : 'text-white'}`}>
                          {formatClock(liveClockSec)}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-[1fr_auto_1fr] items-stretch">
                    {/* AKA LANE */}
                    <div
                      className={`relative overflow-hidden px-4 sm:px-6 py-3 bg-gradient-to-r from-[#B91C1C]/80 via-[#991B1B]/40 to-transparent flex items-center justify-between gap-4 transition-opacity duration-500 ${
                        akaDimmed ? 'opacity-45' : 'opacity-100'
                      }`}
                    >
                      {akaFlashKey > 0 && (
                        <span
                          key={akaFlashKey}
                          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent via-white/40 to-transparent obs-sweep-aka"
                          aria-hidden="true"
                        />
                      )}
                      {winnerSide === 'aka' && (
                        <span className="pointer-events-none absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-[#FDE047]/20 to-transparent obs-shimmer" aria-hidden="true" />
                      )}
                      <div className="min-w-0 relative">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-black uppercase tracking-[0.18em] text-[#FCA5A5]">AKA</span>
                          {session.akaSenshu && (
                            <span className="obs-senshu-pop px-1.5 py-0.5 rounded text-[9px] font-black bg-[#FDE047] text-[#0C0D10] shadow-[0_0_10px_rgba(253,224,71,0.55)]">
                              SENSHU
                            </span>
                          )}
                        </div>
                        <div className="text-lg sm:text-xl font-black text-white truncate">
                          {session.akaName || 'AKA'}
                        </div>
                        <div className="flex items-center gap-2.5 mt-1 flex-wrap">
                          {session.akaDojo && (
                            <span className="text-[11px] font-medium text-white/75 truncate max-w-[170px]">
                              {session.akaDojo}
                            </span>
                          )}
                          <PenaltyCards count={session.akaPenalties ?? 0} side="aka" />
                        </div>
                      </div>
                      <div
                        key={`aka-s-${akaScoreKey}`}
                        className="obs-score-pop relative font-mono-tabular text-5xl font-black text-white leading-none tabular-nums drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)]"
                      >
                        <span key={`aka-d-${session.akaScore ?? 0}`} className="inline-block obs-digit-roll">
                          {session.akaScore ?? 0}
                        </span>
                      </div>
                    </div>

                    {/* CENTER CLOCK */}
                    {showClock ? (
                      <div
                        className={`px-5 sm:px-6 border-x flex flex-col items-center justify-center min-w-[126px] transition-colors ${
                          isAtoshi
                            ? 'obs-atoshi-pulse bg-[#450A0A]/92 border-[#EF4444]/85'
                            : 'bg-black/80 border-white/10'
                        }`}
                      >
                        <span
                          className={`text-[9px] font-black uppercase tracking-[0.2em] ${
                            isAtoshi ? 'text-[#FCA5A5]' : isTimeUp ? 'text-[#FDE047]' : 'text-[#9CA3AF]'
                          }`}
                        >
                          {isAtoshi ? 'Atoshi' : isTimeUp ? 'Time Up' : `Round ${session.round}`}
                        </span>
                        <span
                          className={`font-mono-tabular text-3xl sm:text-4xl font-black leading-none mt-0.5 ${
                            isAtoshi
                              ? 'text-[#FCA5A5]'
                              : session.isRunning
                                ? 'text-[#F5DE8C]'
                                : 'text-white'
                          }`}
                        >
                          {formatClock(liveClockSec)}
                        </span>
                      </div>
                    ) : (
                      <div className="w-px bg-white/15" />
                    )}

                    {/* AO LANE */}
                    <div
                      className={`relative overflow-hidden px-4 sm:px-6 py-3 bg-gradient-to-l from-[#1D4ED8]/80 via-[#1E40AF]/40 to-transparent flex items-center justify-between gap-4 transition-opacity duration-500 ${
                        aoDimmed ? 'opacity-45' : 'opacity-100'
                      }`}
                    >
                      {aoFlashKey > 0 && (
                        <span
                          key={aoFlashKey}
                          className="pointer-events-none absolute inset-0 bg-gradient-to-l from-transparent via-white/40 to-transparent obs-sweep-ao"
                          aria-hidden="true"
                        />
                      )}
                      {winnerSide === 'ao' && (
                        <span className="pointer-events-none absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-[#FDE047]/20 to-transparent obs-shimmer" aria-hidden="true" />
                      )}
                      <div
                        key={`ao-s-${aoScoreKey}`}
                        className="obs-score-pop relative font-mono-tabular text-5xl font-black text-white leading-none tabular-nums drop-shadow-[0_2px_10px_rgba(0,0,0,0.65)]"
                      >
                        <span key={`ao-d-${session.aoScore ?? 0}`} className="inline-block obs-digit-roll">
                          {session.aoScore ?? 0}
                        </span>
                      </div>
                      <div className="min-w-0 text-right relative">
                        <div className="flex items-center justify-end gap-2">
                          {session.aoSenshu && (
                            <span className="obs-senshu-pop px-1.5 py-0.5 rounded text-[9px] font-black bg-[#FDE047] text-[#0C0D10] shadow-[0_0_10px_rgba(253,224,71,0.55)]">
                              SENSHU
                            </span>
                          )}
                          <span className="text-[10px] font-black uppercase tracking-[0.18em] text-[#93C5FD]">AO</span>
                        </div>
                        <div className="text-lg sm:text-xl font-black text-white truncate">
                          {session.aoName || 'AO'}
                        </div>
                        <div className="flex items-center justify-end gap-2.5 mt-1 flex-wrap">
                          <PenaltyCards count={session.aoPenalties ?? 0} side="ao" />
                          {session.aoDojo && (
                            <span className="text-[11px] font-medium text-white/75 truncate max-w-[170px]">
                              {session.aoDojo}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Full-screen WKF-style broadcast stinger transition (auto-wipes clean after ~2.2s) */}
      {stingersEnabled && (
        <WkfBroadcastStinger
          event={stinger}
          sponsor={sponsorBadgeEnabled && showSponsorsBug ? activeSponsor : null}
        />
      )}

      {/* Full-screen Sponsor Bumper Stinger (auto-wipes cleanly after ~3.2s) */}
      {sponsorBumper && (
        <WkfSponsorStinger
          sponsor={sponsorBumper.sponsor}
          eventId={sponsorBumper.id}
        />
      )}
    </div>
  );
}
