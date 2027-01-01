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
import { auth, getActiveCloudTournamentId } from '../lib/firebase';
import {
  normalizeMatNumber,
  subscribeActiveMatSession,
  subscribeFirestoreTournamentLive,
  type ActiveMatSessionDoc,
} from '../utils/judgeSync';
import { loadLocalSnapshot } from '../utils/localDb';
import { getActiveMatNames, loadTatamiConfig } from '../utils/tatamiConfig';
import {
  calculateMatQueueEtas,
  loadTatamiScheduleConfig,
  subscribeTatamiSchedule,
  type CalculatedBoutEta,
  type TatamiScheduleConfig,
} from '../utils/tatamiScheduleEta';
import { resolveWorkspaceUid } from '../utils/workspaceRoles';
import { KaaiEmblem } from './KaaiLogo';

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

export function getSpectatorCompanionHref(ownerUid?: string, tournamentId?: string): string {
  const owner = ownerUid ?? resolveWorkspaceUid(auth.currentUser?.uid);
  const tourney = tournamentId ?? getActiveCloudTournamentId();
  if (typeof window === 'undefined') {
    const qs = new URLSearchParams({ companion: '1' });
    if (owner) qs.set('owner', owner);
    if (tourney) qs.set('tournament', tourney);
    return `?${qs.toString()}#companion=1`;
  }
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('companion', '1');
    if (owner) url.searchParams.set('owner', owner);
    if (tourney) url.searchParams.set('tournament', tourney);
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

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function SpectatorCompanionPage() {
  const urlParams = useMemo(() => {
    if (typeof window === 'undefined') return new URLSearchParams();
    return new URLSearchParams(window.location.search);
  }, []);
  const ownerUid = urlParams.get('owner') ?? '';
  const tournamentId = urlParams.get('tournament') ?? 'default';
  const hasCloudParams = Boolean(ownerUid && tournamentId);

  const [tournamentName, setTournamentName] = useState<string>('');
  const [cloudConnected, setCloudConnected] = useState(false);
  const [state, setState] = useState<TournamentState>({
    kataDivisions: [],
    kumiteDivisions: [],
    athletes: [],
    brackets: [],
  });
  const [liveMatSessions, setLiveMatSessions] = useState<Record<string, ActiveMatSessionDoc | null>>({});
  const [nowMs, setNowMs] = useState(() => Date.now());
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

  const mats = useMemo(() => {
    const base = getActiveMatNames(loadTatamiConfig());
    const fromBrackets = Array.from(
      new Set(state.brackets.map((b) => b.tatami).filter((t): t is string => Boolean(t && t.trim()))),
    );
    const merged = Array.from(new Set([...base, ...fromBrackets]));
    return merged.length > 0 ? merged : ['Tatami 1', 'Tatami 2', 'Tatami 3', 'Tatami 4'];
  }, [state.brackets]);

  // Dual data source: live Firestore brackets when ?owner=&tournament= are present, plus local IndexedDB fallback when offline or over quota
  useEffect(() => {
    let unsubCloud: (() => void) | null = null;
    let isCloudActive = false;

    if (hasCloudParams) {
      unsubCloud = subscribeFirestoreTournamentLive(
        ownerUid,
        tournamentId,
        (snap) => {
          isCloudActive = true;
          setTournamentName(snap.tournamentName);
          setState((prev) => ({
            ...snap.state,
            athletes: prev.athletes.length > 0 ? prev.athletes : snap.state.athletes,
          }));
          setLastRefreshed(new Date().toLocaleTimeString());
        },
        () => {
          isCloudActive = false;
          setCloudConnected(false);
        },
        (connected) => {
          isCloudActive = connected;
          setCloudConnected(connected);
        },
      );
    }

    async function refreshLocal() {
      const localSnap = await loadLocalSnapshot();
      if (!localSnap) return;
      if (!hasCloudParams || !isCloudActive) {
        setState(localSnap.state);
        setLastRefreshed(new Date().toLocaleTimeString());
      } else if (localSnap.state.athletes.length > 0) {
        setState((prev) => ({ ...prev, athletes: localSnap.state.athletes }));
      }
    }

    void refreshLocal();
    const interval = window.setInterval(() => {
      if (!hasCloudParams || !isCloudActive) void refreshLocal();
    }, 2500);

    return () => {
      unsubCloud?.();
      window.clearInterval(interval);
    };
  }, [hasCloudParams, ownerUid, tournamentId]);

  // Subscribe to real-time ActiveMatSession per mat for ticking live scoreboard scores & clocks
  useEffect(() => {
    const uniqueMatNums = Array.from(new Set(mats.map((m) => normalizeMatNumber(m))));
    const unsubs = uniqueMatNums.map((matNum) =>
      subscribeActiveMatSession(ownerUid, tournamentId, matNum, (doc) => {
        setLiveMatSessions((prev) => ({ ...prev, [matNum]: doc }));
      }),
    );
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [mats, ownerUid, tournamentId]);

  // Tick local countdown clock smoothly when any mat clock is running
  useEffect(() => {
    const hasRunning = Object.values(liveMatSessions).some((s) => Boolean(s?.isRunning));
    if (!hasRunning) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [liveMatSessions]);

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

  // Merge explicitly loaded athletes with athletes extracted from public brackets (for remote cloud QR access)
  const effectiveAthletes = useMemo<Athlete[]>(() => {
    if (state.athletes.length > 0) return state.athletes;
    const byId = new Map<string, Athlete>();
    for (const br of state.brackets) {
      for (const round of br.rounds) {
        for (const bout of round) {
          for (const side of [bout.aka, bout.ao]) {
            if (side && side.id && !byId.has(side.id)) {
              byId.set(side.id, {
                id: side.id,
                name: side.name,
                dob: '',
                dojo: side.dojo ?? '',
                gender: 'Male',
                weight: 0,
                discipline: br.discipline === 'kata' ? 'Kata' : 'Kumite',
                kataDivision: br.discipline === 'kata' ? br.divisionName : '',
                kumiteDivision: br.discipline === 'kumite' ? br.divisionName : '',
                createdAt: '',
              });
            }
          }
        }
      }
    }
    return Array.from(byId.values());
  }, [state.athletes, state.brackets]);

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
    const athletesMap = new Map(effectiveAthletes.map((a) => [a.id, a]));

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
  }, [trackedAthleteIds, effectiveAthletes, matQueues]);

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
    if (!q) return effectiveAthletes.slice(0, 15);
    return effectiveAthletes
      .filter((a) => a.name.toLowerCase().includes(q) || a.dojo.toLowerCase().includes(q))
      .slice(0, 25);
  }, [effectiveAthletes, athleteSearch]);

  return (
    <div className="min-h-screen bg-[#F7F4ED] text-[#27251F] flex flex-col font-sans selection:bg-[#B9954D] selection:text-white">
      {/* MOBILE HEADER */}
      <header className="sticky top-0 z-40 bg-[#FFFDF9]/95 dark:bg-[#0A0A0A]/95 backdrop-blur-md border-b border-[#E8E2D8] dark:border-[#22201D] px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <KaaiEmblem className="w-8 h-8 rounded-[8px]" />
            <div>
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-extrabold tracking-widest uppercase text-[#8A692B] dark:text-[#DFBE76]">
                  Spectator Companion
                </span>
                <span
                  className={`inline-flex rounded-full h-2 w-2 ${
                    hasCloudParams ? (cloudConnected ? 'bg-[#32835C]' : 'bg-[#F59E0B]') : 'bg-[#32835C]'
                  }`}
                />
              </div>
              <h1 className="text-sm font-extrabold text-[#27251F] dark:text-[#F5F2EB] leading-tight">
                {tournamentName || 'Live Tournament Ring Radar'}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSoundEnabled((v) => !v)}
              className="p-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]"
              title={soundEnabled ? 'Alert chimes on' : 'Alert chimes muted'}
            >
              {soundEnabled ? <Volume2 className="w-4 h-4 text-[#8A692B] dark:text-[#DFBE76]" /> : <BellOff className="w-4 h-4 text-[#A09A90] dark:text-[#787268]" />}
            </button>

            <button
              type="button"
              onClick={() => setShowAthletePicker(true)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-extrabold border transition-colors ${
                trackedAthleteIds.length > 0
                  ? 'bg-[#B9954D] text-white border-[#A7833D] shadow-sm'
                  : 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] border-[#D8D0C2] dark:border-[#302D28] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18]'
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
            className={`px-3 py-1 rounded-lg font-bold whitespace-nowrap transition-colors border ${
              selectedMat === 'all'
                ? 'bg-[#27251F] dark:bg-[#B9954D] dark:text-[#0A0A0A] text-white border-[#27251F] dark:border-[#B9954D]'
                : 'bg-[#FFFFFF] dark:bg-[#161616] text-[#716D65] dark:text-[#A8A298] border-[#E8E2D8] dark:border-[#22201D] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
            }`}
          >
            All Mats ({mats.length})
          </button>
          {mats.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setSelectedMat(m)}
              className={`px-3 py-1 rounded-lg font-bold whitespace-nowrap transition-colors border ${
                selectedMat === m
                  ? 'bg-[#B9954D] text-white border-[#A7833D]'
                  : 'bg-[#FFFFFF] dark:bg-[#161616] text-[#716D65] dark:text-[#A8A298] border-[#E8E2D8] dark:border-[#22201D] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
              }`}
            >
              {m}
            </button>
          ))}
        </div>
      </header>

      {/* ATHLETE ALERT BANNER (CRITICAL REAL-TIME NOTIFICATIONS) */}
      {activeAlerts.length > 0 && (
        <div className="p-3 space-y-2.5 bg-[#F5F0E5] dark:bg-[#1C1810] border-b border-[#B9954D]/40">
          {activeAlerts.map((alert) => {
            const isNow = alert.status === 'now';
            const isDeck = alert.status === 'ondeck';

            return (
              <div
                key={alert.alertKey}
                className={`p-3.5 rounded-xl border flex items-start justify-between gap-3 shadow-sm ${
                  isNow
                    ? 'bg-[#FCEEEC] dark:bg-[#241010] border-[#C83E35] text-[#27251F] dark:text-[#F5F2EB]'
                    : isDeck
                      ? 'bg-[#FFFDF9] dark:bg-[#111111] border-[#B9954D] text-[#27251F] dark:text-[#F5F2EB]'
                      : 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border-[#4776AD] text-[#27251F] dark:text-[#F5F2EB]'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <div
                    className={`p-2 rounded-lg shrink-0 mt-0.5 text-white ${
                      isNow ? 'bg-[#C83E35]' : isDeck ? 'bg-[#B9954D]' : 'bg-[#2861CE]'
                    }`}
                  >
                    <Bell className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`font-mono-tabular font-black text-xs uppercase tracking-wider px-2 py-0.5 rounded text-white ${
                          isNow ? 'bg-[#C83E35]' : isDeck ? 'bg-[#B9954D]' : 'bg-[#2861CE]'
                        }`}
                      >
                        {alert.statusText}
                      </span>
                      <span className="text-xs font-bold text-[#8A692B] dark:text-[#DFBE76]">{alert.tatami}</span>
                    </div>

                    <div className="text-base font-extrabold text-[#27251F] dark:text-[#F5F2EB] mt-1 truncate">
                      {alert.athlete.name} ({alert.athlete.dojo})
                    </div>
                    <div className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
                      Bout #{alert.bout.number} · {alert.bracket.divisionName} · Est: {alert.eta?.estimatedStartTimeStr ?? 'Imminent'}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => handleDismissAlert(alert.alertKey)}
                  className="p-1 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] rounded"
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
          const liveMat = liveMatSessions[normalizeMatNumber(matName)] ?? null;
          const hype = nowBout ? getBoutCrowdHype(nowBout.id) : null;
          const userVotedSide = nowBout ? votedBouts[nowBout.id] : null;
          const breakNotice = scheduleConfig.tatamiBreakNotice[matName];

          const useLiveScores = Boolean(liveMat && (!nowBout || liveMat.boutId === nowBout.id || liveMat.discipline === 'kumite'));
          const displayAkaName = useLiveScores ? liveMat?.akaName || nowBout?.aka?.name || 'AKA' : nowBout?.aka?.name ?? 'AKA';
          const displayAoName = useLiveScores ? liveMat?.aoName || nowBout?.ao?.name || 'AO' : nowBout?.ao?.name ?? 'AO';
          const displayAkaDojo = useLiveScores ? liveMat?.akaDojo || nowBout?.aka?.dojo || '' : nowBout?.aka?.dojo ?? '';
          const displayAoDojo = useLiveScores ? liveMat?.aoDojo || nowBout?.ao?.dojo || '' : nowBout?.ao?.dojo ?? '';
          const displayAkaScore = useLiveScores ? (liveMat?.akaScore ?? nowBout?.akaScore ?? 0) : nowBout?.akaScore ?? 0;
          const displayAoScore = useLiveScores ? (liveMat?.aoScore ?? nowBout?.aoScore ?? 0) : nowBout?.aoScore ?? 0;
          const liveClockSec = liveMat
            ? liveMat.isRunning && typeof liveMat.clockEndsAt === 'number'
              ? Math.max(0, Math.ceil((liveMat.clockEndsAt - nowMs) / 1000))
              : Math.max(0, liveMat.remainingSeconds ?? 0)
            : null;

          return (
            <section
              key={matName}
              className="rounded-2xl bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] overflow-hidden shadow-[0_1px_3px_rgba(39,37,31,0.04)]"
            >
              {/* MAT CARD HEADER */}
              <div className="px-4 py-3 bg-[#FFFDF9] dark:bg-[#111111] border-b border-[#EEE9E0] dark:border-[#1B1A17] flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E]" />
                  <h2 className="text-base font-extrabold text-[#27251F] dark:text-[#F5F2EB]">{matName}</h2>
                </div>
                <div className="flex items-center gap-2">
                  {liveMat && liveClockSec !== null && liveMat.discipline === 'kumite' && (
                    <span
                      className={`px-2 py-0.5 rounded font-mono-tabular text-xs font-black ${
                        liveMat.isRunning
                          ? 'bg-[#B9954D] text-[#0A0A0A]'
                          : 'bg-[#F1EDE4] dark:bg-[#1F1D1A] text-[#716D65] dark:text-[#A8A298]'
                      }`}
                    >
                      {formatClock(liveClockSec)}
                    </span>
                  )}
                  <div className="text-xs font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                    {qData.upcomingBouts.length} bouts queued
                  </div>
                </div>
              </div>

              {/* BREAK/HOLD ANNOUNCEMENT BANNER */}
              {breakNotice && (
                <div className="px-4 py-2.5 bg-[#FCEEEC] dark:bg-[#241010] border-b border-[#C83E35]/25 flex items-center gap-2 text-xs text-[#C83E35] dark:text-[#F26B61]">
                  <AlertCircle className="w-4 h-4 text-[#C83E35] dark:text-[#F26B61] shrink-0" />
                  <span className="font-bold">{breakNotice}</span>
                </div>
              )}

              {/* NOW ON MAT */}
              <div className="p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-[#EBF5F0] dark:bg-[#0E2118] text-[#296D4C] dark:text-[#5AD197] font-extrabold text-[11px] uppercase tracking-wide border border-[#32835C]/35">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#32835C]" />
                    Now On Mat
                  </span>
                  {liveMat?.videoReview?.status === 'reviewing' ? (
                    <span className="px-2 py-0.5 rounded bg-[#F5B800] text-[#0B0E14] text-[10px] font-black uppercase tracking-wider">
                      VR Review · {liveMat.videoReview.side.toUpperCase()}
                    </span>
                  ) : nowBout ? (
                    <span className="text-xs font-mono-tabular font-bold text-[#716D65] dark:text-[#A8A298]">
                      Bout #{nowBout.number} · {getBoutRoundLabel(nowBout, nowBracket?.rounds.length ?? 1)}
                    </span>
                  ) : null}
                </div>

                {(nowBout && nowBracket) || useLiveScores ? (
                  <div className="space-y-4">
                    <div className="text-xs text-[#716D65] dark:text-[#A8A298] font-semibold truncate">
                      {nowBracket?.divisionName || liveMat?.divisionName || ''}
                    </div>

                    {/* RED VS BLUE ARENA SCOREBUG */}
                    <div className="grid grid-cols-2 gap-3">
                      {/* AKA */}
                      <div className="rounded-xl bg-[#FCEEEC]/60 dark:bg-[#2A1412] border border-[#C83E35]/35 p-3 text-center">
                        <div className="text-[10px] font-extrabold tracking-wider text-[#C83E35] dark:text-[#F26B61] uppercase">
                          AKA · Red {liveMat?.akaSenshu ? '· SENSHU' : ''}
                        </div>
                        <div className="text-sm font-extrabold text-[#27251F] dark:text-[#F5F2EB] mt-1 truncate">
                          {displayAkaName}
                        </div>
                        <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] truncate">
                          {displayAkaDojo}
                        </div>
                        <div className="text-4xl font-black font-mono-tabular text-[#C83E35] dark:text-[#F26B61] mt-2">
                          {displayAkaScore}
                        </div>
                      </div>

                      {/* AO */}
                      <div className="rounded-xl bg-[#EDF3FC]/60 dark:bg-[#101C30] border border-[#2861CE]/35 p-3 text-center">
                        <div className="text-[10px] font-extrabold tracking-wider text-[#2861CE] dark:text-[#6CA2FF] uppercase">
                          AO · Blue {liveMat?.aoSenshu ? '· SENSHU' : ''}
                        </div>
                        <div className="text-sm font-extrabold text-[#27251F] dark:text-[#F5F2EB] mt-1 truncate">
                          {displayAoName}
                        </div>
                        <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] truncate">
                          {displayAoDojo}
                        </div>
                        <div className="text-4xl font-black font-mono-tabular text-[#2861CE] dark:text-[#6CA2FF] mt-2">
                          {displayAoScore}
                        </div>
                      </div>
                    </div>

                    {/* PRE-BOUT / LIVE CROWD HYPE VOTING BAR */}
                    {hype && nowBout && (
                      <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-3 space-y-2">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-extrabold text-[#8A692B] dark:text-[#DFBE76] flex items-center gap-1">
                            <Flame className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" />
                            Live Crowd Hype Bar
                          </span>
                          <span className="font-mono-tabular text-[11px] text-[#716D65] dark:text-[#A8A298]">
                            {hype.totalVotes} fan votes
                          </span>
                        </div>

                        {/* PERCENTAGE BAR */}
                        <div className="h-4 rounded-full overflow-hidden flex bg-[#E8E2D8] dark:bg-[#1F1D1A] p-0.5">
                          <div
                            style={{ width: `${hype.akaPercent}%` }}
                            className="bg-[#C83E35] rounded-l-full transition-all duration-300 flex items-center justify-start pl-2"
                          >
                            <span className="text-[10px] font-black text-white font-mono-tabular">
                              {hype.akaPercent}%
                            </span>
                          </div>
                          <div
                            style={{ width: `${hype.aoPercent}%` }}
                            className="bg-[#2861CE] rounded-r-full transition-all duration-300 flex items-center justify-end pr-2"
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
                            className={`py-2 rounded-[10px] text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                              userVotedSide === 'aka'
                                ? 'bg-[#C83E35] text-white ring-2 ring-[#C83E35]/40'
                                : 'bg-[#FCEEEC] dark:bg-[#241010] hover:bg-[#F9DDD9] dark:hover:bg-[#331616] text-[#C83E35] dark:text-[#F26B61] border border-[#C83E35]/30'
                            }`}
                          >
                            <Flame className="w-3.5 h-3.5" />
                            {userVotedSide === 'aka' ? 'You Voted AKA!' : 'Cheer AKA (Red)'}
                          </button>

                          <button
                            type="button"
                            disabled={Boolean(userVotedSide)}
                            onClick={() => handleVote(nowBout.id, 'ao')}
                            className={`py-2 rounded-[10px] text-xs font-extrabold flex items-center justify-center gap-1.5 transition-all ${
                              userVotedSide === 'ao'
                                ? 'bg-[#2861CE] text-white ring-2 ring-[#2861CE]/40'
                                : 'bg-[#EDF3FC] dark:bg-[#0E1A2E] hover:bg-[#DCE7F9] dark:hover:bg-[#152542] text-[#2861CE] dark:text-[#6CA2FF] border border-[#2861CE]/30'
                            }`}
                          >
                            <Zap className="w-3.5 h-3.5" />
                            {userVotedSide === 'ao' ? 'You Voted AO!' : 'Cheer AO (Blue)'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="py-6 text-center text-xs text-[#716D65] dark:text-[#A8A298]">
                    Mat is currently clear or awaiting next bout assignment.
                  </div>
                )}

                {/* UPCOMING QUEUE WITH LIVE ETAS */}
                <div className="pt-3 border-t border-[#EEE9E0] dark:border-[#1B1A17] space-y-2">
                  <div className="text-xs font-bold text-[#27251F] dark:text-[#F5F2EB]">Next Bouts (Live Schedule):</div>

                  {qData.upcomingBouts.slice(1, 5).map(({ bout, bracket }, idx) => {
                    const eta = qData.etas.get(bout.id);
                    const isNext = idx === 0;

                    return (
                      <div
                        key={bout.id}
                        className={`p-2.5 rounded-xl border flex items-center justify-between gap-3 ${
                          isNext
                            ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D]/45'
                            : 'bg-[#FFFDF9] dark:bg-[#111111] border-[#E8E2D8] dark:border-[#22201D]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono-tabular font-extrabold ${
                                isNext ? 'bg-[#B9954D] text-white' : 'bg-[#F1EDE4] dark:bg-[#0A0A0A] text-[#716D65] dark:text-[#A8A298]'
                              }`}
                            >
                              {eta?.queueBadge ?? `Queued #${idx + 2}`}
                            </span>
                            <span className="text-xs font-bold text-[#27251F] dark:text-[#F5F2EB] truncate">
                              Bout #{bout.number}: {bout.aka?.name} vs {bout.ao?.name}
                            </span>
                          </div>
                          <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] truncate mt-0.5">
                            {bracket.divisionName}
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="text-xs font-mono-tabular font-bold text-[#8A692B] dark:text-[#DFBE76]">
                            {eta?.estimatedStartTimeStr ?? '--:--'}
                          </div>
                          <div className="text-[10px] text-[#716D65] dark:text-[#A8A298]">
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4"
          onClick={() => setShowAthletePicker(false)}
        >
          <div
            className="w-full max-w-md rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-5 space-y-4 shadow-[0_24px_60px_rgba(39,37,31,0.16)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-2 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-[#B9954D] dark:text-[#D9B76E]" />
                <h3 className="text-base font-extrabold text-[#27251F] dark:text-[#F5F2EB]">Track Athletes</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAthletePicker(false)}
                className="p-1 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-[#716D65] dark:text-[#A8A298]">
              Select your students or children to receive instant on-screen and vibrating alerts when they are 2 bouts away or fighting on mat.
            </p>

            <div className="relative">
              <Search className="w-4 h-4 text-[#A09A90] dark:text-[#787268] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="Search athlete or dojo name..."
                value={athleteSearch}
                onChange={(e) => setAthleteSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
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
                    className={`w-full p-2.5 rounded-[10px] border text-left flex items-center justify-between gap-2 transition-colors ${
                      isTracked
                        ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] text-[#27251F] dark:text-[#F5F2EB]'
                        : 'bg-[#FFFDF9] dark:bg-[#111111] border-[#E8E2D8] dark:border-[#22201D] text-[#27251F] dark:text-[#F5F2EB] hover:border-[#D8D0C2]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-xs truncate">{a.name}</div>
                      <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] truncate">{a.dojo}</div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold ${
                        isTracked ? 'bg-[#B9954D] text-white' : 'bg-[#F1EDE4] dark:bg-[#0A0A0A] text-[#716D65] dark:text-[#A8A298]'
                      }`}
                    >
                      {isTracked ? 'Tracking' : '+ Track'}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setShowAthletePicker(false)}
              className="w-full py-2.5 rounded-[10px] bg-[#27251F] dark:bg-[#B9954D] dark:text-[#0A0A0A] hover:bg-[#3A372F] dark:hover:bg-[#C9A45A] text-white font-extrabold text-xs transition-colors"
            >
              Done Tracking
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
