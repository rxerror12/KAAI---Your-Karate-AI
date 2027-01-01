import { useEffect, useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Cloud,
  CloudOff,
  Flag,
  Lock,
  MapPin,
  Radio,
  Send,
  ShieldCheck,
  Users,
} from 'lucide-react';
import type { Bout, BoutSide, Bracket, JudgePointValue, JudgeSlot } from '../types';
import { getBoutRoundLabel } from '../utils/arenaSync';
import { playTone } from '../utils/audio';
import {
  buildJudgeCloudUrl,
  formatMatLabel,
  isJudgeInputActive,
  JUDGE_INPUT_EXPIRY_MS,
  matchesMatNumber,
  normalizeMatNumber,
  submitFirestoreJudgeScore,
  subscribeActiveMatSession,
  subscribeFirestoreJudgeScores,
  subscribeFirestoreTournamentLive,
  type ActiveMatSessionDoc,
  type FirestoreJudgeScoreDoc,
} from '../utils/judgeSync';
import { KaaiEmblem } from './KaaiLogo';

const JUDGE_SEAT_STORAGE_KEY = 'kaai_judge_seat_v1';

export function isJudgeKeypadMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const search = new URLSearchParams(window.location.search);
    if (search.get('judge') === '1') return true;
  } catch {
    // ignore
  }
  const hash = window.location.hash || '';
  if (hash.includes('judge=1') || hash.includes('/judge')) return true;
  if (window.name === 'KAAI_JUDGE_KEYPAD') return true;
  return false;
}

export function getJudgeKeypadHref(
  tatami?: string,
  seat?: JudgeSlot,
  ownerUid?: string,
  tournamentId?: string,
): string {
  return buildJudgeCloudUrl({
    baseUrl:
      typeof window !== 'undefined'
        ? window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, '')
        : '',
    ownerUid: ownerUid ?? '',
    tournamentId: tournamentId ?? 'default',
    matNumber: normalizeMatNumber(tatami),
    judgeId: seat ?? 'any',
  });
}

function readParam(name: string): string {
  if (typeof window === 'undefined') return '';
  try {
    const v = new URLSearchParams(window.location.search).get(name);
    if (v && v.trim()) return v.trim();
  } catch {
    // ignore
  }
  const m = (window.location.hash || '').match(new RegExp(`(?:^|[&#?])${name}=([^&#]+)`));
  if (m && m[1]) {
    try {
      return decodeURIComponent(m[1]).trim();
    } catch {
      return m[1].trim();
    }
  }
  return '';
}

function getInitialSeat(): JudgeSlot {
  const fromJudgeId = Number(readParam('judgeId'));
  if ([1, 2, 3, 4, 5].includes(fromJudgeId)) return fromJudgeId as JudgeSlot;
  const fromLegacySeat = Number(readParam('seat'));
  if ([1, 2, 3, 4, 5].includes(fromLegacySeat)) return fromLegacySeat as JudgeSlot;
  if (typeof window !== 'undefined') {
    try {
      const saved = Number(window.localStorage.getItem(JUDGE_SEAT_STORAGE_KEY));
      if ([1, 2, 3, 4, 5].includes(saved)) return saved as JudgeSlot;
    } catch {
      // ignore
    }
  }
  return 1;
}

function getInitialMatNumber(): string {
  const rawMat = readParam('mat') || readParam('tatami') || '1';
  return normalizeMatNumber(rawMat);
}

const WHOLE_NUMBERS = [5, 6, 7, 8, 9, 10] as const;
const DECIMAL_DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

