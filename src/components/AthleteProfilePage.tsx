import { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Award,
  CheckCircle2,
  Clock,
  Download,
  Flame,
  MapPin,
  Medal,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Swords,
  Trophy,
  Volume2,
} from 'lucide-react';
import type { TournamentState } from '../types';
import {
  cacheAthleteStatsLocally,
  computeAthleteProfileStats,
  getAthletePassCode,
  getAthleteProfileIdFromLocation,
  readCachedAthleteStatsLocally,
  readEmbeddedAthleteSnapshotFromLocation,
  type AthleteMedalRecord,
  type AthleteProfileStats,
} from '../utils/athleteStats';
import { announcePlayerName, speakIndianCallout } from '../utils/audio';
import { loadLocalSnapshot } from '../utils/localDb';
import {
  downloadCertificatesPdf,
  loadCertificateSettings,
} from '../utils/pdfPassesAndCerts';
import { hasActiveBackendServer, resolveApiUrl } from '../utils/serverEndpoint';

interface AthleteProfilePageProps {
  athleteIdOverride?: string | null;
  liveState?: TournamentState | null;
  onBackToApp?: () => void;
}

export function AthleteProfilePage({
  athleteIdOverride,
  liveState,
  onBackToApp,
}: AthleteProfilePageProps) {
  const [stats, setStats] = useState<AthleteProfileStats | null>(() => {
    const targetId = athleteIdOverride || getAthleteProfileIdFromLocation();
    if (liveState && targetId) {
      const ath = liveState.athletes.find((a) => a.id === targetId);
      if (ath) return computeAthleteProfileStats(ath, liveState);
    }
    const embedded = readEmbeddedAthleteSnapshotFromLocation();
    if (targetId) {
      const cached = readCachedAthleteStatsLocally(targetId);
      if (cached) return cached;
    }
    return embedded;
  });
  const [sourceLabel, setSourceLabel] = useState<'Live Server' | 'Device Cache' | 'Offline QR Pass'>(
    liveState ? 'Live Server' : 'Offline QR Pass',
  );
  const [refreshing, setRefreshing] = useState(false);
  const [voiceFeedback, setVoiceFeedback] = useState<string | null>(null);

  const loadBestStats = useCallback(async () => {
    const targetId = athleteIdOverride || getAthleteProfileIdFromLocation();
    if (!targetId) return;

    if (liveState) {
      const found = liveState.athletes.find((a) => a.id === targetId);
      if (found) {
        const computed = computeAthleteProfileStats(found, liveState);
        cacheAthleteStatsLocally(computed);
        setStats(computed);
        setSourceLabel('Live Server');
        return;
      }
    }

    setRefreshing(true);
    try {
      // 1. Try live server when online & server connected
      const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (isOnline && hasActiveBackendServer()) {
        try {
          const res = await fetch(resolveApiUrl('/api/state'), { cache: 'no-store' });
          if (res.ok) {
            const serverState = (await res.json()) as TournamentState;
            const found = serverState.athletes?.find((a) => a.id === targetId);
            if (found) {
              const computed = computeAthleteProfileStats(found, serverState);
              cacheAthleteStatsLocally(computed);
              setStats(computed);
              setSourceLabel('Live Server');
              return;
            }
          }
        } catch {
          // fallback to IndexedDB / cache / embedded payload
        }
      }

      // 2. Try IndexedDB snapshot on this device
      const localSnap = await loadLocalSnapshot();
      if (localSnap) {
        const found = localSnap.state.athletes.find((a) => a.id === targetId);
        if (found) {
          const computed = computeAthleteProfileStats(found, localSnap.state);
          cacheAthleteStatsLocally(computed);
          setStats(computed);
          setSourceLabel('Device Cache');
          return;
        }
      }

      // 3. Try localStorage cache (used by Electron / offline popup)
      const cached = readCachedAthleteStatsLocally(targetId);
      if (cached) {
        setStats(cached);
        setSourceLabel('Device Cache');
        return;
      }

      // 4. Fallback to embedded base64url payload inside QR link (#p=...)
      const embedded = readEmbeddedAthleteSnapshotFromLocation();
      if (embedded) {
        setStats(embedded);
        setSourceLabel('Offline QR Pass');
      }
    } finally {
      setRefreshing(false);
    }
  }, [athleteIdOverride, liveState]);

  useEffect(() => {
    void loadBestStats();
  }, [loadBestStats]);

  // Listen for localStorage updates so Electron popup updates live
  useEffect(() => {
    const targetId = athleteIdOverride || getAthleteProfileIdFromLocation();
    if (!targetId) return;
    const onStorage = () => {
      const cached = readCachedAthleteStatsLocally(targetId);
      if (cached) setStats(cached);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [athleteIdOverride]);

  function handleCallOutPlayer() {
    if (!stats) return;
    const tatami = stats.kataTatami || stats.kumiteTatami || null;
    const ok = announcePlayerName(stats.name, stats.dojo, tatami);
    if (!ok) {
      speakIndianCallout(stats.name);
    }
    setVoiceFeedback('Announced with Indian English referee cadence');
    window.setTimeout(() => setVoiceFeedback(null), 2600);
  }

  function handleDownloadMedalCertificate(medal: AthleteMedalRecord) {
    if (!stats) return;
    const settings = loadCertificateSettings();
    downloadCertificatesPdf(
      [
        {
          athleteName: stats.name,
          dojo: stats.dojo,
          divisionName: medal.divisionName,
          discipline: medal.discipline,
          placeKey: medal.placeKey,
          placeLabel: medal.place,
          tatami: medal.tatami,
        },
      ],
      settings,
      `${stats.name}-${medal.divisionName}`,
    );
  }

  if (!stats) {
    return (
      <div className="min-h-screen bg-[#070B14] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-[#111827] border border-slate-800 p-8 text-center shadow-2xl">
          <ShieldCheck className="w-12 h-12 text-amber-400 mx-auto mb-3" />
          <h1 className="text-xl font-extrabold text-white">Athlete Fighter Profile</h1>
          <p className="text-sm text-slate-400 mt-2 leading-relaxed">
            No tournament profile data was found for this QR code on this device. Scan a valid KAAI Athlete QR Pass or open the athlete profile from the tournament desk.
          </p>
          {onBackToApp && (
            <button
              type="button"
              onClick={onBackToApp}
              className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-lg"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Return to Tournament Desk
            </button>
          )}
        </div>
      </div>
    );
  }

  const winRate =
    stats.wins + stats.losses > 0
      ? Math.round((stats.wins / (stats.wins + stats.losses)) * 100)
      : 0;

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 pb-14">
      {/* TOP BAR */}
      <div className="border-b border-slate-800/80 bg-[#0B1120]/95 backdrop-blur sticky top-0 z-30">
        <div className="max-w-5xl mx-auto px-4 md:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {onBackToApp && (
              <button
                type="button"
                onClick={onBackToApp}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
            )}
            <div>
              <div className="text-[11px] font-bold uppercase tracking-widest text-amber-400">
                KAAI Official Fighter Pass
              </div>
              <div className="text-xs text-slate-400">
                Data Source:{' '}
                <span className="text-slate-200 font-semibold">{sourceLabel}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCallOutPlayer}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold transition-colors"
            >
              <Volume2 className="w-3.5 h-3.5" />
              Call Out Name (IN)
            </button>

            <button
              type="button"
              disabled={refreshing}
              onClick={() => void loadBestStats()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-4 md:px-6 pt-6 space-y-6">
        {voiceFeedback && (
          <div className="rounded-xl bg-amber-950/50 border border-amber-500/50 px-4 py-2 text-xs font-semibold text-amber-200 flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-amber-400" />
            {voiceFeedback}
          </div>
        )}

        {/* HERO FIGHTER BANNER */}
        <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#131D36] via-[#0E1628] to-[#0B101D] border border-slate-700/80 p-6 md:p-8 shadow-2xl">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div className="space-y-3 max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-extrabold uppercase tracking-wide border ${
                    stats.checkedIn
                      ? 'bg-emerald-950/70 border-emerald-500/60 text-emerald-300'
                      : 'bg-amber-950/60 border-amber-600/50 text-amber-300'
                  }`}
                >
                  {stats.checkedIn ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Checked In
                    </>
                  ) : (
                    <>
                      <Clock className="w-3.5 h-3.5" />
                      Check-In Pending
                    </>
                  )}
                </span>

                <span className="px-3 py-1 rounded-md bg-blue-950/70 border border-blue-700/60 text-blue-200 text-xs font-bold uppercase">
                  {stats.discipline === 'Both' ? 'Kata + Kumite' : stats.discipline}
                </span>

                {stats.medals.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-amber-400 text-slate-950 text-xs font-extrabold uppercase">
                    <Trophy className="w-3.5 h-3.5" />
                    {stats.medals.length} {stats.medals.length === 1 ? 'Podium' : 'Podiums'}
                  </span>
                )}
              </div>

              <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight text-white">
                {stats.name}
              </h1>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-300">
                <span className="font-bold text-amber-300">{stats.dojo}</span>
                <span>·</span>
                <span>{stats.gender}</span>
                <span>·</span>
                <span className="font-mono-tabular">
                  {stats.age !== null ? `${stats.age} Years` : 'Age —'}
                </span>
                <span>·</span>
                <span className="font-mono-tabular">{stats.weight} kg</span>
                <span>·</span>
                <span className="font-mono-tabular font-bold text-sky-300">
                  Pass {getAthletePassCode(stats.id)}
                </span>
              </div>
            </div>

            {/* FIGHTER BADGE SUMMARY */}
            <div className="grid grid-cols-2 gap-3 min-w-[230px]">
              <div className="rounded-xl bg-slate-950/70 border border-slate-800 px-4 py-3 text-center">
                <div className="text-[11px] font-semibold uppercase text-slate-400">
                  Bout Record
                </div>
                <div className="text-2xl font-extrabold font-mono-tabular text-white mt-1">
                  {stats.wins}W - {stats.losses}L
                </div>
                <div className="text-[11px] text-emerald-400 font-mono-tabular mt-0.5">
                  {stats.wins + stats.losses > 0 ? `${winRate}% Win Rate` : 'Ready to Compete'}
                </div>
              </div>

              <div className="rounded-xl bg-slate-950/70 border border-slate-800 px-4 py-3 text-center">
                <div className="text-[11px] font-semibold uppercase text-slate-400">
                  {stats.highestKataScore > 0 ? 'Best Kata' : 'Kumite Pts'}
                </div>
                <div className="text-2xl font-extrabold font-mono-tabular text-amber-300 mt-1">
                  {stats.highestKataScore > 0
                    ? stats.highestKataScore.toFixed(1)
                    : stats.totalKumitePoints}
                </div>
                <div className="text-[11px] text-slate-400 font-mono-tabular mt-0.5">
                  {stats.highestKataScore > 0 && stats.totalKumitePoints > 0
                    ? `${stats.totalKumitePoints} Kumite pts`
                    : stats.kataPool?.rank
                      ? `Pool Rank #${stats.kataPool.rank}`
                      : 'Tournament Total'}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* MEDALS & DOWNLOADABLE CERTIFICATES */}
        {stats.medals.length > 0 && (
          <section className="rounded-2xl bg-[#111827] border border-amber-500/40 p-6 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-base font-extrabold text-amber-300 flex items-center gap-2">
                <Award className="w-5 h-5" />
                Championship Podium Honors
              </h2>
              <span className="text-xs text-slate-400">
                Download official landscape PDF certificates
              </span>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              {stats.medals.map((medal, idx) => {
                const badgeCls =
                  medal.placeKey === 'gold'
                    ? 'bg-amber-400 text-slate-950'
                    : medal.placeKey === 'silver'
                      ? 'bg-slate-300 text-slate-950'
                      : medal.placeKey === 'bronze'
                        ? 'bg-orange-400 text-slate-950'
                        : 'bg-blue-600 text-white';
                return (
                  <div
                    key={`${medal.divisionName}-${idx}`}
                    className="rounded-xl bg-slate-950/80 border border-slate-800 p-4 flex items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded text-[11px] font-extrabold uppercase ${badgeCls}`}
                      >
                        {medal.place}
                      </span>
                      <div className="text-sm font-bold text-white mt-2 truncate">
                        {medal.divisionName}
                      </div>
                      <div className="text-xs text-slate-400 uppercase font-mono-tabular mt-0.5">
                        {medal.discipline}
                        {medal.tatami ? ` · ${medal.tatami}` : ''}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleDownloadMedalCertificate(medal)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold transition-colors shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Certificate PDF
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* DIVISIONS & TATAMI MAT ASSIGNMENTS */}
        <section className="grid md:grid-cols-2 gap-5">
          <div className="rounded-2xl bg-[#111827] border border-slate-800 p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-violet-300 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4" />
                Kata Category &amp; Mat
              </span>
              {stats.kataTatami && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-violet-950/70 border border-violet-700/70 text-violet-200 text-xs font-bold">
                  <MapPin className="w-3 h-3" />
                  {stats.kataTatami}
                </span>
              )}
            </div>
            <div className="text-lg font-extrabold text-white mt-2">
              {stats.discipline === 'Kumite' ? 'Not Entered' : stats.kataDivision}
            </div>
            {stats.kataPool && (
              <div className="mt-4 pt-4 border-t border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">Category Pool Standing</span>
                  <span className="font-extrabold font-mono-tabular text-amber-300">
                    {stats.kataPool.rank
                      ? `Rank #${stats.kataPool.rank} of ${stats.kataPool.totalCompetitors}`
                      : 'Awaiting Performance'}
                  </span>
                </div>
                {stats.kataPool.totalScore > 0 && (
                  <>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-400">Trimmed Score</span>
                      <span className="text-xl font-extrabold font-mono-tabular text-white">
                        {stats.kataPool.totalScore.toFixed(1)}
                      </span>
                    </div>
                    <div className="grid grid-cols-5 gap-1.5 pt-1">
                      {Array.from({ length: 5 }, (_, i) => {
                        const s = stats.kataPool?.judgeScores[i];
                        return (
                          <div
                            key={i}
                            className="rounded-lg bg-slate-950 border border-slate-800 py-1.5 text-center"
                          >
                            <div className="text-[10px] text-slate-500 font-bold">J{i + 1}</div>
                            <div className="text-xs font-extrabold font-mono-tabular text-slate-200 mt-0.5">
                              {typeof s === 'number' ? s.toFixed(1) : '—'}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-[#111827] border border-slate-800 p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-wider text-red-300 flex items-center gap-1.5">
                <Swords className="w-4 h-4" />
                Kumite Category &amp; Mat
              </span>
              {stats.kumiteTatami && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-red-950/70 border border-red-700/70 text-red-200 text-xs font-bold">
                  <MapPin className="w-3 h-3" />
                  {stats.kumiteTatami}
                </span>
              )}
            </div>
            <div className="text-lg font-extrabold text-white mt-2">
              {stats.discipline === 'Kata' ? 'Not Entered' : stats.kumiteDivision}
            </div>
            <div className="mt-4 pt-4 border-t border-slate-800 grid grid-cols-3 gap-3 text-center">
              <div className="rounded-lg bg-slate-950 border border-slate-800 p-2.5">
                <div className="text-[10px] text-slate-400 uppercase">Points</div>
                <div className="text-lg font-extrabold font-mono-tabular text-white mt-0.5">
                  {stats.totalKumitePoints}
                </div>
              </div>
              <div className="rounded-lg bg-slate-950 border border-slate-800 p-2.5">
                <div className="text-[10px] text-slate-400 uppercase">Wins</div>
                <div className="text-lg font-extrabold font-mono-tabular text-emerald-400 mt-0.5">
                  {stats.wins}
                </div>
              </div>
              <div className="rounded-lg bg-slate-950 border border-slate-800 p-2.5">
                <div className="text-[10px] text-slate-400 uppercase">Pending</div>
                <div className="text-lg font-extrabold font-mono-tabular text-amber-300 mt-0.5">
                  {stats.pendingBouts}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* MATCH-BY-MATCH TIMELINE */}
        <section className="rounded-2xl bg-[#111827] border border-slate-800 p-6">
          <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-800">
            <h2 className="text-base font-extrabold text-white flex items-center gap-2">
              <Flame className="w-4 h-4 text-amber-400" />
              Tournament Bout History &amp; Schedule
            </h2>
            <span className="text-xs font-mono-tabular text-slate-400">
              {stats.bouts.length} {stats.bouts.length === 1 ? 'bout' : 'bouts'}
            </span>
          </div>

          {stats.bouts.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-400">
              {stats.kataPool
                ? 'Competes via Category Pool (Top 4) scoring — standings shown above.'
                : 'No 1v1 bouts scheduled yet for this athlete.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-800/80 mt-2">
              {stats.bouts.map((b) => {
                const badgeCls =
                  b.result === 'won'
                    ? 'bg-emerald-950/70 border-emerald-600/60 text-emerald-300'
                    : b.result === 'lost'
                      ? 'bg-rose-950/70 border-rose-700/60 text-rose-300'
                      : 'bg-slate-900 border-slate-700 text-amber-300';
                return (
                  <div
                    key={b.boutId}
                    className="py-3.5 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap text-xs">
                        <span className="font-mono-tabular font-extrabold text-white">
                          Bout #{b.boutNumber}
                        </span>
                        <span className="text-slate-400">· {b.roundLabel}</span>
                        <span
                          className={`px-2 py-0.5 rounded font-bold uppercase text-[10px] ${
                            b.side === 'aka'
                              ? 'bg-red-950 text-red-300 border border-red-800/70'
                              : 'bg-blue-950 text-blue-300 border border-blue-800/70'
                          }`}
                        >
                          {b.side.toUpperCase()}
                        </span>
                        {b.tatami && (
                          <span className="text-[11px] text-slate-400 font-semibold">
                            · {b.tatami}
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-bold text-slate-100">
                        vs {b.opponentName}{' '}
                        {b.opponentDojo && (
                          <span className="text-xs font-normal text-slate-400">
                            ({b.opponentDojo})
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-3">
                      {b.discipline === 'kumite' ? (
                        <div className="text-right font-mono-tabular">
                          <div className="text-base font-extrabold text-white">
                            {b.myScore} - {b.opponentScore}
                          </div>
                          {b.winReason && (
                            <div className="text-[11px] text-slate-400">{b.winReason}</div>
                          )}
                        </div>
                      ) : (
                        typeof b.kataTotal === 'number' &&
                        b.kataTotal > 0 && (
                          <div className="text-right font-mono-tabular">
                            <div className="text-base font-extrabold text-amber-300">
                              {b.kataTotal.toFixed(1)} pts
                            </div>
                            {b.winReason && (
                              <div className="text-[11px] text-slate-400">{b.winReason}</div>
                            )}
                          </div>
                        )
                      )}

                      <span
                        className={`px-2.5 py-1 rounded-lg border text-xs font-extrabold uppercase ${badgeCls}`}
                      >
                        {b.result === 'won'
                          ? 'WIN'
                          : b.result === 'lost'
                            ? 'LOSS'
                            : 'UPCOMING'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <footer className="text-center text-xs text-slate-500 pt-2">
          <Medal className="w-3.5 h-3.5 inline mr-1 text-amber-400" />
          KAAI Karate Tournament Manager · Fighter Profile works both Online &amp; Offline
        </footer>
      </div>
    </div>
  );
}
