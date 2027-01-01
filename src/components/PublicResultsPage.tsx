import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Loader2, Medal, RefreshCw, Search, Trophy } from 'lucide-react';
import type { TournamentState } from '../types';
import {
  buildNormalizedDivisionPodiums,
  computeNormalizedStandings,
  fetchFreshWinnersFromFirestore,
  flattenNormalizedWinners,
  type FreshWinnersPayload,
  type NormalizedWinnerEntry,
} from '../utils/winnersLoader';
import { KaaiEmblem } from './KaaiLogo';

const PUBLIC_RESULTS_STORAGE_KEY = 'kaai_public_results_snapshot_v1';

// Kept for backward compatibility with existing callers; PublicResultsPage never reads localStorage.
export function savePublicResultsSnapshot(state: TournamentState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PUBLIC_RESULTS_STORAGE_KEY,
      JSON.stringify({
        savedAt: new Date().toISOString(),
        state,
      }),
    );
  } catch {
    // ignore storage quota issues
  }
}

export function isPublicResultsMode(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return (
    params.get('publicResults') === '1' ||
    params.get('results') === '1' ||
    params.get('view') === 'public-results'
  );
}

export function getPublicResultsShareUrl(ownerUid?: string | null, tournamentId?: string | null): string {
  const qs = new URLSearchParams({ publicResults: '1' });
  if (ownerUid) qs.set('owner', ownerUid);
  if (tournamentId) qs.set('tournament', tournamentId);
  if (typeof window === 'undefined') return `?${qs.toString()}`;
  const url = new URL(window.location.href);
  url.search = `?${qs.toString()}`;
  return url.toString();
}

interface PublicResultsPageProps {
  state?: TournamentState;
  onBack?: () => void;
  embedded?: boolean;
}

