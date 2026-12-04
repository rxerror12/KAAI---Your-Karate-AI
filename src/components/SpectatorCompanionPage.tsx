import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  BellOff,
  CheckCircle2,
  ChevronRight,
  Flame,
  Heart,
  MapPin,
  QrCode,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Swords,
  Trophy,
  Users,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import type { Athlete, Bout, Bracket, TournamentState } from '../types';
import { getBoutRoundLabel } from '../utils/arenaSync';
import { playTone } from '../utils/audio';
import {
  getBoutCrowdHype,
  subscribeCrowdHype,
  voteBoutCrowdHype,
  type BoutCrowdHype,
} from '../utils/crowdHype';
import { loadLocalSnapshot } from '../utils/localDb';
import { hasActiveBackendServer, resolveApiUrl } from '../utils/serverEndpoint';
import { getActiveMatNames, loadTatamiConfig } from '../utils/tatamiConfig';
import {
  calculateMatQueueEtas,
  loadTatamiScheduleConfig,
  subscribeTatamiSchedule,
  type CalculatedBoutEta,
  type TatamiScheduleConfig,
} from '../utils/tatamiScheduleEta';

export function isSpectatorCompanionMode(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const search = new URLSearchParams(window.location.search);
    if (search.get('companion') === '1' || search.get('spectator') === '1' || search.get('fan') === '1') {
      return true;
    }
  } catch {
    // ignore
  }
  const hash = window.location.hash || '';
  if (
    hash.includes('companion=1') ||
    hash.includes('spectator=1') ||
    hash.includes('/companion') ||
    hash.includes('/spectator')
  ) {
    return true;
  }
  if (window.name === 'KAAI_SPECTATOR_COMPANION') return true;
  return false;
}

export function getSpectatorCompanionHref(): string {
  if (typeof window === 'undefined') return '?companion=1#companion=1';
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('companion', '1');
    url.hash = 'companion=1';
    return url.toString();
  } catch {
    return '?companion=1#companion=1';
  }
}

export function openSpectatorCompanionWindow(): Window | null {
  if (typeof window === 'undefined') return null;
  const href = getSpectatorCompanionHref();
  const width = Math.min(480, window.screen.availWidth);
  const height = Math.min(840, window.screen.availHeight);
  const left = Math.floor((window.screen.availWidth - width) / 2);
  const top = Math.floor((window.screen.availHeight - height) / 2);
  return window.open(
    href,
    'KAAI_SPECTATOR_COMPANION',
    `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes`,
  );
}

const TRACKED_STORAGE_KEY = 'kaai_tracked_athletes_v1';

