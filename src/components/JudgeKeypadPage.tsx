import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  Flag,
  MapPin,
  Send,
  ShieldCheck,
  Swords,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type {
  Bout,
  BoutSide,
  Bracket,
  JudgeConsensusEvent,
  JudgeHanteiVote,
  JudgePointTap,
  JudgePointValue,
  JudgeRuntimeConfig,
  JudgeSlot,
  TournamentState,
} from '../types';
import { getBoutRoundLabel, type LiveArenaSnapshot } from '../utils/arenaSync';
import { playTone } from '../utils/audio';
import {
  fetchJudgeState,
  sendJudgeHantei,
  sendJudgeKata,
  sendJudgeTap,
  subscribeJudgeChannel,
} from '../utils/judgeSync';
import { getActiveMatNames, loadTatamiConfig } from '../utils/tatamiConfig';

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

export function getJudgeKeypadHref(tatami?: string, seat?: JudgeSlot): string {
  if (typeof window === 'undefined') {
    const parts = ['judge=1'];
    if (tatami) parts.push(`tatami=${encodeURIComponent(tatami)}`);
    if (seat) parts.push(`seat=${seat}`);
    return `?${parts.join('&')}#${parts.join('&')}`;
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('judge', '1');
    if (tatami) url.searchParams.set('tatami', tatami);
    else url.searchParams.delete('tatami');
    if (seat) url.searchParams.set('seat', String(seat));
    else url.searchParams.delete('seat');
    const hashParts = ['judge=1'];
    if (tatami) hashParts.push(`tatami=${encodeURIComponent(tatami)}`);
    if (seat) hashParts.push(`seat=${seat}`);
    url.hash = hashParts.join('&');
    return url.toString();
  } catch {
    return '?judge=1#judge=1';
  }
}

export function openJudgeKeypadWindow(tatami?: string, seat?: JudgeSlot): Window | null {
  if (typeof window === 'undefined') return null;
  const href = getJudgeKeypadHref(tatami, seat);
  const width = Math.min(540, window.screen.availWidth);
  const height = Math.min(880, window.screen.availHeight);
  const left = Math.floor((window.screen.availWidth - width) / 2);
  const top = Math.floor((window.screen.availHeight - height) / 2);
  return window.open(
    href,
    'KAAI_JUDGE_KEYPAD',
    `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes`,
  );
}

function getInitialTatami(mats: string[]): string {
  if (typeof window === 'undefined') return mats[0] ?? 'Tatami 1';
  try {
    const t = new URLSearchParams(window.location.search).get('tatami');
    if (t && t.trim()) return t.trim();
  } catch {
    // ignore
  }
  const m = (window.location.hash || '').match(/tatami=([^&]+)/);
  if (m && m[1]) {
    try {
      return decodeURIComponent(m[1]);
    } catch {
      return m[1];
    }
  }
  return mats[0] ?? 'Tatami 1';
}

function getInitialSeat(): JudgeSlot {
  if (typeof window !== 'undefined') {
    try {
      const s = Number(new URLSearchParams(window.location.search).get('seat'));
      if ([1, 2, 3, 4, 5].includes(s)) return s as JudgeSlot;
    } catch {
      // ignore
    }
    const m = (window.location.hash || '').match(/seat=([1-5])/);
    if (m && m[1]) return Number(m[1]) as JudgeSlot;
    try {
      const saved = Number(window.localStorage.getItem(JUDGE_SEAT_STORAGE_KEY));
      if ([1, 2, 3, 4, 5].includes(saved)) return saved as JudgeSlot;
    } catch {
      // ignore
    }
  }
  return 1;
}

