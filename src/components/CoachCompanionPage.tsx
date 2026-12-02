import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HeartPulse,
  MapPin,
  MessageSquare,
  Send,
  ShieldAlert,
  Swords,
  Video,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import type {
  Bout,
  BoutSide,
  Bracket,
  CoachRequest,
  CoachRequestType,
  TournamentState,
} from '../types';
import { getBoutRoundLabel, type LiveArenaSnapshot } from '../utils/arenaSync';
import { playTone } from '../utils/audio';
import {
  fetchCoachState,
  submitCoachRequest,
  subscribeCoachChannel,
} from '../utils/coachSync';
import { getActiveMatNames, loadTatamiConfig } from '../utils/tatamiConfig';

const COACH_PROFILE_KEY = 'kaai_coach_profile_v1';

export function isCoachCompanionMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const search = new URLSearchParams(window.location.search);
    if (search.get('coach') === '1') return true;
  } catch {
    // ignore
  }
  const hash = window.location.hash || '';
  if (hash.includes('coach=1') || hash.includes('/coach')) return true;
  if (window.name === 'KAAI_COACH_COMPANION') return true;
  return false;
}

export function getCoachCompanionHref(tatami?: string): string {
  if (typeof window === 'undefined') {
    return tatami ? `?coach=1&tatami=${encodeURIComponent(tatami)}#coach=1` : '?coach=1#coach=1';
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('coach', '1');
    if (tatami) {
      url.searchParams.set('tatami', tatami);
      url.hash = `coach=1&tatami=${encodeURIComponent(tatami)}`;
    } else {
      url.searchParams.delete('tatami');
      url.hash = 'coach=1';
    }
    return url.toString();
  } catch {
    return '?coach=1#coach=1';
  }
}

export function openCoachCompanionWindow(tatami?: string): Window | null {
  if (typeof window === 'undefined') return null;
  const href = getCoachCompanionHref(tatami);
  const width = Math.min(480, window.screen.availWidth);
  const height = Math.min(860, window.screen.availHeight);
  const left = Math.floor((window.screen.availWidth - width) / 2);
  const top = Math.floor((window.screen.availHeight - height) / 2);
  return window.open(
    href,
    'KAAI_COACH_COMPANION',
    `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes`,
  );
}

function getInitialTatamiParam(mats: string[]): string {
  if (typeof window === 'undefined') return mats[0] ?? 'Tatami 1';
  try {
    const search = new URLSearchParams(window.location.search);
    const t = search.get('tatami');
    if (t && t.trim()) return t.trim();
  } catch {
    // ignore
  }
  const hash = window.location.hash || '';
  const match = hash.match(/tatami=([^&]+)/);
  if (match && match[1]) {
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }
  return mats[0] ?? 'Tatami 1';
}