export function PublicResultsPage({
  state: propState,
  onBack,
  embedded = false,
}: PublicResultsPageProps) {
  const [search, setSearch] = useState('');
  const [dojoFilter, setDojoFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [standingGroup, setStandingGroup] = useState<'dojo' | 'district' | 'state'>('dojo');

  const [payload, setPayload] = useState<FreshWinnersPayload | null>(null);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);

  const loadLiveResults = useCallback(async () => {
    setCloudLoading(true);
    setCloudError(null);
    try {
      const fresh = await fetchFreshWinnersFromFirestore();
      setPayload(fresh);
    } catch (err) {
      setPayload(null);
      setCloudError(
        err instanceof Error ? err.message : 'Unable to load shared results from MySQL Cloud.',
      );
    } finally {
      setCloudLoading(false);
    }
  }, []);

  useEffect(() => {
    if (propState && embedded) return;
    void loadLiveResults();
  }, [propState, embedded, loadLiveResults]);

  const effectivePayload = useMemo<FreshWinnersPayload | null>(() => {
    if (payload) return payload;
    if (propState && embedded) {
      return {
        ownerUid: '',
        tournamentId: '',
        tournamentName: 'Live Tournament',
        repechageEnabled: propState.repechageEnabled !== false,
        isFrozen: Boolean(propState.frozen),
        frozenAt: propState.frozenAt ?? null,
        divisions: [...propState.kataDivisions, ...propState.kumiteDivisions],
        athletes: propState.athletes,
        brackets: propState.brackets,
        rawDivisionPodiums: new Map(),
        rawBracketPodiums: new Map(),
        fetchedAt: new Date().toISOString(),
      };
    }
    return null;
  }, [payload, propState, embedded]);

  const rows = useMemo<NormalizedWinnerEntry[]>(() => {
    if (!effectivePayload) return [];
    const podiums = buildNormalizedDivisionPodiums(effectivePayload);
    return flattenNormalizedWinners(podiums);
  }, [effectivePayload]);

  const dojoOptions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.dojo))).sort((a, b) => a.localeCompare(b)),
    [rows],
  );

  const categoryOptions = useMemo(
    () =>
      Array.from(new Set(rows.map((r) => r.divisionName))).sort((a, b) => a.localeCompare(b)),
    [rows],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (dojoFilter !== 'all' && r.dojo !== dojoFilter) return false;
      if (categoryFilter !== 'all' && r.divisionName !== categoryFilter) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.dojo.toLowerCase().includes(q) ||
        r.district.toLowerCase().includes(q) ||
        r.stateName.toLowerCase().includes(q) ||
        r.divisionName.toLowerCase().includes(q)
      );
    });
  }, [rows, search, dojoFilter, categoryFilter]);

  const standings = useMemo(
    () => computeNormalizedStandings(filtered, standingGroup),
    [filtered, standingGroup],
  );

  const medalPillClass = (label: NormalizedWinnerEntry['label']) => {
    if (label === 'Gold')
      return 'bg-[#D4AF37]/20 text-[#9C6C22] dark:text-[#D4AF37] border-[#D4AF37]/40';
    if (label === 'Silver')
      return 'bg-[#E5E7EB]/60 dark:bg-[#2A2E37] text-[#374151] dark:text-[#E5E7EB] border-[#D1D5DB] dark:border-[#3A404C]';
    if (label === 'Bronze')
      return 'bg-[#C28A35]/15 text-[#8A5A1A] dark:text-[#E5AC4E] border-[#C28A35]/35';
    return 'bg-[#F1EDE4] dark:bg-[#1C1F26] text-[#716D65] dark:text-[#9CA3AF] border-[#E8E2D8] dark:border-[#262A33]';
  };

  return (
    <div
      className={
        embedded
          ? 'space-y-5'
          : 'min-h-screen bg-[#F7F4ED] dark:bg-[#0C0D10] text-[#27251F] dark:text-[#F3F4F6] px-4 md:px-8 py-8'
      }
    >
      <div className={embedded ? 'space-y-5' : 'max-w-5xl mx-auto space-y-6'}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB] hover:bg-[#F1EDE4] dark:hover:bg-[#242933] transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back
              </button>
            )}
            {!embedded && <KaaiEmblem className="w-9 h-9 rounded-[10px]" />}
            <div>
              <h1 className="text-xl md:text-2xl font-bold tracking-tight text-[#27251F] dark:text-[#F3F4F6]">
                Official Public Results
              </h1>
              <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] mt-0.5">
                Live MySQL Cloud lookup for parents and coaches · No login required
                {effectivePayload?.fetchedAt
                  ? ` · Synced ${new Date(effectivePayload.fetchedAt).toLocaleTimeString()}`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!embedded && (
              <button
                type="button"
                onClick={() => void loadLiveResults()}
                disabled={cloudLoading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-[#FFFFFF] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] hover:border-[#D4AF37] disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${cloudLoading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            )}
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-[10px] bg-[#FFFFFF] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] text-xs font-semibold text-[#716D65] dark:text-[#9CA3AF] tabular-nums">
              <Trophy className="w-3.5 h-3.5 text-[#D4AF37]" />
              {filtered.length} result{filtered.length === 1 ? '' : 's'}
            </div>
          </div>
        </div>

        {cloudLoading ? (
          <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] py-16 flex flex-col items-center justify-center gap-3">
            <Loader2 className="w-8 h-8 text-[#D4AF37] animate-spin" />
            <div className="text-sm font-semibold text-[#27251F] dark:text-[#F3F4F6]">
              Loading live results from MySQL Cloud...
            </div>
          </div>
        ) : cloudError ? (
          <div className="rounded-[16px] bg-[#241010] border border-[#C83E35]/40 p-5 flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-[#F88E86]">{cloudError}</span>
            <button
              type="button"
              onClick={() => void loadLiveResults()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-[8px] bg-[#D4AF37] text-[#0C0D10]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
          </div>
        ) : rows.length === 0 ? (
          <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] py-16 px-6 text-center space-y-2">
            <Medal className="w-9 h-9 text-[#D4AF37]/60 mx-auto" />
            <div className="text-sm font-bold text-[#27251F] dark:text-[#F3F4F6]">
              No completed divisions yet — finish scoring a division to see winners here
            </div>
            <p className="text-xs text-[#716D65] dark:text-[#9CA3AF]">
              Completed Kata pools and Kumite podiums will appear here automatically.
            </p>
          </div>
        ) : (
          <>
            <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 space-y-4">
              <div className="grid sm:grid-cols-3 gap-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-[#A09A90] dark:text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search athlete, dojo, district, state..."
                    className="w-full pl-9 pr-3 py-2 text-xs rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6] placeholder:text-[#A09A90] dark:placeholder:text-[#6B7280] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>

                <select
                  value={dojoFilter}
                  onChange={(e) => setDojoFilter(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6] focus:outline-none focus:border-[#D4AF37]"
                >
                  <option value="all">All Dojos ({dojoOptions.length})</option>
                  {dojoOptions.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>

                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6] focus:outline-none focus:border-[#D4AF37]"
                >
                  <option value="all">All Categories ({categoryOptions.length})</option>
                  {categoryOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              {standings.length > 0 && (
                <div className="space-y-3 pt-2 border-t border-[#EEE9E0] dark:border-[#262A33]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-bold text-[#27251F] dark:text-[#F3F4F6]">
                      Medal Tally ({standingGroup.toUpperCase()})
                    </div>
                    <div className="inline-flex p-0.5 rounded-[8px] bg-[#F1EDE4] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33]">
                      {(['dojo', 'district', 'state'] as const).map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setStandingGroup(g)}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-[6px] capitalize ${
                            standingGroup === g
                              ? 'bg-[#FFFFFF] dark:bg-[#1C1F26] text-[#27251F] dark:text-[#D4AF37]'
                              : 'text-[#716D65] dark:text-[#9CA3AF]'
                          }`}
                        >
                          {g}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="overflow-x-auto scrollbar-thin rounded-[12px] border border-[#E8E2D8] dark:border-[#262A33]">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-[10px] font-semibold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#14161B] border-b border-[#E8E2D8] dark:border-[#262A33]">
                          <th className="py-2 px-3 w-12">Rank</th>
                          <th className="py-2 px-3 capitalize">{standingGroup}</th>
                          <th className="py-2 px-3 text-right">Gold</th>
                          <th className="py-2 px-3 text-right">Silver</th>
                          <th className="py-2 px-3 text-right">Bronze</th>
                          <th className="py-2 px-3 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1D2028]">
                        {standings.slice(0, 10).map((s, idx) => (
                          <tr key={s.key} className="h-10">
                            <td className="px-3 font-bold tabular-nums">#{idx + 1}</td>
                            <td className="px-3 font-semibold">{s.key}</td>
                            <td className="px-3 text-right font-bold tabular-nums text-[#D4AF37]">
                              {s.gold}
                            </td>
                            <td className="px-3 text-right tabular-nums text-[#716D65] dark:text-[#D1D5DB]">
                              {s.silver}
                            </td>
                            <td className="px-3 text-right tabular-nums text-[#C28A35] dark:text-[#E5AC4E]">
                              {s.bronze}
                            </td>
                            <td className="px-3 text-right font-bold tabular-nums">{s.total}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {filtered.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <Medal className="w-8 h-8 text-[#A09A90] dark:text-[#6B7280] mx-auto" />
                  <div className="text-sm font-semibold text-[#27251F] dark:text-[#F3F4F6]">
                    No published results match your filter
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto scrollbar-thin rounded-[12px] border border-[#E8E2D8] dark:border-[#262A33]">
                  <table className="w-full text-[13px]">
                    <thead>
                      <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#14161B] border-b border-[#E8E2D8] dark:border-[#262A33]">
                        <th className="py-2.5 px-4">Placement</th>
                        <th className="py-2.5 px-3">Athlete / Team</th>
                        <th className="py-2.5 px-3">Dojo</th>
                        <th className="py-2.5 px-3">District / State</th>
                        <th className="py-2.5 px-3">Category</th>
                        <th className="py-2.5 px-4 text-right">Discipline</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1D2028]">
                      {filtered.map((row) => (
                        <tr
                          key={row.id}
                          className="h-12 hover:bg-[#F7F4ED]/60 dark:hover:bg-[#1C1F26]/70 transition-colors"
                        >
                          <td className="py-2 px-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2.5 py-0.5 rounded-[6px] text-[11px] font-semibold border ${medalPillClass(
                                row.label,
                              )}`}
                            >
                              {row.label}
                            </span>
                          </td>
                          <td className="py-2 px-3 font-semibold text-[#27251F] dark:text-[#F3F4F6] whitespace-nowrap">
                            {row.name}
                          </td>
                          <td className="py-2 px-3 text-[#716D65] dark:text-[#9CA3AF] whitespace-nowrap">
                            {row.dojo}
                          </td>
                          <td className="py-2 px-3 text-xs text-[#716D65] dark:text-[#9CA3AF] whitespace-nowrap">
                            {row.district} / {row.stateName}
                          </td>
                          <td className="py-2 px-3 text-[#27251F] dark:text-[#E5E7EB]">
                            {row.divisionName}
                          </td>
                          <td className="py-2 px-4 text-right text-xs uppercase font-semibold text-[#716D65] dark:text-[#9CA3AF] whitespace-nowrap">
                            {row.discipline}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