export function SpectatorCompanionPage() {
  const [state, setState] = useState<TournamentState>({
    kataDivisions: [],
    kumiteDivisions: [],
    athletes: [],
    brackets: [],
  });
  const [scheduleConfig, setScheduleConfig] = useState<TatamiScheduleConfig>(() =>
    loadTatamiScheduleConfig(),
  );
  const [lastRefreshed, setLastRefreshed] = useState<string>('');
  const [selectedMat, setSelectedMat] = useState<string>('all');
  const [athleteSearch, setAthleteSearch] = useState('');
  const [showAthletePicker, setShowAthletePicker] = useState(false);
  const [trackedAthleteIds, setTrackedAthleteIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(TRACKED_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [vibrationEnabled, setVibrationEnabled] = useState(true);
  const [votedBouts, setVotedBouts] = useState<Record<string, 'aka' | 'ao'>>({});
  const [dismissedAlertKeys, setDismissedAlertKeys] = useState<Set<string>>(new Set());

  const lastAlertStatusRef = useRef<Map<string, string>>(new Map());

  // Save tracked athletes
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(TRACKED_STORAGE_KEY, JSON.stringify(trackedAthleteIds));
    } catch {
      // ignore
    }
  }, [trackedAthleteIds]);

  // Subscribe to schedule config changes
  useEffect(() => {
    return subscribeTatamiSchedule((cfg) => setScheduleConfig(cfg));
  }, []);

  // Fetch state periodically
  async function refreshData() {
    const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    if (isOnline && hasActiveBackendServer()) {
      try {
        const res = await fetch(resolveApiUrl('/api/state'), { cache: 'no-store' });
        if (res.ok) {
          const data = (await res.json()) as TournamentState;
          setState(data);
          setLastRefreshed(new Date().toLocaleTimeString());
          return;
        }
      } catch {
        // fallback
      }
    }
    const localSnap = await loadLocalSnapshot();
    if (localSnap) {
      setState(localSnap.state);
      setLastRefreshed(new Date().toLocaleTimeString());
    }
  }

  useEffect(() => {
    void refreshData();
    const interval = window.setInterval(() => {
      void refreshData();
    }, 2800);
    return () => window.clearInterval(interval);
  }, []);

  const mats = useMemo(() => getActiveMatNames(loadTatamiConfig()), []);

  // Build upcoming bouts per mat
  const matQueues = useMemo(() => {
    const map = new Map<
      string,
      {
        assignedBrackets: Bracket[];
        upcomingBouts: Array<{ bout: Bout; bracket: Bracket }>;
        etas: Map<string, CalculatedBoutEta>;
        nowOnMat: { bout: Bout; bracket: Bracket } | null;
        onDeck: { bout: Bout; bracket: Bracket } | null;
        inTheHole: { bout: Bout; bracket: Bracket } | null;
      }
    >();

    for (const mat of mats) {
      const assignedBrackets = state.brackets.filter((b) => (b.tatami ?? '') === mat);
      const upcomingBouts: Array<{ bout: Bout; bracket: Bracket }> = [];

      for (const br of assignedBrackets) {
        if (br.discipline === 'kata' && (br.kataMode ?? 'pool') === 'pool') continue;
        for (const round of br.rounds) {
          for (const bout of round) {
            if (!bout.isBye && !bout.winner && bout.aka && bout.ao) {
              upcomingBouts.push({ bout, bracket: br });
            }
          }
        }
      }

      upcomingBouts.sort((a, b) => {
        const aActive = a.bout.status === 'in_progress' ? 0 : 1;
        const bActive = b.bout.status === 'in_progress' ? 0 : 1;
        return aActive - bActive || a.bout.number - b.bout.number;
      });

      const etas = calculateMatQueueEtas(upcomingBouts, mat, scheduleConfig);

      map.set(mat, {
        assignedBrackets,
        upcomingBouts,
        etas,
        nowOnMat: upcomingBouts[0] ?? null,
        onDeck: upcomingBouts[1] ?? null,
        inTheHole: upcomingBouts[2] ?? null,
      });
    }

    return map;
  }, [mats, state.brackets, scheduleConfig]);

  // Tracked athlete alerts calculation
  const trackedAlerts = useMemo(() => {
    if (trackedAthleteIds.length === 0) return [];
    const alerts: Array<{
      athlete: Athlete;
      status: 'now' | 'ondeck' | 'hole';
      statusText: string;
      tatami: string;
      bout: Bout;
      bracket: Bracket;
      eta: CalculatedBoutEta | undefined;
      alertKey: string;
    }> = [];

    const trackedSet = new Set(trackedAthleteIds);
    const athletesMap = new Map(state.athletes.map((a) => [a.id, a]));

    for (const [matName, queueData] of matQueues.entries()) {
      queueData.upcomingBouts.forEach((item, index) => {
        if (index > 2) return; // only track Now on Mat (0), On Deck (1), In The Hole (2)
        const akaId = item.bout.aka?.id;
        const aoId = item.bout.ao?.id;
        const matchedAthleteId =
          (akaId && trackedSet.has(akaId) ? akaId : null) ??
          (aoId && trackedSet.has(aoId) ? aoId : null);

        if (matchedAthleteId) {
          const athlete = athletesMap.get(matchedAthleteId);
          if (!athlete) return;
          const eta = queueData.etas.get(item.bout.id);
          const status = index === 0 ? 'now' : index === 1 ? 'ondeck' : 'hole';
          const statusText =
            status === 'now'
              ? 'FIGHTING NOW ON MAT!'
              : status === 'ondeck'
                ? 'ON DECK (NEXT BOUT!)'
                : 'IN THE HOLE (2 BOUTS AWAY)';

          const alertKey = `${athlete.id}-${status}-${item.bout.id}`;
          alerts.push({
            athlete,
            status,
            statusText,
            tatami: matName,
            bout: item.bout,
            bracket: item.bracket,
            eta,
            alertKey,
          });
        }
      });
    }

    return alerts;
  }, [trackedAthleteIds, state.athletes, matQueues]);

  // Audio & Haptic Alerts when an athlete transitions to on deck or on mat
  useEffect(() => {
    if (trackedAlerts.length === 0) return;

    for (const alert of trackedAlerts) {
      const prev = lastAlertStatusRef.current.get(alert.athlete.id);
      if (prev !== alert.status) {
        lastAlertStatusRef.current.set(alert.athlete.id, alert.status);

        if (soundEnabled) {
          if (alert.status === 'now') {
            playTone(880, 150, 0, 0.35, 'triangle');
            playTone(1174.66, 250, 0.16, 0.4, 'triangle');
            playTone(1760, 400, 0.35, 0.38, 'sine');
          } else if (alert.status === 'ondeck') {
            playTone(659.25, 180, 0, 0.3, 'sine');
            playTone(880, 240, 0.2, 0.35, 'sine');
          } else {
            playTone(523.25, 140, 0, 0.25, 'sine');
          }
        }

        if (vibrationEnabled && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          try {
            if (alert.status === 'now') {
              navigator.vibrate([250, 100, 250, 100, 400]);
            } else {
              navigator.vibrate([200, 100, 200]);
            }
          } catch {
            // ignore
          }
        }
      }
    }
  }, [trackedAlerts, soundEnabled, vibrationEnabled]);

  function handleVote(boutId: string, side: 'aka' | 'ao') {
    if (votedBouts[boutId]) return;
    setVotedBouts((prev) => ({ ...prev, [boutId]: side }));
    voteBoutCrowdHype(boutId, side);
    playTone(side === 'aka' ? 987.77 : 783.99, 100, 0, 0.25, 'sine');
    if (vibrationEnabled && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(60);
      } catch {
        // ignore
      }
    }
  }

  function handleDismissAlert(key: string) {
    setDismissedAlertKeys((prev) => new Set(prev).add(key));
  }

  function toggleTrackAthlete(athleteId: string) {
    setTrackedAthleteIds((prev) =>
      prev.includes(athleteId) ? prev.filter((id) => id !== athleteId) : [...prev, athleteId],
    );
  }

  const activeAlerts = trackedAlerts.filter((a) => !dismissedAlertKeys.has(a.alertKey));

  const filteredMats = selectedMat === 'all' ? mats : [selectedMat];

  const searchableAthletes = useMemo(() => {
    const q = athleteSearch.trim().toLowerCase();
    if (!q) return state.athletes.slice(0, 15);
    return state.athletes
      .filter((a) => a.name.toLowerCase().includes(q) || a.dojo.toLowerCase().includes(q))
      .slice(0, 25);
  }, [state.athletes, athleteSearch]);

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex flex-col font-sans selection:bg-amber-400 selection:text-slate-950">
      {/* MOBILE HEADER */}
      <header className="sticky top-0 z-40 bg-[#0B1120]/95 backdrop-blur-md border-b border-slate-800 px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-400/20 border border-amber-400/50 flex items-center justify-center shrink-0">
              <Swords className="w-4 h-4 text-amber-400" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-extrabold tracking-widest uppercase text-amber-400">
                  Spectator Companion
                </span>
                <span className="flex h-2 w-2 relative">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
                </span>
              </div>
              <h1 className="text-sm font-extrabold text-white leading-tight">
                Live Tournament Ring Radar
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white"
              title={soundEnabled ? 'Alert chimes on' : 'Alert chimes muted'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4 text-amber-400" /> : <BellOff className="w-4 h-4 text-slate-500" />}
            </button>

            <button
              type="button"
              onClick={() => setShowAthletePicker(true)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold border transition-colors ${
                trackedAthleteIds.length > 0
                  ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-md shadow-amber-400/20'
                  : 'bg-slate-900 text-slate-200 border-slate-700 hover:bg-slate-800'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Track ({trackedAthleteIds.length})</span>
            </button>
          </div>
        </div>

        {/* MAT SELECTOR CHIPS */}
        <div className="flex items-center gap-1.5 overflow-x-auto pt-2.5 pb-0.5 scrollbar-thin text-xs">
          <button
            type="button"
            onClick={() => setSelectedMat('all')}
            className={`px-3 py-1 rounded-full font-bold whitespace-nowrap transition-colors border ${
              selectedMat === 'all'
                ? 'bg-white text-slate-950 border-white'
                : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
            }`}
          >
            All Mats ({mats.length})
          </button>
          {mats.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setSelectedMat(m)}
              className={`px-3 py-1 rounded-full font-bold whitespace-nowrap transition-colors border ${
                selectedMat === m
                  ? 'bg-amber-400 text-slate-950 border-amber-300'
                  : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </header>

      {/* ATHLETE ALERT BANNER (CRITICAL REAL-TIME NOTIFICATIONS) */}
      {activeAlerts.length > 0 && (
        <div className="p-3 space-y-2.5 bg-gradient-to-r from-amber-500/15 via-rose-500/15 to-amber-500/15 border-b border-amber-500/30">
          {activeAlerts.map((alert) => {
            const isNow = alert.status === 'now';
            const isDeck = alert.status === 'ondeck';

            return (
              <div
                key={alert.alertKey}
                className={`p-3.5 rounded-xl border flex items-start justify-between gap-3 shadow-lg ${
                  isNow
                    ? 'bg-rose-950/90 border-rose-500 animate-pulse text-white'
                    : isDeck
                      ? 'bg-amber-950/90 border-amber-400 text-white'
                      : 'bg-blue-950/80 border-blue-400 text-white'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <div
                    className={`p-2 rounded-lg shrink-0 mt-0.5 ${
                      isNow ? 'bg-rose-600' : isDeck ? 'bg-amber-500 text-slate-950' : 'bg-blue-600'
                    }`}
                  >
                    <Bell className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono-tabular font-black text-xs uppercase tracking-wider px-2 py-0.5 rounded bg-black/40">
                        {alert.statusText}
                      </span>
                      <span className="text-xs font-bold text-amber-300">{alert.tatami}</span>
                    </div>

                    <div className="text-base font-extrabold mt-1 truncate">
                      {alert.athlete.name} ({alert.athlete.dojo})
                    </div>
                    <div className="text-xs text-slate-300 mt-0.5">
                      Bout #{alert.bout.number} · {alert.bracket.divisionName} · Est: {alert.eta?.estimatedStartTimeStr ?? 'Imminent'}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleDismissAlert(alert.alertKey)}
                  className="p-1 text-slate-300 hover:text-white rounded"
                  aria-label="Dismiss alert"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* MAIN CONTENT AREA */}
      <main className="flex-1 p-4 space-y-6 max-w-2xl mx-auto w-full">
        {filteredMats.map((matName) => {
          const qData = matQueues.get(matName);
          if (!qData) return null;

          const nowBout = qData.nowOnMat?.bout;
          const nowBracket = qData.nowOnMat?.bracket;
          const hype = nowBout ? getBoutCrowdHype(nowBout.id) : null;
          const userVotedSide = nowBout ? votedBouts[nowBout.id] : null;
          const breakNotice = scheduleConfig.tatamiBreakNotice[matName];

          return (
            <section
              key={matName}
              className="rounded-2xl bg-[#0F172A] border border-slate-800 overflow-hidden shadow-xl"
            >
              {/* MAT CARD HEADER */}
              <div className="px-4 py-3 bg-[#131D33] border-b border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-amber-400" />
                  <h2 className="text-base font-extrabold text-white">{matName}</h2>
                </div>
                <div className="text-xs font-mono-tabular text-slate-400">
                  {qData.upcomingBouts.length} bouts queued
                </div>
              </div>

              {/* BREAK/HOLD ANNOUNCEMENT BANNER */}
              {breakNotice && (
                <div className="px-4 py-2.5 bg-rose-950/60 border-b border-rose-800 flex items-center gap-2 text-xs text-rose-200">
                  <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span className="font-bold">{breakNotice}</span>
                </div>
              )}

              {/* NOW ON MAT */}
              <div className="p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-extrabold text-[11px] uppercase tracking-wide border border-emerald-500/40">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Now On Mat
                  </span>
                  {nowBout && (
                    <span className="text-xs font-mono-tabular font-bold text-slate-400">
                      Bout #{nowBout.number} · {getBoutRoundLabel(nowBout, nowBracket?.rounds.length ?? 1)}
                    </span>
                  )}
                </div>

                {nowBout && nowBracket ? (
                  <div className="space-y-4">
                    <div className="text-xs text-slate-400 font-semibold truncate">
                      {nowBracket.divisionName}
                    </div>

                    {/* RED VS BLUE ARENA SCOREBUG */}
                    <div className="grid grid-cols-2 gap-3">
                      {/* AKA */}
                      <div className="rounded-xl bg-gradient-to-b from-red-950/80 to-red-900/60 border border-red-700/60 p-3 text-center">
                        <div className="text-[10px] font-extrabold tracking-wider text-red-300 uppercase">
                          AKA · Red
                        </div>
                        <div className="text-sm font-extrabold text-white mt-1 truncate">
                          {nowBout.aka?.name ?? 'AKA'}
                        </div>
                        <div className="text-[11px] text-red-200/70 truncate">
                          {nowBout.aka?.dojo}
                        </div>
                        <div className="text-4xl font-black font-mono-tabular text-white mt-2">
                          {nowBout.akaScore}
                        </div>
                      </div>

                      {/* AO */}
                      <div className="rounded-xl bg-gradient-to-b from-blue-950/80 to-blue-900/60 border border-blue-700/60 p-3 text-center">
                        <div className="text-[10px] font-extrabold tracking-wider text-blue-300 uppercase">
                          AO · Blue
                        </div>
                        <div className="text-sm font-extrabold text-white mt-1 truncate">
                          {nowBout.ao?.name ?? 'AO'}
                        </div>
                        <div className="text-[11px] text-blue-200/70 truncate">
                          {nowBout.ao?.dojo}
                        </div>
                        <div className="text-4xl font-black font-mono-tabular text-white mt-2">
                          {nowBout.aoScore}
                        </div>
                      </div>
                    </div>

                    {/* PRE-BOUT / LIVE CROWD HYPE VOTING BAR */}
                    {hype && (
                      <div className="rounded-xl bg-slate-950/90 border border-slate-800 p-3 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-extrabold text-amber-300 flex items-center gap-1">
                            <Flame className="w-3.5 h-3.5 text-amber-400" />
                            Live Crowd Hype Bar
                          </span>
                          <span className="font-mono-tabular text-[11px] text-slate-400">
                            {hype.totalVotes} fan votes
                          </span>
                        </div>

                        {/* PERCENTAGE BAR */}
                        <div className="h-4 rounded-full overflow-hidden flex bg-slate-800 p-0.5">
                          <div
                            style={{ width: `${hype.akaPercent}%` }}
                            className="bg-gradient-to-r from-red-600 to-red-500 rounded-l-full transition-all duration-300 flex items-center justify-start pl-2"
                          >
                            <span className="text-[10px] font-black text-white font-mono-tabular">
                              {hype.akaPercent}%
                            </span>
                          </div>
                          <div
                            style={{ width: `${hype.aoPercent}%` }}
                            className="bg-gradient-to-r from-blue-500 to-blue-600 rounded-r-full transition-all duration-300 flex items-center justify-end pr-2"
                          >
                            <span className="text-[10px] font-black text-white font-mono-tabular">
                              {hype.aoPercent}%
                            </span>
                          </div>
                        </div>

                        {/* VOTE BUTTONS */}
                        <div className="grid grid-cols-2 gap-2 pt-1">
                          <button
                            type="button"
                            disabled={Boolean(userVotedSide)}
                            onClick={() => handleVote(nowBout.id, 'aka')}
                            className={`py-2 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                              userVotedSide === 'aka'
                                ? 'bg-red-600 text-white ring-2 ring-red-400'
                                : 'bg-red-950/70 hover:bg-red-900/80 text-red-200 border border-red-700/60'
                            }`}
                          >
                            <Flame className="w-3.5 h-3.5" />
                            {userVotedSide === 'aka' ? 'You Voted AKA! 🔥' : 'Cheer AKA (Red)'}
                          </button>

                          <button
                            type="button"
                            disabled={Boolean(userVotedSide)}
                            onClick={() => handleVote(nowBout.id, 'ao')}
                            className={`py-2 rounded-lg text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                              userVotedSide === 'ao'
                                ? 'bg-blue-600 text-white ring-2 ring-blue-400'
                                : 'bg-blue-950/70 hover:bg-blue-900/80 text-blue-200 border border-blue-700/60'
                            }`}
                          >
                            <Zap className="w-3.5 h-3.5" />
                            {userVotedSide === 'ao' ? 'You Voted AO! ⚡' : 'Cheer AO (Blue)'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="py-6 text-center text-slate-500 text-xs">
                    Mat is currently clear or awaiting next bout assignment.
                  </div>
                )}

                {/* UPCOMING QUEUE WITH LIVE ETAS */}
                <div className="pt-3 border-t border-slate-800/80 space-y-2">
                  <div className="text-xs font-bold text-slate-300">Next Bouts (Live Schedule):</div>

                  {qData.upcomingBouts.slice(1, 5).map(({ bout, bracket }, idx) => {
                    const eta = qData.etas.get(bout.id);
                    const isNext = idx === 0;

                    return (
                      <div
                        key={bout.id}
                        className={`p-2.5 rounded-xl border flex items-center justify-between gap-3 ${
                          isNext
                            ? 'bg-amber-950/30 border-amber-500/40'
                            : 'bg-slate-900/60 border-slate-800'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular font-extrabold ${
                                isNext ? 'bg-amber-400 text-slate-950' : 'bg-slate-800 text-slate-300'
                              }`}
                            >
                              {eta?.queueBadge ?? `Queued #${idx + 2}`}
                            </span>
                            <span className="text-xs font-bold text-white truncate">
                              Bout #{bout.number}: {bout.aka?.name} vs {bout.ao?.name}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400 truncate mt-0.5">
                            {bracket.divisionName}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="text-xs font-mono-tabular font-bold text-amber-300">
                            {eta?.estimatedStartTimeStr ?? '--:--'}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {eta?.minutesAway ? `~${eta.minutesAway}m away` : ''}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          );
        })}
      </main>

      {/* TRACK ATHLETE PICKER MODAL */}
      {showAthletePicker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setShowAthletePicker(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#0F172A] border border-slate-700 p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-amber-400" />
                <h3 className="text-base font-extrabold text-white">Track Athletes</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAthletePicker(false)}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-400">
              Select your students or children to receive instant on-screen and vibrating alerts when they are 2 bouts away or fighting on mat.
            </p>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="Search athlete or dojo name..."
                value={athleteSearch}
                onChange={(e) => setAthleteSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs bg-slate-950 border border-slate-700 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
              {searchableAthletes.map((a) => {
                const isTracked = trackedAthleteIds.includes(a.id);
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => toggleTrackAthlete(a.id)}
                    className={`w-full p-2.5 rounded-lg border text-left flex items-center justify-between gap-2 transition-colors ${
                      isTracked
                        ? 'bg-amber-400/15 border-amber-400/50 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-xs truncate">{a.name}</div>
                      <div className="text-[11px] text-slate-400 truncate">{a.dojo}</div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                        isTracked ? 'bg-amber-400 text-slate-950' : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {isTracked ? 'Tracking ✓' : '+ Track'}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setShowAthletePicker(false)}
              className="w-full py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-extrabold text-xs transition-colors"
            >
              Done Tracking
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