export function JudgeKeypadPage() {
  const mats = useMemo(() => getActiveMatNames(loadTatamiConfig()), []);
  const [selectedMat, setSelectedMat] = useState<string>(() => getInitialTatami(mats));
  const [judgeSlot, setJudgeSlot] = useState<JudgeSlot>(() => getInitialSeat());
  const [modeTab, setModeTab] = useState<'kumite' | 'kata'>('kumite');

  const [state, setState] = useState<TournamentState>({
    kataDivisions: [],
    kumiteDivisions: [],
    athletes: [],
    brackets: [],
  });
  const [arenaSnapshot, setArenaSnapshot] = useState<LiveArenaSnapshot | null>(null);
  const [config, setConfig] = useState<JudgeRuntimeConfig>({
    judgeKeypadsEnabled: false,
    twoSecondSyncRuleEnabled: false,
    syncWindowMs: 2000,
  });
  const [taps, setTaps] = useState<JudgePointTap[]>([]);
  const [consensuses, setConsensuses] = useState<JudgeConsensusEvent[]>([]);
  const [hanteiVotes, setHanteiVotes] = useState<JudgeHanteiVote[]>([]);
  const [wsConnected, setWsConnected] = useState(false);

  const [kataSide, setKataSide] = useState<BoutSide>('aka');
  const [kataScoreInput, setKataScoreInput] = useState('');
  const [sending, setSending] = useState(false);
  const [lastFeedback, setLastFeedback] = useState<{ text: string; kind: 'ok' | 'consensus' | 'err' } | null>(null);

  const seenConsensusRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    try {
      window.localStorage.setItem(JUDGE_SEAT_STORAGE_KEY, String(judgeSlot));
    } catch {
      // ignore
    }
  }, [judgeSlot]);

  useEffect(() => {
    if (!lastFeedback) return;
    const t = window.setTimeout(() => setLastFeedback(null), 3200);
    return () => window.clearTimeout(t);
  }, [lastFeedback]);

  useEffect(() => {
    let cancelled = false;
    const syncOnce = async () => {
      try {
        const res = await fetchJudgeState({ tatami: selectedMat });
        if (!res || cancelled) return;
        setState(res.state);
        setConfig(res.config);
        setTaps(res.taps);
        setConsensuses(res.consensuses);
        setHanteiVotes(res.hanteiVotes);
        if (res.arenaSnapshot) setArenaSnapshot(res.arenaSnapshot);
      } catch {
        // retry on next interval
      }
    };

    void syncOnce();
    const unsub = subscribeJudgeChannel({
      onInit: ({ config: cfg, taps: t, consensuses: c, hanteiVotes: hv, arenaSnapshot: snap }) => {
        setConfig(cfg);
        setTaps(t);
        setConsensuses(c);
        setHanteiVotes(hv);
        c.forEach((ev) => seenConsensusRef.current.add(ev.id));
        if (snap) setArenaSnapshot(snap);
      },
      onSettingsUpdated: (cfg) => setConfig(cfg),
      onTap: ({ consensus, taps: t, consensuses: c }) => {
        setTaps(t);
        setConsensuses(c);
        if (consensus && !seenConsensusRef.current.has(consensus.id)) {
          seenConsensusRef.current.add(consensus.id);
          if (consensus.tatami === selectedMat) {
            playTone(1046.5, 110, 0, 0.25, 'triangle');
            setLastFeedback({
              text: `2s SYNC CONFIRMED: J${consensus.judgeSlots.join('+J')} → ${consensus.side.toUpperCase()} +${consensus.points}`,
              kind: 'consensus',
            });
          }
        }
      },
      onHanteiUpdated: (hv) => setHanteiVotes(hv),
      onCleared: ({ taps: t, consensuses: c, hanteiVotes: hv }) => {
        setTaps(t);
        setConsensuses(c);
        setHanteiVotes(hv);
      },
      onArenaUpdate: (snap) => {
        if (snap) setArenaSnapshot(snap);
      },
      onConnectionChange: setWsConnected,
    });

    const poll = window.setInterval(() => {
      void syncOnce();
    }, 3500);

    return () => {
      cancelled = true;
      unsub();
      window.clearInterval(poll);
    };
  }, [selectedMat]);

  const matUpcoming = useMemo(() => {
    const items: Array<{ bout: Bout; bracket: Bracket }> = [];
    for (const br of state.brackets) {
      if ((br.tatami ?? '') !== selectedMat) continue;
      if (br.discipline === 'kata' && (br.kataMode ?? 'pool') === 'pool') continue;
      for (const round of br.rounds) {
        for (const bout of round) {
          if (!bout.isBye && !bout.winner && bout.aka && bout.ao) {
            items.push({ bout, bracket: br });
          }
        }
      }
    }
    return items.sort((a, b) => {
      const aActive = a.bout.status === 'in_progress' ? 0 : 1;
      const bActive = b.bout.status === 'in_progress' ? 0 : 1;
      return aActive - bActive || a.bout.number - b.bout.number;
    });
  }, [state.brackets, selectedMat]);

  const liveBout = useMemo(() => {
    const arenaBout = arenaSnapshot?.bout ?? null;
    if (arenaBout) {
      const matchingBracket = state.brackets.find((br) => br.id === arenaBout.bracketId);
      const arenaMat = matchingBracket?.tatami ?? null;
      if (!arenaMat || arenaMat === selectedMat) {
        return {
          bout: arenaBout,
          divisionName: arenaSnapshot?.divisionName ?? matchingBracket?.divisionName ?? '',
          roundLabel:
            arenaSnapshot?.roundLabel ??
            (matchingBracket
              ? getBoutRoundLabel(arenaBout, matchingBracket.rounds.length)
              : `Round ${arenaBout.round}`),
          kumite: arenaSnapshot?.kumite ?? null,
        };
      }
    }
    const top = matUpcoming[0];
    if (!top) return null;
    return {
      bout: top.bout,
      divisionName: top.bracket.divisionName,
      roundLabel: getBoutRoundLabel(top.bout, top.bracket.rounds.length),
      kumite: {
        akaScore: top.bout.akaScore,
        aoScore: top.bout.aoScore,
        remainingSeconds: top.bout.remainingSeconds,
      },
    };
  }, [arenaSnapshot, state.brackets, selectedMat, matUpcoming]);

  const activeBoutId = liveBout?.bout.id ?? null;

  const myHanteiVote = useMemo(
    () =>
      hanteiVotes.find(
        (v) =>
          v.tatami === selectedMat &&
          v.judgeSlot === judgeSlot &&
          (!activeBoutId || !v.boutId || v.boutId === activeBoutId),
      )?.side ?? null,
    [hanteiVotes, selectedMat, judgeSlot, activeBoutId],
  );

  const recentTapsForMat = useMemo(() => {
    const now = Date.now();
    return taps
      .filter(
        (t) =>
          t.tatami === selectedMat &&
          (!activeBoutId || !t.boutId || t.boutId === activeBoutId) &&
          now - t.createdAt < 6000,
      )
      .slice(0, 8);
  }, [taps, selectedMat, activeBoutId]);

  const recentConsensuses = useMemo(
    () =>
      consensuses
        .filter(
          (c) =>
            c.tatami === selectedMat &&
            (!activeBoutId || !c.boutId || c.boutId === activeBoutId),
        )
        .slice(0, 4),
    [consensuses, selectedMat, activeBoutId],
  );

  async function handleKumiteTap(side: BoutSide, points: JudgePointValue) {
    if (sending) return;
    setSending(true);
    try {
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(45);
        } catch {
          // ignore
        }
      }
      playTone(side === 'aka' ? 740 : 620, 75, 0, 0.2, 'sine');
      const res = await sendJudgeTap({
        tatami: selectedMat,
        boutId: activeBoutId,
        judgeSlot,
        side,
        points,
      });
      if (res.consensus) {
        seenConsensusRef.current.add(res.consensus.id);
        setLastFeedback({
          text: `2s SYNC CONFIRMED! J${res.consensus.judgeSlots.join('+J')} → ${side.toUpperCase()} +${points}`,
          kind: 'consensus',
        });
      } else {
        const label = points === 3 ? 'Ippon' : points === 2 ? 'Waza-ari' : 'Yuko';
        setLastFeedback({
          text: `Sent ${side.toUpperCase()} +${points} (${label})`,
          kind: 'ok',
        });
      }
    } catch (err) {
      setLastFeedback({
        text: err instanceof Error ? err.message : 'Failed to send tap.',
        kind: 'err',
      });
    } finally {
      setSending(false);
    }
  }

  async function handleHanteiTap(side: BoutSide) {
    const nextSide = myHanteiVote === side ? null : side;
    try {
      playTone(800, 70, 0, 0.18, 'triangle');
      const votes = await sendJudgeHantei({
        tatami: selectedMat,
        boutId: activeBoutId,
        judgeSlot,
        side: nextSide,
      });
      setHanteiVotes(votes);
      setLastFeedback({
        text: nextSide ? `Hantei vote sent: ${nextSide.toUpperCase()}` : 'Hantei vote cleared',
        kind: 'ok',
      });
    } catch (err) {
      setLastFeedback({
        text: err instanceof Error ? err.message : 'Failed to send Hantei.',
        kind: 'err',
      });
    }
  }

  async function handleSendKataScore(e: React.FormEvent) {
    e.preventDefault();
    const raw = kataScoreInput.trim();
    if (!raw) return;
    let parsed = parseFloat(raw);
    if (Number.isNaN(parsed)) return;
    if (!raw.includes('.') && /^\d{2}$/.test(raw)) {
      parsed = parsed / 10;
    }
    const clamped = Math.round(Math.max(0, Math.min(10, parsed)) * 10) / 10;
    try {
      await sendJudgeKata({
        tatami: selectedMat,
        boutId: activeBoutId,
        judgeSlot,
        side: kataSide,
        score: clamped,
      });
      setKataScoreInput('');
      setLastFeedback({
        text: `Sent Kata Score: ${kataSide.toUpperCase()} ${clamped.toFixed(1)}`,
        kind: 'ok',
      });
    } catch (err) {
      setLastFeedback({
        text: err instanceof Error ? err.message : 'Failed to send Kata score.',
        kind: 'err',
      });
    }
  }

  async function handleSendKataFlag(flagSide: BoutSide) {
    try {
      await sendJudgeKata({
        tatami: selectedMat,
        boutId: activeBoutId,
        judgeSlot,
        side: flagSide,
        flagSide,
      });
      setLastFeedback({
        text: `Sent Kata Flag: ${flagSide.toUpperCase()}`,
        kind: 'ok',
      });
    } catch (err) {
      setLastFeedback({
        text: err instanceof Error ? err.message : 'Failed to send Kata flag.',
        kind: 'err',
      });
    }
  }

  const remainingSec = liveBout?.kumite?.remainingSeconds ?? 0;
  const clockLabel = `${String(Math.floor(remainingSec / 60)).padStart(2, '0')}:${String(remainingSec % 60).padStart(2, '0')}`;

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex flex-col font-sans select-none">
      {/* TOP BAR */}
      <header className="sticky top-0 z-40 bg-[#0B1120]/95 backdrop-blur-md border-b border-slate-800 px-4 py-3">
        <div className="max-w-2xl mx-auto flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/50 flex items-center justify-center">
              <Swords className="w-4 h-4 text-blue-400" />
            </div>
            <div>
              <div className="text-xs font-black tracking-wide text-white uppercase">
                Corner Judge Keypad
              </div>
              <div className="text-[11px] text-slate-400">
                {judgeSlot === 5 ? 'Judge 5 · Shushin' : `Corner Judge ${judgeSlot}`}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                config.twoSecondSyncRuleEnabled
                  ? 'bg-emerald-950/60 border-emerald-500/60 text-emerald-300'
                  : 'bg-slate-900 border-slate-700 text-slate-400'
              }`}
            >
              <Zap className="w-3 h-3" />
              {config.twoSecondSyncRuleEnabled ? '2s Sync ON' : '2s Sync OFF'}
            </span>

            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
                wsConnected
                  ? 'bg-blue-950/60 border-blue-600/60 text-blue-300'
                  : 'bg-amber-950/60 border-amber-700/60 text-amber-300'
              }`}
            >
              {wsConnected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
              {wsConnected ? 'Live' : 'Poll'}
            </span>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-2xl mx-auto p-4 space-y-4">
        {/* SEAT & MAT SELECTOR */}
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-xl bg-[#0F1624] border border-slate-800 p-3">
            <label className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1 mb-1">
              <MapPin className="w-3 h-3 text-blue-400" />
              Tatami Mat
            </label>
            <select
              value={selectedMat}
              onChange={(e) => setSelectedMat(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs font-bold bg-slate-950 border border-slate-700 rounded-lg text-white"
            >
              {mats.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-xl bg-[#0F1624] border border-slate-800 p-3">
            <label className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1 mb-1">
              <ShieldCheck className="w-3 h-3 text-amber-400" />
              My Judge Role
            </label>
            <select
              value={judgeSlot}
              onChange={(e) => setJudgeSlot(Number(e.target.value) as JudgeSlot)}
              className="w-full px-2.5 py-1.5 text-xs font-bold bg-slate-950 border border-slate-700 rounded-lg text-amber-300"
            >
              <option value={1}>Judge 1 (Corner)</option>
              <option value={2}>Judge 2 (Corner)</option>
              <option value={3}>Judge 3 (Corner)</option>
              <option value={4}>Judge 4 (Corner)</option>
              <option value={5}>Judge 5 (Shushin)</option>
            </select>
          </div>
        </div>

        {/* ACTIVE BOUT CARD */}
        <div className="rounded-2xl bg-[#0F1624] border border-slate-800 p-4 space-y-3">
          {liveBout ? (
            <>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-bold text-slate-300 truncate">
                  Bout {liveBout.bout.number} · {liveBout.divisionName}
                </span>
                <span className="font-mono-tabular font-black text-amber-300 shrink-0">
                  {clockLabel}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-red-950/60 border border-red-800/70 px-3 py-2 flex items-center justify-between">
                  <div className="min-w-0">
                    <div className="text-[10px] font-extrabold text-red-300">AKA</div>
                    <div className="text-sm font-extrabold text-white truncate">
                      {liveBout.bout.aka?.name ?? 'TBD'}
                    </div>
                  </div>
                  <span className="text-2xl font-black font-mono-tabular text-white pl-2">
                    {liveBout.kumite?.akaScore ?? liveBout.bout.akaScore}
                  </span>
                </div>
                <div className="rounded-xl bg-blue-950/60 border border-blue-800/70 px-3 py-2 flex items-center justify-between">
                  <div className="min-w-0">
                    <div className="text-[10px] font-extrabold text-blue-300">AO</div>
                    <div className="text-sm font-extrabold text-white truncate">
                      {liveBout.bout.ao?.name ?? 'TBD'}
                    </div>
                  </div>
                  <span className="text-2xl font-black font-mono-tabular text-white pl-2">
                    {liveBout.kumite?.aoScore ?? liveBout.bout.aoScore}
                  </span>
                </div>
              </div>
            </>
          ) : (
            <div className="text-center py-3 text-xs text-slate-400">
              Waiting for an active bout on {selectedMat}...
            </div>
          )}
        </div>

        {/* FEEDBACK TOAST */}
        {lastFeedback && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs font-extrabold flex items-center gap-2 border ${
              lastFeedback.kind === 'consensus'
                ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                : lastFeedback.kind === 'err'
                  ? 'bg-rose-950/70 border-rose-500 text-rose-200'
                  : 'bg-blue-950/60 border-blue-500/60 text-blue-200'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{lastFeedback.text}</span>
          </div>
        )}

        {/* MODE SWITCH */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-900 border border-slate-800">
          <button
            type="button"
            onClick={() => setModeTab('kumite')}
            className={`py-2 rounded-lg text-xs font-extrabold transition-colors ${
              modeTab === 'kumite'
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Kumite + Hantei
          </button>
          <button
            type="button"
            onClick={() => setModeTab('kata')}
            className={`py-2 rounded-lg text-xs font-extrabold transition-colors ${
              modeTab === 'kata'
                ? 'bg-violet-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Kata (Points / Flags)
          </button>
        </div>

        {modeTab === 'kumite' ? (
          <>
            {/* KUMITE SCORING KEYPADS */}
            <div className="grid grid-cols-2 gap-3">
              {/* AKA COLUMN */}
              <div className="rounded-2xl bg-red-950/35 border border-red-800/70 p-3 space-y-2.5">
                <div className="text-center text-xs font-black tracking-wider text-red-300 uppercase">
                  AKA · RED
                </div>
                {(
                  [
                    { pts: 1, label: '+1 YUKO' },
                    { pts: 2, label: '+2 WAZA-ARI' },
                    { pts: 3, label: '+3 IPPON' },
                  ] as const
                ).map((btn) => (
                  <button
                    key={btn.pts}
                    type="button"
                    disabled={sending}
                    onClick={() => void handleKumiteTap('aka', btn.pts)}
                    className="w-full py-5 rounded-xl bg-red-600 hover:bg-red-500 active:scale-[0.98] text-white font-black text-base tracking-wide shadow-lg border border-red-400/50 transition-all disabled:opacity-60"
                  >
                    {btn.label}
                  </button>
                ))}
              </div>

              {/* AO COLUMN */}
              <div className="rounded-2xl bg-blue-950/35 border border-blue-800/70 p-3 space-y-2.5">
                <div className="text-center text-xs font-black tracking-wider text-blue-300 uppercase">
                  AO · BLUE
                </div>
                {(
                  [
                    { pts: 1, label: '+1 YUKO' },
                    { pts: 2, label: '+2 WAZA-ARI' },
                    { pts: 3, label: '+3 IPPON' },
                  ] as const
                ).map((btn) => (
                  <button
                    key={btn.pts}
                    type="button"
                    disabled={sending}
                    onClick={() => void handleKumiteTap('ao', btn.pts)}
                    className="w-full py-5 rounded-xl bg-blue-600 hover:bg-blue-500 active:scale-[0.98] text-white font-black text-base tracking-wide shadow-lg border border-blue-400/50 transition-all disabled:opacity-60"
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>

            {/* HANTEI VOTE PANEL */}
            <div className="rounded-2xl bg-[#0F1624] border border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-extrabold text-amber-300 flex items-center gap-1.5">
                  <Award className="w-4 h-4" />
                  Hantei Decision Vote (Seat J{judgeSlot})
                </span>
                <span className="font-mono-tabular text-slate-400">
                  {hanteiVotes.filter((v) => v.tatami === selectedMat).length}/5 votes in
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => void handleHanteiTap('aka')}
                  className={`py-3 rounded-xl font-black text-sm border transition-all ${
                    myHanteiVote === 'aka'
                      ? 'bg-red-600 border-red-300 text-white ring-2 ring-red-400'
                      : 'bg-red-950/40 border-red-800/70 text-red-200 hover:bg-red-900/50'
                  }`}
                >
                  Hantei AKA
                </button>
                <button
                  type="button"
                  onClick={() => void handleHanteiTap('ao')}
                  className={`py-3 rounded-xl font-black text-sm border transition-all ${
                    myHanteiVote === 'ao'
                      ? 'bg-blue-600 border-blue-300 text-white ring-2 ring-blue-400'
                      : 'bg-blue-950/40 border-blue-800/70 text-blue-200 hover:bg-blue-900/50'
                  }`}
                >
                  Hantei AO
                </button>
              </div>
            </div>

            {/* RECENT PANEL ACTIVITY */}
            {(recentConsensuses.length > 0 || recentTapsForMat.length > 0) && (
              <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 space-y-2 text-[11px]">
                <div className="font-bold text-slate-400 uppercase tracking-wider">
                  Live Mat Sync Feed
                </div>
                {recentConsensuses.map((c) => (
                  <div
                    key={c.id}
                    className="px-2.5 py-1.5 rounded bg-emerald-950/50 border border-emerald-700/60 text-emerald-200 font-bold"
                  >
                    2s Sync Confirmed: J{c.judgeSlots.join(' + J')} → {c.side.toUpperCase()} +{c.points}
                  </div>
                ))}
                <div className="flex flex-wrap gap-1.5">
                  {recentTapsForMat.map((t) => (
                    <span
                      key={t.id}
                      className={`px-2 py-0.5 rounded font-mono-tabular font-bold border ${
                        t.side === 'aka'
                          ? 'bg-red-950/50 border-red-800 text-red-200'
                          : 'bg-blue-950/50 border-blue-800 text-blue-200'
                      }`}
                    >
                      J{t.judgeSlot}: {t.side.toUpperCase()} +{t.points}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : (
          /* KATA MODE */
          <div className="space-y-4">
            <form
              onSubmit={handleSendKataScore}
              className="rounded-2xl bg-[#0F1624] border border-slate-800 p-4 space-y-3"
            >
              <div className="text-xs font-extrabold text-violet-300">
                Kata Point Score (Seat J{judgeSlot})
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setKataSide('aka')}
                  className={`py-2 rounded-lg text-xs font-extrabold border ${
                    kataSide === 'aka'
                      ? 'bg-red-600 border-red-400 text-white'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  AKA (Red)
                </button>
                <button
                  type="button"
                  onClick={() => setKataSide('ao')}
                  className={`py-2 rounded-lg text-xs font-extrabold border ${
                    kataSide === 'ao'
                      ? 'bg-blue-600 border-blue-400 text-white'
                      : 'bg-slate-900 border-slate-700 text-slate-300'
                  }`}
                >
                  AO (Blue)
                </button>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  maxLength={4}
                  value={kataScoreInput}
                  onChange={(e) => setKataScoreInput(e.target.value.replace(/[^\d.]/g, ''))}
                  placeholder="Enter 85 for 8.5"
                  className="flex-1 px-4 py-3 text-lg font-mono-tabular font-black text-center bg-slate-950 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-violet-400"
                />
                <button
                  type="submit"
                  className="px-5 py-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5"
                >
                  <Send className="w-4 h-4" />
                  Send
                </button>
              </div>
            </form>

            <div className="rounded-2xl bg-[#0F1624] border border-slate-800 p-4 space-y-3">
              <div className="text-xs font-extrabold text-amber-300 flex items-center gap-1.5">
                <Flag className="w-4 h-4" />
                Kata Flag Decision (Seat J{judgeSlot})
              </div>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => void handleSendKataFlag('aka')}
                  className="py-4 rounded-xl bg-red-600 hover:bg-red-500 text-white font-black text-sm border border-red-400/60"
                >
                  AKA Red Flag
                </button>
                <button
                  type="button"
                  onClick={() => void handleSendKataFlag('ao')}
                  className="py-4 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-black text-sm border border-blue-400/60"
                >
                  AO Blue Flag
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