export function CoachCompanionPage() {
  const mats = useMemo(() => getActiveMatNames(loadTatamiConfig()), []);
  const [selectedMat, setSelectedMat] = useState<string>(() => getInitialTatamiParam(mats));
  const [selectedSide, setSelectedSide] = useState<BoutSide>('aka');
  const [coachName, setCoachName] = useState<string>(() => {
    try {
      const raw = window.localStorage.getItem(COACH_PROFILE_KEY);
      return raw ? ((JSON.parse(raw) as { coachName?: string }).coachName ?? '') : '';
    } catch {
      return '';
    }
  });
  const [dojo, setDojo] = useState<string>(() => {
    try {
      const raw = window.localStorage.getItem(COACH_PROFILE_KEY);
      return raw ? ((JSON.parse(raw) as { dojo?: string }).dojo ?? '') : '';
    } catch {
      return '';
    }
  });
  const [customNote, setCustomNote] = useState('');
  const [state, setState] = useState<TournamentState>({
    kataDivisions: [],
    kumiteDivisions: [],
    athletes: [],
    brackets: [],
  });
  const [arenaSnapshot, setArenaSnapshot] = useState<LiveArenaSnapshot | null>(null);
  const [requests, setRequests] = useState<CoachRequest[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [submittingType, setSubmittingType] = useState<CoachRequestType | null>(null);
  const [kikenArmed, setKikenArmed] = useState(false);
  const [feedback, setFeedback] = useState<{ msg: string; kind: 'ok' | 'err' } | null>(null);

  const prevStatusMapRef = useRef<Map<string, string>>(new Map());

  useEffect(() => {
    try {
      window.localStorage.setItem(
        COACH_PROFILE_KEY,
        JSON.stringify({ coachName, dojo }),
      );
    } catch {
      // ignore
    }
  }, [coachName, dojo]);

  useEffect(() => {
    if (!kikenArmed) return;
    const t = window.setTimeout(() => setKikenArmed(false), 4000);
    return () => window.clearTimeout(t);
  }, [kikenArmed]);

  useEffect(() => {
    if (!feedback) return;
    const t = window.setTimeout(() => setFeedback(null), 4000);
    return () => window.clearTimeout(t);
  }, [feedback]);

  useEffect(() => {
    let cancelled = false;
    const syncOnce = async () => {
      try {
        const res = await fetchCoachState();
        if (!res || cancelled) return;
        setState(res.state);
        setRequests(res.requests);
        if (res.arenaSnapshot) setArenaSnapshot(res.arenaSnapshot);
      } catch {
        // retry on next interval
      }
    };

    void syncOnce();
    const unsubWs = subscribeCoachChannel({
      onInit: ({ requests: initReqs, arenaSnapshot: initArena }) => {
        setRequests(initReqs);
        if (initArena) setArenaSnapshot(initArena);
      },
      onRequestCreated: (_req, all) => setRequests(all),
      onRequestUpdated: (_req, all) => setRequests(all),
      onRequestsCleared: (all) => setRequests(all),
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
      unsubWs();
      window.clearInterval(poll);
    };
  }, []);

  // Notify coach with tone + vibrate when table updates a request status
  useEffect(() => {
    for (const req of requests) {
      if (req.tatami !== selectedMat) continue;
      const prev = prevStatusMapRef.current.get(req.id);
      if (prev === 'pending' && req.status !== 'pending') {
        if (req.status === 'accepted') {
          playTone(880, 140, 0, 0.3, 'triangle');
          playTone(1318.5, 220, 0.14, 0.3, 'triangle');
        } else {
          playTone(440, 180, 0, 0.25, 'sine');
        }
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          try {
            navigator.vibrate(req.status === 'accepted' ? [120, 80, 180] : [200]);
          } catch {
            // ignore
          }
        }
      }
      prevStatusMapRef.current.set(req.id, req.status);
    }
  }, [requests, selectedMat]);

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

  // Determine the live bout for this mat (prefer live arena snapshot if it belongs to this mat or matches current mat bout)
  const liveBoutContext = useMemo(() => {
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
          isLiveArena: true,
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
      isLiveArena: false,
      kumite: {
        akaScore: top.bout.akaScore,
        aoScore: top.bout.aoScore,
        akaPenalties: top.bout.akaPenalties,
        aoPenalties: top.bout.aoPenalties,
        akaSenshu: top.bout.akaSenshu,
        aoSenshu: top.bout.aoSenshu,
        akaVrCard: true,
        aoVrCard: true,
        remainingSeconds: top.bout.remainingSeconds,
        timerRunning: false,
        atoshiBarakuSeconds: top.bout.atoshiBarakuSeconds,
        pointGap: top.bout.pointGap,
      },
    };
  }, [arenaSnapshot, state.brackets, selectedMat, matUpcoming]);

  const myMatRequests = useMemo(
    () => requests.filter((r) => r.tatami === selectedMat).slice(0, 12),
    [requests, selectedMat],
  );

  const pendingVrForSide = useMemo(
    () =>
      myMatRequests.some(
        (r) =>
          r.status === 'pending' &&
          r.type === 'vr' &&
          r.side === selectedSide &&
          (!liveBoutContext?.bout?.id || r.boutId === liveBoutContext.bout.id),
      ),
    [myMatRequests, selectedSide, liveBoutContext?.bout?.id],
  );

  const vrCardAvailable =
    selectedSide === 'aka'
      ? (liveBoutContext?.kumite?.akaVrCard ?? true)
      : (liveBoutContext?.kumite?.aoVrCard ?? true);

  async function handleSend(type: CoachRequestType, explicitNote?: string) {
    if (submittingType) return;
    setSubmittingType(type);
    setFeedback(null);
    try {
      const req = await submitCoachRequest({
        tatami: selectedMat,
        boutId: liveBoutContext?.bout?.id ?? null,
        boutNumber: liveBoutContext?.bout?.number ?? null,
        divisionName: liveBoutContext?.divisionName ?? null,
        side: selectedSide,
        type,
        coachName: coachName.trim() || `${selectedSide.toUpperCase()} Coach`,
        dojo: dojo.trim(),
        note: explicitNote ?? customNote.trim(),
      });
      setRequests((prev) => [req, ...prev.filter((r) => r.id !== req.id)].slice(0, 100));
      if (type === 'note') setCustomNote('');
      if (type === 'kiken') setKikenArmed(false);
      playTone(880, 100, 0, 0.25, 'sine');
      setFeedback({
        msg: `${type.toUpperCase()} signal sent to ${selectedMat} table.`,
        kind: 'ok',
      });
    } catch (err) {
      setFeedback({
        msg: err instanceof Error ? err.message : 'Failed to send request.',
        kind: 'err',
      });
    } finally {
      setSubmittingType(null);
    }
  }

  const remainingSec = liveBoutContext?.kumite?.remainingSeconds ?? 0;
  const clockMins = String(Math.floor(remainingSec / 60)).padStart(2, '0');
  const clockSecs = String(remainingSec % 60).padStart(2, '0');

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex flex-col font-sans">
      {/* HEADER */}
      <header className="sticky top-0 z-40 bg-[#0B1120]/95 backdrop-blur-md border-b border-slate-800 px-4 py-3">
        <div className="flex items-center justify-between gap-3 max-w-xl mx-auto">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-500/50 flex items-center justify-center shrink-0">
              <Swords className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-extrabold tracking-widest uppercase text-emerald-400">
                Coach Ringside Remote
              </div>
              <h1 className="text-sm font-extrabold text-white truncate">
                {selectedMat} · Mat Table Link
              </h1>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
              wsConnected
                ? 'bg-emerald-950/70 border-emerald-600/60 text-emerald-300'
                : 'bg-slate-900 border-slate-700 text-slate-400'
            }`}
          >
            {wsConnected ? <Wifi className="w-3 h-3" /> : <WifiOff className="w-3 h-3" />}
            {wsConnected ? 'Live' : 'Sync'}
          </span>
        </div>
      </header>

      <main className="flex-1 p-4 space-y-4 max-w-xl mx-auto w-full">
        {/* MAT & CORNER SETUP CARD */}
        <section className="rounded-2xl bg-[#0F172A] border border-slate-800 p-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="coach-mat-select"
                className="text-[11px] font-bold text-slate-400 flex items-center gap-1 mb-1"
              >
                <MapPin className="w-3 h-3 text-emerald-400" />
                Tatami Mat
              </label>
              <select
                id="coach-mat-select"
                value={selectedMat}
                onChange={(e) => setSelectedMat(e.target.value)}
                className="w-full px-3 py-2 text-xs font-bold bg-slate-950 border border-slate-700 rounded-lg text-white focus:outline-none focus:border-emerald-500"
              >
                {mats.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="text-[11px] font-bold text-slate-400 mb-1">Your Corner</div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedSide('aka')}
                  className={`py-2 rounded-lg text-xs font-extrabold border transition-all ${
                    selectedSide === 'aka'
                      ? 'bg-red-600 text-white border-red-400 shadow-lg shadow-red-900/40'
                      : 'bg-red-950/40 text-red-300 border-red-900/50'
                  }`}
                >
                  AKA Red
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedSide('ao')}
                  className={`py-2 rounded-lg text-xs font-extrabold border transition-all ${
                    selectedSide === 'ao'
                      ? 'bg-blue-600 text-white border-blue-400 shadow-lg shadow-blue-900/40'
                      : 'bg-blue-950/40 text-blue-300 border-blue-900/50'
                  }`}
                >
                  AO Blue
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <input
              type="text"
              value={coachName}
              onChange={(e) => setCoachName(e.target.value)}
              placeholder="Coach Name (optional)"
              className="px-3 py-2 text-xs bg-slate-950 border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
            />
            <input
              type="text"
              value={dojo}
              onChange={(e) => setDojo(e.target.value)}
              placeholder="Dojo / Club (optional)"
              className="px-3 py-2 text-xs bg-slate-950 border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-emerald-500"
            />
          </div>
        </section>

        {/* LIVE BOUT SCOREBOARD MINI-HUD */}
        <section className="rounded-2xl bg-[#0F172A] border border-slate-800 p-4 space-y-3">
          {liveBoutContext ? (
            <>
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-mono-tabular font-bold text-slate-300">
                  Bout #{liveBoutContext.bout.number} · {liveBoutContext.roundLabel}
                </span>
                <span className="text-[11px] font-semibold text-slate-400 truncate">
                  {liveBoutContext.divisionName}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 items-center">
                {/* AKA */}
                <div
                  className={`rounded-xl p-2.5 text-center border ${
                    selectedSide === 'aka'
                      ? 'bg-red-950/80 border-red-500 ring-1 ring-red-400/50'
                      : 'bg-red-950/40 border-red-900/60'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] font-bold text-red-300">
                    <span>AKA</span>
                    {liveBoutContext.kumite?.akaSenshu && (
                      <span className="px-1.5 rounded bg-amber-400 text-slate-950 font-black">
                        S
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-extrabold text-white truncate mt-1">
                    {liveBoutContext.bout.aka?.name ?? 'TBD'}
                  </div>
                  <div className="text-3xl font-black font-mono-tabular text-white mt-1">
                    {liveBoutContext.kumite?.akaScore ?? liveBoutContext.bout.akaScore}
                  </div>
                </div>

                {/* CLOCK */}
                <div className="text-center space-y-1">
                  <div className="text-[10px] uppercase tracking-wider text-slate-400 font-bold">
                    Clock
                  </div>
                  <div className="text-2xl font-black font-mono-tabular text-white">
                    {clockMins}:{clockSecs}
                  </div>
                  <div
                    className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold border ${
                      vrCardAvailable
                        ? 'bg-emerald-950/70 border-emerald-600/70 text-emerald-300'
                        : 'bg-slate-900 border-slate-700 text-slate-500 line-through'
                    }`}
                  >
                    {vrCardAvailable ? 'VR Card Ready' : 'VR Card Used'}
                  </div>
                </div>

                {/* AO */}
                <div
                  className={`rounded-xl p-2.5 text-center border ${
                    selectedSide === 'ao'
                      ? 'bg-blue-950/80 border-blue-500 ring-1 ring-blue-400/50'
                      : 'bg-blue-950/40 border-blue-900/60'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] font-bold text-blue-300">
                    <span>AO</span>
                    {liveBoutContext.kumite?.aoSenshu && (
                      <span className="px-1.5 rounded bg-amber-400 text-slate-950 font-black">
                        S
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-extrabold text-white truncate mt-1">
                    {liveBoutContext.bout.ao?.name ?? 'TBD'}
                  </div>
                  <div className="text-3xl font-black font-mono-tabular text-white mt-1">
                    {liveBoutContext.kumite?.aoScore ?? liveBoutContext.bout.aoScore}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="py-4 text-center text-xs text-slate-400">
              No active bout queued on {selectedMat}. You can still send a note to the table below.
            </div>
          )}
        </section>

        {feedback && (
          <div
            className={`rounded-xl px-4 py-2.5 text-xs font-bold border flex items-center gap-2 ${
              feedback.kind === 'ok'
                ? 'bg-emerald-950/70 border-emerald-500/70 text-emerald-200'
                : 'bg-rose-950/70 border-rose-500/70 text-rose-200'
            }`}
          >
            {feedback.kind === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.msg}</span>
          </div>
        )}

        {/* PRIMARY RINGSIDE ACTIONS */}
        <section className="space-y-3">
          <button
            type="button"
            disabled={
              submittingType !== null || !vrCardAvailable || pendingVrForSide
            }
            onClick={() => void handleSend('vr', `${selectedSide.toUpperCase()} Video Review Challenge`)}
            className="w-full py-4 px-5 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-45 disabled:cursor-not-allowed text-white font-extrabold text-sm shadow-xl flex items-center justify-between gap-3 transition-all"
          >
            <div className="flex items-center gap-3 text-left">
              <div className="p-2.5 rounded-xl bg-black/25">
                <Video className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-black uppercase tracking-wide">
                  {pendingVrForSide
                    ? 'VR Challenge Pending at Table...'
                    : !vrCardAvailable
                      ? 'VR Card Already Forfeited'
                      : `Request Video Review (${selectedSide.toUpperCase()})`}
                </div>
                <div className="text-[11px] font-medium text-emerald-100/85">
                  Ringside table chime + instant slow-mo review alert
                </div>
              </div>
            </div>
            <Send className="w-4 h-4 shrink-0" />
          </button>

          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              disabled={submittingType !== null}
              onClick={() =>
                void handleSend('medical', `${selectedSide.toUpperCase()} requests 3:00 Medical Timeout`)
              }
              className="p-3.5 rounded-2xl bg-amber-950/60 hover:bg-amber-900/60 border border-amber-500/60 text-left space-y-1 transition-colors disabled:opacity-50"
            >
              <div className="flex items-center gap-2 text-amber-300 font-extrabold text-xs">
                <HeartPulse className="w-4 h-4" />
                3:00 Medical
              </div>
              <div className="text-[11px] text-amber-100/75">
                Pause bout &amp; start injury clock
              </div>
            </button>

            <button
              type="button"
              disabled={submittingType !== null}
              onClick={() => {
                if (!kikenArmed) {
                  setKikenArmed(true);
                  return;
                }
                void handleSend('kiken', `${selectedSide.toUpperCase()} Coach confirms Kiken withdrawal`);
              }}
              className={`p-3.5 rounded-2xl border text-left space-y-1 transition-colors disabled:opacity-50 ${
                kikenArmed
                  ? 'bg-rose-600 border-rose-300 text-white animate-pulse'
                  : 'bg-rose-950/60 hover:bg-rose-900/60 border-rose-600/60 text-rose-200'
              }`}
            >
              <div className="flex items-center gap-2 font-extrabold text-xs">
                <ShieldAlert className="w-4 h-4" />
                {kikenArmed ? 'Tap Again to Confirm' : 'Notify Kiken'}
              </div>
              <div className="text-[11px] opacity-85">
                {kikenArmed
                  ? `Confirm ${selectedSide.toUpperCase()} withdrawal`
                  : 'Official athlete withdrawal'}
              </div>
            </button>
          </div>

          {/* QUICK NOTE TO MAT TABLE */}
          <div className="rounded-2xl bg-[#0F172A] border border-slate-800 p-3.5 space-y-2.5">
            <div className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-blue-400" />
              Quick Message to Mat Table
            </div>
            <div className="flex flex-wrap gap-1.5">
              {['Gear / Belt Check', 'Athlete En Route', 'Score Check'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={submittingType !== null}
                  onClick={() => void handleSend('note', preset)}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] font-semibold text-slate-200 transition-colors"
                >
                  {preset}
                </button>
              ))}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!customNote.trim()) return;
                void handleSend('note', customNote.trim());
              }}
              className="flex items-center gap-2"
            >
              <input
                type="text"
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder="Type short note for table official..."
                className="flex-1 px-3 py-2 text-xs bg-slate-950 border border-slate-700 rounded-lg text-white placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                disabled={!customNote.trim() || submittingType !== null}
                className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-xs font-bold text-white"
              >
                Send
              </button>
            </form>
          </div>
        </section>

        {/* LIVE TABLE FEEDBACK LOG */}
        {myMatRequests.length > 0 && (
          <section className="rounded-2xl bg-[#0F172A] border border-slate-800 p-4 space-y-2.5">
            <div className="text-xs font-bold text-slate-300">
              {selectedMat} Table Status Feed
            </div>
            <div className="space-y-2">
              {myMatRequests.slice(0, 6).map((req) => (
                <div
                  key={req.id}
                  className={`p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                    req.status === 'pending'
                      ? 'bg-amber-950/40 border-amber-500/50 text-amber-100'
                      : req.status === 'accepted'
                        ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-100'
                        : 'bg-slate-900/70 border-slate-800 text-slate-300'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-bold truncate">
                      {req.side.toUpperCase()} · {req.type.toUpperCase()}
                      {req.boutNumber ? ` (Bout #${req.boutNumber})` : ''}
                    </div>
                    <div className="text-[11px] opacity-80 truncate">
                      {req.resolutionNote || req.note || req.coachName}
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-black/30 font-mono-tabular text-[10px] font-extrabold uppercase shrink-0">
                    {req.status === 'pending' && <Clock className="w-3 h-3" />}
                    {req.status === 'accepted' && <CheckCircle2 className="w-3 h-3 text-emerald-400" />}
                    {req.status === 'rejected' && <XCircle className="w-3 h-3 text-rose-400" />}
                    {req.status}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* NEXT BOUTS ON THIS MAT */}
        {matUpcoming.length > 0 && (
          <section className="rounded-2xl bg-[#0F172A] border border-slate-800 p-4 space-y-2">
            <div className="text-xs font-bold text-slate-300">
              Upcoming on {selectedMat}
            </div>
            <div className="space-y-1.5">
              {matUpcoming.slice(0, 4).map(({ bout, bracket }) => (
                <div
                  key={bout.id}
                  className="p-2.5 rounded-xl bg-slate-900/70 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-white truncate">
                      Bout #{bout.number}: {bout.aka?.name} vs {bout.ao?.name}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {bracket.divisionName}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