export function JudgeKeypadPage() {
  const ownerUid = useMemo(() => readParam('owner'), []);
  const tournamentId = useMemo(() => readParam('tournament') || 'default', []);
  const [matNumber, setMatNumber] = useState<string>(() => getInitialMatNumber());
  const [judgeSlot, setJudgeSlot] = useState<JudgeSlot>(() => getInitialSeat());

  const [tournamentName, setTournamentName] = useState<string>('');
  const [isFrozen, setIsFrozen] = useState(false);
  const [brackets, setBrackets] = useState<Bracket[]>([]);
  const [activeSession, setActiveSession] = useState<ActiveMatSessionDoc | null>(null);
  const [cloudConnected, setCloudConnected] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [judgeScores, setJudgeScores] = useState<FirestoreJudgeScoreDoc[]>([]);

  // Kata numeric keypad state (5.0 – 10.0 in 0.1 increments)
  const [kataWhole, setKataWhole] = useState<number>(8);
  const [kataDecimal, setKataDecimal] = useState<number>(0);
  const [kataSide, setKataSide] = useState<BoutSide>('aka');

  const [sending, setSending] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [lastFeedback, setLastFeedback] = useState<{
    text: string;
    kind: 'ok' | 'err';
  } | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(JUDGE_SEAT_STORAGE_KEY, String(judgeSlot));
    } catch {
      // ignore
    }
  }, [judgeSlot]);

  useEffect(() => {
    if (!lastFeedback) return;
    const t = window.setTimeout(() => setLastFeedback(null), JUDGE_INPUT_EXPIRY_MS);
    return () => window.clearTimeout(t);
  }, [lastFeedback]);

  // Fast local expiry clock so Kumite inputs clear across all judge panels after exactly 2 seconds
  useEffect(() => {
    const hasKumiteDocs = judgeScores.some(
      (d) =>
        d.matNumber === matNumber &&
        d.discipline === 'kumite' &&
        d.mode === 'kumite' &&
        isJudgeInputActive(d.submittedAt, Date.now(), JUDGE_INPUT_EXPIRY_MS),
    );
    if (!hasKumiteDocs) return;
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 150);
    return () => window.clearInterval(interval);
  }, [judgeScores, matNumber]);

  // Real-time Firestore subscriptions (zero admin login required)
  useEffect(() => {
    if (!ownerUid || !tournamentId) {
      setCloudConnected(false);
      setCloudError('Missing tournament link parameters. Ask the organizer for a fresh Judge QR code.');
      return;
    }

    setCloudError(null);
    const unsubTournament = subscribeFirestoreTournamentLive(
      ownerUid,
      tournamentId,
      (snap) => {
        setTournamentName(snap.tournamentName);
        setIsFrozen(snap.isFrozen);
        setBrackets(snap.brackets);
        setCloudError(null);
      },
      (err) => {
        setCloudError(err.message || 'Unable to connect to tournament.');
      },
      (connected) => setCloudConnected(connected),
    );

    const unsubSession = subscribeActiveMatSession(
      ownerUid,
      tournamentId,
      matNumber,
      (session) => {
        setActiveSession(session);
        setCloudConnected(true);
      },
      (err) => {
        console.warn('[JudgeKeypad] activeMatSession error:', err);
      },
    );

    const unsubScores = subscribeFirestoreJudgeScores(
      ownerUid,
      tournamentId,
      (scores) => setJudgeScores(scores),
      (err) => setCloudError(err.message || 'Could not sync live judge scores.'),
    );

    return () => {
      unsubTournament();
      unsubSession();
      unsubScores();
    };
  }, [ownerUid, tournamentId, matNumber]);

  const availableMats = useMemo(() => {
    const nums = new Set<string>(['1', '2', '3', '4']);
    brackets.forEach((b) => {
      if (b.tatami) nums.add(normalizeMatNumber(b.tatami));
    });
    nums.add(matNumber);
    return Array.from(nums).sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
  }, [brackets, matNumber]);

  // Fallback derived active bout from brackets when operator hasn't published activeMatSessions yet
  const fallbackLiveBout = useMemo(() => {
    const matBrackets = brackets.filter((b) => matchesMatNumber(b.tatami, matNumber));
    const items: Array<{ bout: Bout; bracket: Bracket }> = [];
    for (const br of matBrackets) {
      if (br.discipline === 'kata' && (br.kataMode ?? 'pool') === 'pool') continue;
      for (const round of br.rounds) {
        for (const bout of round) {
          if (!bout.isBye && !bout.winner && bout.aka && bout.ao) {
            items.push({ bout, bracket: br });
          }
        }
      }
    }
    items.sort((a, b) => {
      const aActive = a.bout.status === 'in_progress' ? 0 : 1;
      const bActive = b.bout.status === 'in_progress' ? 0 : 1;
      return aActive - bActive || a.bout.number - b.bout.number;
    });
    const top = items[0];
    if (!top) return null;
    return {
      bout: top.bout,
      bracket: top.bracket,
      roundLabel: getBoutRoundLabel(top.bout, top.bracket.rounds.length),
    };
  }, [brackets, matNumber]);

  const resolvedDiscipline: 'kata' | 'kumite' = activeSession
    ? activeSession.discipline
    : fallbackLiveBout?.bracket.discipline === 'kata'
      ? 'kata'
      : 'kumite';

  const resolvedMode = activeSession
    ? activeSession.mode
    : fallbackLiveBout?.bracket.discipline === 'kata'
      ? fallbackLiveBout.bracket.kataMode === 'flags'
        ? '1v1_flags'
        : '1v1_points'
      : 'kumite';

  const isSessionLocked = isFrozen || activeSession?.status === 'locked';
  const wkfAutoConsensusActive = activeSession?.twoSecondSyncRuleEnabled !== false;

  const targetDivisionName =
    activeSession?.divisionName || fallbackLiveBout?.bracket.divisionName || `Tatami ${matNumber}`;
  const targetBoutOrDivisionId =
    activeSession?.boutId ||
    activeSession?.divisionId ||
    fallbackLiveBout?.bout.id ||
    `mat_${matNumber}`;
  const targetCompetitorId =
    resolvedMode === 'pool_top4'
      ? activeSession?.competitorId ?? null
      : resolvedMode === '1v1_points' || resolvedMode === '1v1_flags'
        ? kataSide === 'aka'
          ? fallbackLiveBout?.bout.aka?.id ?? activeSession?.competitorId ?? null
          : fallbackLiveBout?.bout.ao?.id ?? activeSession?.competitorId ?? null
        : null;

  const activeKataScore = kataWhole === 10 ? 10.0 : Math.round((kataWhole + kataDecimal / 10) * 10) / 10;

  // Scores submitted on this mat (Kumite call inputs auto-expire after exactly 2 seconds)
  const matScores = useMemo(
    () =>
      judgeScores
        .filter((d) => {
          if (d.matNumber !== matNumber) return false;
          if (d.discipline === 'kumite' && d.mode === 'kumite') {
            return isJudgeInputActive(d.submittedAt, nowMs, JUDGE_INPUT_EXPIRY_MS);
          }
          return true;
        })
        .sort((a, b) => a.judgeId - b.judgeId),
    [judgeScores, matNumber, nowMs],
  );

  const myCurrentDoc = useMemo(
    () => matScores.find((d) => d.judgeId === judgeSlot) ?? null,
    [matScores, judgeSlot],
  );

  const akaName = activeSession?.akaName || fallbackLiveBout?.bout.aka?.name || 'AKA';
  const aoName = activeSession?.aoName || fallbackLiveBout?.bout.ao?.name || 'AO';

  async function sendSubmission(payload: {
    discipline: 'kata' | 'kumite';
    mode: 'kata_pool' | 'kata_points' | 'kata_flags' | 'kumite' | 'hantei';
    competitorId?: string | null;
    score?: number | null;
    flag?: BoutSide | null;
    call?: string | null;
    callType?: 'points' | 'penalty' | 'hantei' | 'flag' | null;
    side?: BoutSide | null;
    points?: JudgePointValue | null;
    hantei?: BoutSide | null;
    successText: string;
  }) {
    if (!ownerUid || !tournamentId || sending) return;
    if (isFrozen) {
      setLastFeedback({ text: 'Tournament is frozen. Scores are locked.', kind: 'err' });
      return;
    }
    if (activeSession?.status === 'locked') {
      setLastFeedback({ text: 'Current bout/round is locked by the main operator.', kind: 'err' });
      return;
    }
    setSending(true);
    try {
      await submitFirestoreJudgeScore({
        ownerUid,
        tournamentId,
        boutOrDivisionId: targetBoutOrDivisionId,
        judgeId: judgeSlot,
        discipline: payload.discipline,
        competitorId: payload.competitorId ?? null,
        score: payload.score ?? null,
        flag: payload.flag ?? null,
        call: payload.call ?? null,
        callType: payload.callType ?? null,
        matNumber,
        mode: payload.mode,
        side: payload.side ?? null,
        points: payload.points ?? null,
        hantei: payload.hantei ?? null,
      });
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(40);
        } catch {
          // ignore
        }
      }
      setLastFeedback({ text: payload.successText, kind: 'ok' });
    } catch (err) {
      setLastFeedback({
        text: err instanceof Error ? err.message : 'Failed to submit to MySQL Cloud.',
        kind: 'err',
      });
    } finally {
      setSending(false);
    }
  }

  async function handleSubmitKataPoints() {
    const score = Math.max(5.0, Math.min(10.0, activeKataScore));
    playTone(784, 70, 0, 0.18, 'sine');
    const isPool = resolvedMode === 'pool_top4';
    await sendSubmission({
      discipline: 'kata',
      mode: isPool ? 'kata_pool' : 'kata_points',
      competitorId: targetCompetitorId,
      score,
      side: isPool ? null : kataSide,
      call: `${score.toFixed(1)}`,
      callType: null,
      successText: isPool
        ? `Submitted J${judgeSlot} Kata score ${score.toFixed(1)}${activeSession?.competitorName ? ` for ${activeSession.competitorName}` : ''}`
        : `Submitted J${judgeSlot} ${kataSide.toUpperCase()} Kata score ${score.toFixed(1)}`,
    });
  }

  async function handleSubmitKataFlag(flagSide: BoutSide) {
    playTone(flagSide === 'aka' ? 740 : 620, 75, 0, 0.2, 'sine');
    await sendSubmission({
      discipline: 'kata',
      mode: 'kata_flags',
      competitorId: flagSide === 'aka' ? fallbackLiveBout?.bout.aka?.id ?? null : fallbackLiveBout?.bout.ao?.id ?? null,
      flag: flagSide,
      side: flagSide,
      call: flagSide === 'aka' ? 'AKA Red Flag' : 'AO Blue Flag',
      callType: 'flag',
      successText: `Submitted J${judgeSlot} Flag: ${flagSide.toUpperCase()}`,
    });
  }

  async function handleKumiteCall(side: BoutSide, points: JudgePointValue) {
    playTone(side === 'aka' ? 740 : 620, 75, 0, 0.2, 'sine');
    const label = points === 3 ? '+3 Ippon' : points === 2 ? '+2 Waza-ari' : '+1 Yuko';
    await sendSubmission({
      discipline: 'kumite',
      mode: 'kumite',
      competitorId: side === 'aka' ? fallbackLiveBout?.bout.aka?.id ?? null : fallbackLiveBout?.bout.ao?.id ?? null,
      side,
      points,
      score: points,
      call: label,
      callType: 'points',
      successText: wkfAutoConsensusActive
        ? `Sent ${side.toUpperCase()} ${label} · 2+ match pauses clock for table confirm`
        : `Sent call to table: ${side.toUpperCase()} ${label} (awaiting confirmation)`,
    });
  }

  async function handleKumitePenaltyCall(side: BoutSide) {
    playTone(520, 90, 0, 0.2, 'triangle');
    await sendSubmission({
      discipline: 'kumite',
      mode: 'kumite',
      competitorId: side === 'aka' ? fallbackLiveBout?.bout.aka?.id ?? null : fallbackLiveBout?.bout.ao?.id ?? null,
      side,
      points: null,
      score: null,
      call: 'Chui',
      callType: 'penalty',
      successText: `Sent penalty call: ${side.toUpperCase()} Chui (sent to table operator)`,
    });
  }

  async function handleHanteiTap(side: BoutSide) {
    const nextSide = myCurrentDoc?.hantei === side ? null : side;
    playTone(800, 70, 0, 0.18, 'triangle');
    await sendSubmission({
      discipline: 'kumite',
      mode: 'hantei',
      hantei: nextSide,
      flag: nextSide,
      side: nextSide,
      call: nextSide ? `Hantei ${nextSide.toUpperCase()}` : null,
      callType: 'hantei',
      successText: nextSide ? `Hantei sent: ${nextSide.toUpperCase()}` : 'Hantei cleared',
    });
  }

  return (
    <div className="min-h-screen bg-[#0C0D10] text-[#F5F2EB] flex flex-col font-sans select-none">
      {/* TOP BAR */}
      <header className="sticky top-0 z-40 bg-[#0C0D10]/95 backdrop-blur-md border-b border-[#262A33] px-4 py-3">
        <div className="max-w-2xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <KaaiEmblem className="w-8 h-8 rounded-[8px]" />
            <div>
              <div className="text-xs font-extrabold tracking-wide text-[#F5F2EB] uppercase">
                {tournamentName || 'KAAI Judge Keypad'}
              </div>
              <div className="text-[11px] text-[#9CA3AF]">
                {judgeSlot === 5 ? 'Judge 5 · Shushin' : `Judge ${judgeSlot} (Corner)`} ·{' '}
                {formatMatLabel(matNumber)}
              </div>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] text-[11px] font-bold border ${
              cloudConnected && !cloudError
                ? 'bg-[#0E2118] border-[#32835C]/40 text-[#5AD197]'
                : 'bg-[#1C1810] border-[#D4AF37]/40 text-[#D4AF37]'
            }`}
          >
            {cloudConnected && !cloudError ? (
              <Cloud className="w-3.5 h-3.5" />
            ) : (
              <CloudOff className="w-3.5 h-3.5" />
            )}
            {cloudConnected && !cloudError ? 'Cloud Live' : 'Connecting…'}
          </span>
        </div>
      </header>

      <main className="flex-1 w-full max-w-2xl mx-auto p-4 space-y-4">
        {cloudError && (
          <div className="rounded-[12px] bg-[#DC2626]/10 border border-[#DC2626]/40 px-4 py-3 text-xs text-[#FCA5A5]">
            {cloudError}
          </div>
        )}

        {isFrozen && (
          <div className="rounded-[12px] bg-[#1C1810] border border-[#D4AF37]/45 px-4 py-3 text-xs text-[#D4AF37] font-semibold flex items-center gap-2">
            <Lock className="w-4 h-4 shrink-0" />
            <span>This tournament is frozen. Judge submissions are locked.</span>
          </div>
        )}

        {/* SEAT & MAT SELECTOR */}
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-[14px] bg-[#14161B] border border-[#262A33] p-3">
            <label className="text-[10px] font-bold uppercase tracking-wider text-[#9CA3AF] flex items-center gap-1 mb-1.5">
              <MapPin className="w-3 h-3 text-[#D4AF37]" />
              Tatami Mat
            </label>
            <select
              value={matNumber}
              onChange={(e) => setMatNumber(e.target.value)}
              className="w-full px-2.5 py-2 text-xs font-bold bg-[#0C0D10] border border-[#262A33] rounded-[10px] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
            >
              {availableMats.map((m) => (
                <option key={m} value={m}>
                  Tatami {m}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-[14px] bg-[#14161B] border border-[#262A33] p-3">
            <label className="text-[10px] font-bold uppercase tracking-wider text-[#9CA3AF] flex items-center gap-1 mb-1.5">
              <ShieldCheck className="w-3 h-3 text-[#D4AF37]" />
              My Judge Seat
            </label>
            <select
              value={judgeSlot}
              onChange={(e) => setJudgeSlot(Number(e.target.value) as JudgeSlot)}
              className="w-full px-2.5 py-2 text-xs font-bold bg-[#0C0D10] border border-[#262A33] rounded-[10px] text-[#D4AF37] focus:outline-none focus:border-[#D4AF37]"
            >
              <option value={1}>Judge 1 (Corner)</option>
              <option value={2}>Judge 2 (Corner)</option>
              <option value={3}>Judge 3 (Corner)</option>
              <option value={4}>Judge 4 (Corner)</option>
              <option value={5}>Judge 5 (Shushin)</option>
            </select>
          </div>
        </div>

        {/* LIVE ACTIVE MAT SESSION HEADER (Auto-synced from operator) */}
        <div className="rounded-[16px] bg-[#14161B] border border-[#D4AF37]/40 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-[#D4AF37]">
              <Radio className="w-3.5 h-3.5" />
              {resolvedDiscipline === 'kata'
                ? resolvedMode === 'pool_top4'
                  ? 'Kata Pool · Points (5.0–10.0)'
                  : resolvedMode === '1v1_flags'
                    ? 'Kata 1v1 · Flags'
                    : 'Kata 1v1 · Points (5.0–10.0)'
                : wkfAutoConsensusActive
                  ? 'Kumite · WKF Electronic Joystick (2s Sync)'
                  : 'Kumite · Operator Confirmation Mode'}
            </div>
            <span
              className={`px-2 py-0.5 rounded-[6px] text-[10px] font-bold uppercase border ${
                isSessionLocked
                  ? 'bg-[#DC2626]/15 border-[#DC2626]/40 text-[#FCA5A5]'
                  : 'bg-[#1C1810] border-[#D4AF37]/45 text-[#D4AF37]'
              }`}
            >
              {isSessionLocked ? 'Locked' : 'Scoring Live'}
            </span>
          </div>

          <div className="text-xs font-semibold text-[#9CA3AF]">
            {targetDivisionName}
            {activeSession?.round ? ` · Round ${activeSession.round}` : ''}
          </div>

          {resolvedDiscipline === 'kata' && resolvedMode === 'pool_top4' ? (
            <div className="rounded-[12px] bg-[#0C0D10] border border-[#262A33] px-3.5 py-3 flex items-center gap-3">
              <div className="w-9 h-9 rounded-[10px] bg-[#1C1810] border border-[#D4AF37]/40 flex items-center justify-center shrink-0">
                <Users className="w-4 h-4 text-[#D4AF37]" />
              </div>
              <div className="min-w-0">
                <div className="text-base font-black text-[#F5F2EB] truncate">
                  {activeSession?.competitorName || 'Waiting for operator to select competitor…'}
                </div>
                <div className="text-xs text-[#9CA3AF] truncate">
                  {activeSession?.dojo || 'Dojo will sync automatically'}
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-[10px] bg-[#0C0D10] border border-[#262A33] border-l-[3px] border-l-[#DC2626] px-3 py-2">
                <div className="text-[10px] font-extrabold text-[#FCA5A5]">AKA · RED</div>
                <div className="text-xs font-bold text-[#F5F2EB] truncate">{akaName}</div>
              </div>
              <div className="rounded-[10px] bg-[#0C0D10] border border-[#262A33] border-l-[3px] border-l-[#2563EB] px-3 py-2">
                <div className="text-[10px] font-extrabold text-[#93C5FD]">AO · BLUE</div>
                <div className="text-xs font-bold text-[#F5F2EB] truncate">{aoName}</div>
              </div>
            </div>
          )}
        </div>

        {/* FEEDBACK TOAST */}
        {lastFeedback && (
          <div
            className={`rounded-[12px] px-4 py-2.5 text-xs font-extrabold flex items-center gap-2 border ${
              lastFeedback.kind === 'err'
                ? 'bg-[#DC2626]/10 border-[#DC2626]/40 text-[#FCA5A5]'
                : 'bg-[#1C1810] border-[#D4AF37]/45 text-[#D4AF37]'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{lastFeedback.text}</span>
          </div>
        )}

        {/* ==================== KATA POINTS KEYPAD (pool_top4 | 1v1_points) ==================== */}
        {resolvedDiscipline === 'kata' && (resolvedMode === 'pool_top4' || resolvedMode === '1v1_points') && (
          <div className="rounded-[16px] bg-[#14161B] border border-[#262A33] p-5 space-y-4">
            {resolvedMode === '1v1_points' && (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setKataSide('aka')}
                  className={`py-2.5 px-3 rounded-[10px] text-xs font-black border transition-colors truncate ${
                    kataSide === 'aka'
                      ? 'bg-[#DC2626] border-[#DC2626] text-white'
                      : 'bg-[#0C0D10] border-[#262A33] text-[#9CA3AF]'
                  }`}
                >
                  AKA: {akaName}
                </button>
                <button
                  type="button"
                  onClick={() => setKataSide('ao')}
                  className={`py-2.5 px-3 rounded-[10px] text-xs font-black border transition-colors truncate ${
                    kataSide === 'ao'
                      ? 'bg-[#2563EB] border-[#2563EB] text-white'
                      : 'bg-[#0C0D10] border-[#262A33] text-[#9CA3AF]'
                  }`}
                >
                  AO: {aoName}
                </button>
              </div>
            )}

            {/* BIG SCORE READOUT */}
            <div className="rounded-[14px] bg-[#0C0D10] border border-[#D4AF37]/45 py-4 px-5 flex items-center justify-between">
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-[#9CA3AF]">
                  Selected Kata Score · J{judgeSlot}
                </div>
                <div className="text-xs text-[#D4AF37] font-semibold mt-0.5 truncate max-w-[200px]">
                  {resolvedMode === 'pool_top4'
                    ? activeSession?.competitorName || 'Active Competitor'
                    : kataSide === 'aka'
                      ? `AKA · ${akaName}`
                      : `AO · ${aoName}`}
                </div>
              </div>
              <div className="text-5xl font-black font-mono-tabular text-[#D4AF37]">
                {activeKataScore.toFixed(1)}
              </div>
            </div>

            {/* WHOLE NUMBER QUICK-SELECT (5..10) */}
            <div className="space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#9CA3AF]">
                Whole Number (5 – 10)
              </div>
              <div className="grid grid-cols-6 gap-2">
                {WHOLE_NUMBERS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    disabled={isSessionLocked}
                    onClick={() => {
                      setKataWhole(n);
                      if (n === 10) setKataDecimal(0);
                    }}
                    className={`py-3.5 rounded-[10px] font-black text-lg font-mono-tabular border transition-all disabled:opacity-40 ${
                      kataWhole === n
                        ? 'bg-[#D4AF37] border-[#D4AF37] text-[#0C0D10]'
                        : 'bg-[#0C0D10] border-[#262A33] text-[#F5F2EB] hover:border-[#D4AF37]/60'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            {/* DECIMAL BUTTONS (.0 – .9) */}
            <div className="space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[#9CA3AF]">
                Decimal (.0 – .9)
              </div>
              <div className="grid grid-cols-5 gap-2">
                {DECIMAL_DIGITS.map((d) => {
                  const disabled = isSessionLocked || (kataWhole === 10 && d > 0);
                  return (
                    <button
                      key={d}
                      type="button"
                      disabled={disabled}
                      onClick={() => setKataDecimal(d)}
                      className={`py-3 rounded-[10px] font-black text-base font-mono-tabular border transition-all disabled:opacity-30 ${
                        kataDecimal === d
                          ? 'bg-[#1C1810] border-[#D4AF37] text-[#D4AF37]'
                          : 'bg-[#0C0D10] border-[#262A33] text-[#F5F2EB] hover:border-[#D4AF37]/50'
                      }`}
                    >
                      .{d}
                    </button>
                  );
                })}
              </div>
            </div>

            <button
              type="button"
              disabled={sending || isSessionLocked}
              onClick={() => void handleSubmitKataPoints()}
              className="w-full py-4 rounded-[12px] bg-[#D4AF37] hover:bg-[#E0BD4D] disabled:opacity-45 text-[#0C0D10] font-black text-base inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Send className="w-4 h-4" />
              {sending ? 'Submitting…' : `Submit Kata Score (${activeKataScore.toFixed(1)})`}
            </button>
          </div>
        )}

        {/* ==================== KATA 1V1 FLAGS ==================== */}
        {resolvedDiscipline === 'kata' && resolvedMode === '1v1_flags' && (
          <div className="rounded-[16px] bg-[#14161B] border border-[#262A33] p-5 space-y-4">
            <div className="text-xs font-extrabold text-[#D4AF37] flex items-center gap-1.5">
              <Flag className="w-4 h-4" />
              Select Winning Flag (Seat J{judgeSlot})
            </div>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={sending || isSessionLocked}
                onClick={() => void handleSubmitKataFlag('aka')}
                className={`py-8 px-3 rounded-[14px] font-black text-base transition-all disabled:opacity-45 border-2 ${
                  myCurrentDoc?.flag === 'aka'
                    ? 'bg-[#DC2626] border-[#FCA5A5] text-white'
                    : 'bg-[#DC2626] hover:bg-[#B91C1C] border-[#DC2626] text-white'
                }`}
              >
                <div className="text-lg">AKA (Red Flag)</div>
                <div className="text-[11px] font-semibold opacity-90 mt-1 truncate">{akaName}</div>
              </button>
              <button
                type="button"
                disabled={sending || isSessionLocked}
                onClick={() => void handleSubmitKataFlag('ao')}
                className={`py-8 px-3 rounded-[14px] font-black text-base transition-all disabled:opacity-45 border-2 ${
                  myCurrentDoc?.flag === 'ao'
                    ? 'bg-[#2563EB] border-[#93C5FD] text-white'
                    : 'bg-[#2563EB] hover:bg-[#1D4ED8] border-[#2563EB] text-white'
                }`}
              >
                <div className="text-lg">AO (Blue Flag)</div>
                <div className="text-[11px] font-semibold opacity-90 mt-1 truncate">{aoName}</div>
              </button>
            </div>
          </div>
        )}

        {/* ==================== KUMITE CALL PAD (WKF ELECTRONIC JOYSTICK / OPERATOR CONFIRM) ==================== */}
        {resolvedDiscipline === 'kumite' && (
          <div className="space-y-4">
            <div className="rounded-[10px] px-3.5 py-2 text-[11px] font-semibold border bg-[#1C1810] border-[#D4AF37]/40 text-[#D4AF37]">
              {wkfAutoConsensusActive
                ? 'WKF Electronic Mode: 2+ judges tapping the same side & points within 2s pauses the clock, sounds the Yame buzzer, and prompts the table operator to confirm (+1/+2/+3) or dismiss.'
                : 'Calls are sent to the main table operator for confirmation — they will not overwrite the official score automatically.'}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-[16px] bg-[#14161B] border border-[#DC2626]/40 p-3 space-y-2.5">
                <div className="text-center text-xs font-black tracking-wider text-[#FCA5A5] uppercase truncate">
                  AKA · {akaName}
                </div>
                {([1, 2, 3] as JudgePointValue[]).map((pts) => (
                  <button
                    key={pts}
                    type="button"
                    disabled={sending || isSessionLocked}
                    onClick={() => void handleKumiteCall('aka', pts)}
                    className="w-full py-4 rounded-[10px] bg-[#DC2626] hover:bg-[#B91C1C] active:scale-[0.98] text-white font-black text-sm tracking-wide transition-all disabled:opacity-45"
                  >
                    +{pts} {pts === 3 ? 'IPPON' : pts === 2 ? 'WAZA-ARI' : 'YUKO'}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={sending || isSessionLocked}
                  onClick={() => void handleKumitePenaltyCall('aka')}
                  className="w-full py-2.5 rounded-[10px] bg-[#0C0D10] hover:bg-[#DC2626]/15 border border-[#DC2626]/50 text-[#FCA5A5] font-extrabold text-xs transition-colors disabled:opacity-45"
                >
                  Call Chui (AKA)
                </button>
              </div>

              <div className="rounded-[16px] bg-[#14161B] border border-[#2563EB]/40 p-3 space-y-2.5">
                <div className="text-center text-xs font-black tracking-wider text-[#93C5FD] uppercase truncate">
                  AO · {aoName}
                </div>
                {([1, 2, 3] as JudgePointValue[]).map((pts) => (
                  <button
                    key={pts}
                    type="button"
                    disabled={sending || isSessionLocked}
                    onClick={() => void handleKumiteCall('ao', pts)}
                    className="w-full py-4 rounded-[10px] bg-[#2563EB] hover:bg-[#1D4ED8] active:scale-[0.98] text-white font-black text-sm tracking-wide transition-all disabled:opacity-45"
                  >
                    +{pts} {pts === 3 ? 'IPPON' : pts === 2 ? 'WAZA-ARI' : 'YUKO'}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={sending || isSessionLocked}
                  onClick={() => void handleKumitePenaltyCall('ao')}
                  className="w-full py-2.5 rounded-[10px] bg-[#0C0D10] hover:bg-[#2563EB]/15 border border-[#2563EB]/50 text-[#93C5FD] font-extrabold text-xs transition-colors disabled:opacity-45"
                >
                  Call Chui (AO)
                </button>
              </div>
            </div>

            <div className="rounded-[16px] bg-[#14161B] border border-[#262A33] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-extrabold text-[#D4AF37] flex items-center gap-1.5">
                  <Award className="w-4 h-4" />
                  Hantei Decision (Seat J{judgeSlot})
                </span>
                <span className="font-mono-tabular text-[#9CA3AF]">
                  {matScores.filter((s) => s.hantei).length}/5 votes
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={sending || isSessionLocked}
                  onClick={() => void handleHanteiTap('aka')}
                  className={`py-3 rounded-[10px] font-black text-sm border transition-all disabled:opacity-45 ${
                    myCurrentDoc?.hantei === 'aka'
                      ? 'bg-[#DC2626] border-[#DC2626] text-white'
                      : 'bg-[#0C0D10] border-[#DC2626]/40 text-[#FCA5A5]'
                  }`}
                >
                  Hantei AKA
                </button>
                <button
                  type="button"
                  disabled={sending || isSessionLocked}
                  onClick={() => void handleHanteiTap('ao')}
                  className={`py-3 rounded-[10px] font-black text-sm border transition-all disabled:opacity-45 ${
                    myCurrentDoc?.hantei === 'ao'
                      ? 'bg-[#2563EB] border-[#2563EB] text-white'
                      : 'bg-[#0C0D10] border-[#2563EB]/40 text-[#93C5FD]'
                  }`}
                >
                  Hantei AO
                </button>
              </div>
            </div>
          </div>
        )}

        {/* LIVE PANEL STATUS (ALL 5 JUDGES ON THIS MAT) */}
        <div className="rounded-[16px] bg-[#14161B] border border-[#262A33] p-3.5 space-y-2">
          <div className="text-[10px] font-bold uppercase tracking-wider text-[#9CA3AF]">
            Live Mat {matNumber} Panel · {matScores.length}/5 Submitted
          </div>
          <div className="grid grid-cols-5 gap-2">
            {([1, 2, 3, 4, 5] as JudgeSlot[]).map((slot) => {
              const docForSlot = matScores.find((d) => d.judgeId === slot);
              const isMe = slot === judgeSlot;
              return (
                <div
                  key={slot}
                  className={`rounded-[8px] border px-1.5 py-2 text-center ${
                    docForSlot
                      ? 'bg-[#1C1810] border-[#D4AF37]/50 text-[#D4AF37]'
                      : isMe
                        ? 'bg-[#0C0D10] border-[#D4AF37]/30 text-[#F5F2EB]'
                        : 'bg-[#0C0D10] border-[#262A33] text-[#6B7280]'
                  }`}
                >
                  <div className="text-[10px] font-bold">J{slot}</div>
                  <div className="text-[11px] font-mono-tabular font-black mt-0.5 truncate">
                    {docForSlot
                      ? docForSlot.flag
                        ? docForSlot.flag.toUpperCase()
                        : docForSlot.call
                          ? docForSlot.call.replace(/\s.*/, '')
                          : typeof docForSlot.score === 'number'
                            ? docForSlot.score.toFixed(1)
                            : 'IN'
                      : '—'}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </main>
    </div>
  );
}
