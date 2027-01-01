import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
  Loader2,
  Lock,
  Printer,
  RefreshCw,
  Share2,
  SlidersHorizontal,
  Trophy,
  Unlock,
} from 'lucide-react';
import type { TournamentState } from '../types';
import {
  downloadCertificatesPdf,
  loadCertificateSettings,
  resolveStaffProfile,
  saveCertificateSettings,
  type CertificateRecipient,
  type CertificateSettings,
} from '../utils/pdfPassesAndCerts';
import { computeBracketPodium } from '../utils/tournament';
import {
  buildNormalizedDivisionPodiums,
  computeNormalizedStandings,
  fetchFreshWinnersFromFirestore,
  flattenNormalizedWinners,
  type FreshWinnersPayload,
} from '../utils/winnersLoader';
import { auth, getActiveCloudTournamentId } from '../lib/firebase';
import {
  loadTournamentFromCloud,
  saveFrozenSnapshotToCloud,
  unfreezeCloudTournament,
} from '../lib/firestoreSync';
import { resolveWorkspaceUid } from '../utils/workspaceRoles';
import { CertificateStudioPanel } from './CertificateStudioPanel';
import {
  getPublicResultsShareUrl,
  PublicResultsPage,
  savePublicResultsSnapshot,
} from './PublicResultsPage';

interface HighlightsViewProps {
  state: TournamentState;
  onOpenAthleteProfile?: (athleteId: string) => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

type ActivePanel =
  | null
  | 'medals'
  | 'certificates'
  | 'attendance'
  | 'freeze'
  | 'public-results';

type CertGroupTab = 'medalists' | 'participants' | 'referees' | 'volunteers';

interface FreezeMeta {
  frozen: boolean;
  frozenAt: string | null;
}

const FREEZE_STORAGE_KEY = 'kaai_tournament_freeze_v1';

function loadFreezeMeta(): FreezeMeta {
  if (typeof window === 'undefined') return { frozen: false, frozenAt: null };
  try {
    const raw = window.localStorage.getItem(FREEZE_STORAGE_KEY);
    if (!raw) return { frozen: false, frozenAt: null };
    const parsed = JSON.parse(raw) as Partial<FreezeMeta>;
    return {
      frozen: Boolean(parsed.frozen),
      frozenAt: typeof parsed.frozenAt === 'string' ? parsed.frozenAt : null,
    };
  } catch {
    return { frozen: false, frozenAt: null };
  }
}

function saveFreezeMeta(meta: FreezeMeta): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FREEZE_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // ignore
  }
}

function makeSerialNumber(prefix: string, index: number, seed: string): string {
  const year = new Date().getFullYear();
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) % 10000;
  }
  const code = String(Math.abs(hash)).padStart(4, '0');
  return `KAAI-${year}-${prefix}-${String(index + 1).padStart(3, '0')}-${code}`;
}

function downloadFile(content: string, fileName: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

function csvEscape(v: string | number | boolean | null | undefined): string {
  const s = String(v ?? '');
  return `"${s.replace(/"/g, '""')}"`;
}

export function HighlightsView({
  state,
  onOpenAthleteProfile,
  onNotify,
}: HighlightsViewProps) {
  const [activePanel, setActivePanel] = useState<ActivePanel>(null);
  const [onDemandState, setOnDemandState] = useState<TournamentState | null>(null);
  const [loadingPanel, setLoadingPanel] = useState<ActivePanel>(null);

  const effectiveState = onDemandState ?? state;

  async function handleOpenPanel(panelId: Exclude<ActivePanel, null>) {
    // Open the Medals panel immediately so the user sees its live Firestore loading spinner
    if (panelId === 'medals') {
      setActivePanel('medals');
      return;
    }
    if (panelId === 'public-results') {
      savePublicResultsSnapshot(effectiveState);
    }
    const uid = resolveWorkspaceUid(auth.currentUser?.uid);
    if (uid) {
      setLoadingPanel(panelId);
      try {
        const loaded = await loadTournamentFromCloud(uid, getActiveCloudTournamentId());
        setOnDemandState(loaded.state);
        if (panelId === 'public-results') {
          savePublicResultsSnapshot(loaded.state);
        }
      } catch {
        setOnDemandState(null);
      } finally {
        setLoadingPanel(null);
      }
    }
    setActivePanel(panelId);
  }

  const actions: Array<{
    id: Exclude<ActivePanel, null>;
    title: string;
    description: string;
    icon: typeof Trophy;
  }> = [
    {
      id: 'medals',
      title: 'All Medals & Winners List',
      description:
        'Filterable winners roster by category, dojo, district, and state with overall standings sorted by Gold, Silver, and Bronze.',
      icon: Trophy,
    },
    {
      id: 'certificates',
      title: 'Certificates',
      description:
        'Generate print-ready PDFs for medalists, participants, referees, and volunteers with unique serial numbers and template studio.',
      icon: Award,
    },
    {
      id: 'attendance',
      title: 'Check-In Attendance',
      description:
        'View checked-in versus absent or pending athletes, filter by dojo and category, and export the attendance report.',
      icon: ClipboardCheck,
    },
    {
      id: 'freeze',
      title: 'Download Freeze Scoresheet',
      description:
        'Lock final tournament results with a timestamped confirmation and export a read-only PDF, CSV, or JSON snapshot.',
      icon: Lock,
    },
    {
      id: 'public-results',
      title: 'Share Public Results Page',
      description:
        'Open a login-free public results lookup for parents and coaches with a copyable share link.',
      icon: Share2,
    },
  ];

  if (activePanel === null) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-[26px] md:text-[30px] font-bold tracking-tight text-[#27251F] dark:text-[#F3F4F6]">
            Highlights
          </h1>
          <p className="text-[13px] md:text-[14px] text-[#716D65] dark:text-[#9CA3AF] mt-1">
            Select a tool below to load standings, certificates, attendance, frozen scoresheets, or public results on demand.
          </p>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {actions.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                disabled={loadingPanel !== null}
                onClick={() => void handleOpenPanel(item.id)}
                className="group text-left rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] hover:border-[#B9954D] dark:hover:border-[#D4AF37]/60 p-6 transition-all flex flex-col justify-between gap-5 shadow-[0_1px_2px_rgba(0,0,0,0.04)] disabled:opacity-60"
              >
                <div className="space-y-3">
                  <div className="w-10 h-10 rounded-[10px] bg-[#F5F0E5] dark:bg-[#1C1F26] border border-[#E8E2D8] dark:border-[#262A33] flex items-center justify-center group-hover:border-[#D4AF37]/50 transition-colors">
                    <Icon className="w-5 h-5 text-[#B9954D] dark:text-[#D4AF37]" />
                  </div>
                  <h2 className="text-[16px] font-bold text-[#27251F] dark:text-[#F3F4F6]">
                    {item.title}
                  </h2>
                  <p className="text-xs leading-relaxed text-[#716D65] dark:text-[#9CA3AF]">
                    {item.description}
                  </p>
                </div>

                <div className="text-xs font-semibold text-[#B9954D] dark:text-[#D4AF37] inline-flex items-center gap-1">
                  {loadingPanel === item.id ? 'Loading...' : 'Open'}
                  <span aria-hidden="true" className="transition-transform group-hover:translate-x-0.5">
                    →
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap no-print">
        <button
          type="button"
          onClick={() => setActivePanel(null)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB] hover:bg-[#F1EDE4] dark:hover:bg-[#242933] transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Back to Highlights
        </button>
      </div>

      {activePanel === 'medals' && (
        <MedalsAndWinnersPanel
          onOpenAthleteProfile={onOpenAthleteProfile}
          onNotify={onNotify}
        />
      )}

      {activePanel === 'certificates' && (
        <CertificatesHubPanel state={effectiveState} onNotify={onNotify} />
      )}

      {activePanel === 'attendance' && (
        <AttendanceBreakdownPanel state={effectiveState} onNotify={onNotify} />
      )}

      {activePanel === 'freeze' && (
        <FreezeScoresheetPanel state={effectiveState} onNotify={onNotify} />
      )}

      {activePanel === 'public-results' && (
        <SharePublicResultsPanel state={effectiveState} onNotify={onNotify} />
      )}
    </div>
  );
}

/* ==================== 1. ALL MEDALS & WINNERS LIST ==================== */
function MedalsAndWinnersPanel({
  onOpenAthleteProfile,
  onNotify,
}: {
  onOpenAthleteProfile?: (athleteId: string) => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}) {
  const [payload, setPayload] = useState<FreshWinnersPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [categoryFilter, setCategoryFilter] = useState('all');
  const [dojoFilter, setDojoFilter] = useState('all');
  const [districtFilter, setDistrictFilter] = useState('all');
  const [stateFilter, setStateFilter] = useState('all');
  const [standingGroup, setStandingGroup] = useState<'dojo' | 'district' | 'state'>('dojo');

  const loadWinners = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const fresh = await fetchFreshWinnersFromFirestore();
      setPayload(fresh);
    } catch (err) {
      setPayload(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load tournament winners from MySQL Cloud.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWinners();
  }, [loadWinners]);

  const winners = useMemo(() => {
    if (!payload) return [];
    const podiums = buildNormalizedDivisionPodiums(payload);
    return flattenNormalizedWinners(podiums);
  }, [payload]);

  const categoryOptions = useMemo(
    () => Array.from(new Set(winners.map((w) => w.divisionName))).sort(),
    [winners],
  );
  const dojoOptions = useMemo(
    () => Array.from(new Set(winners.map((w) => w.dojo))).sort(),
    [winners],
  );
  const districtOptions = useMemo(
    () => Array.from(new Set(winners.map((w) => w.district))).sort(),
    [winners],
  );
  const stateOptions = useMemo(
    () => Array.from(new Set(winners.map((w) => w.stateName))).sort(),
    [winners],
  );

  const filteredWinners = useMemo(
    () =>
      winners
        .filter((w) => {
          if (categoryFilter !== 'all' && w.divisionName !== categoryFilter) return false;
          if (dojoFilter !== 'all' && w.dojo !== dojoFilter) return false;
          if (districtFilter !== 'all' && w.district !== districtFilter) return false;
          if (stateFilter !== 'all' && w.stateName !== stateFilter) return false;
          return true;
        })
        .sort((a, b) => a.divisionName.localeCompare(b.divisionName) || a.order - b.order),
    [winners, categoryFilter, dojoFilter, districtFilter, stateFilter],
  );

  const standings = useMemo(
    () => computeNormalizedStandings(filteredWinners, standingGroup),
    [filteredWinners, standingGroup],
  );

  const championTeam = standings[0] ?? null;

  function handleExportWinnersCsv() {
    const headers = ['Category', 'Discipline', 'Place', 'Athlete/Team', 'Dojo', 'District', 'State', 'Entry Type'];
    const lines = [
      headers.map(csvEscape).join(','),
      ...filteredWinners.map((w) =>
        [
          w.divisionName,
          w.discipline,
          w.label,
          w.name,
          w.dojo,
          w.district,
          w.stateName,
          w.isTeam ? 'Team' : 'Individual',
        ]
          .map(csvEscape)
          .join(','),
      ),
    ];
    downloadFile(lines.join('\n'), 'kaai-all-medals-winners.csv', 'text/csv;charset=utf-8;');
    onNotify('Exported medals & winners CSV.', 'success');
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-[#27251F] dark:text-[#F3F4F6]">
            All Medals &amp; Winners List
          </h2>
          <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] mt-1">
            Live MySQL Cloud standings across Kata &amp; Kumite, sorted strictly by Gold, Silver, then Bronze.
            {payload?.fetchedAt
              ? ` · Synced ${new Date(payload.fetchedAt).toLocaleTimeString()}`
              : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadWinners()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB] hover:border-[#D4AF37] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleExportWinnersCsv}
            disabled={loading || filteredWinners.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB] hover:bg-[#F1EDE4] dark:hover:bg-[#242933] disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {loading ? (
        <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] py-16 flex flex-col items-center justify-center gap-3">
          <Loader2 className="w-8 h-8 text-[#D4AF37] animate-spin" />
          <div className="text-sm font-semibold text-[#27251F] dark:text-[#F3F4F6]">
            Loading live winners from MySQL Cloud...
          </div>
          <p className="text-xs text-[#716D65] dark:text-[#9CA3AF]">
            Fetching fresh divisions, athletes, and brackets.
          </p>
        </div>
      ) : error ? (
        <div className="rounded-[16px] bg-[#241010] border border-[#C83E35]/40 p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#F88E86] shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-bold text-[#F3F4F6]">
                Could not load winners from MySQL Cloud
              </div>
              <p className="text-xs text-[#F88E86] mt-0.5">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void loadWinners()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-[10px] bg-[#D4AF37] text-[#0C0D10] hover:bg-[#E0BD4D]"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      ) : winners.length === 0 ? (
        <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] py-16 px-6 text-center space-y-2.5">
          <Trophy className="w-10 h-10 text-[#D4AF37]/60 mx-auto" />
          <div className="text-sm font-bold text-[#27251F] dark:text-[#F3F4F6]">
            No completed divisions yet — finish scoring a division to see winners here
          </div>
          <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] max-w-md mx-auto">
            As soon as Kata pools, Kumite finals, or Repechage bronze matches are completed and synced to MySQL Cloud, winners and medal standings will appear here automatically.
          </p>
        </div>
      ) : (
        <>
          {/* Filters */}
          <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="px-3 py-2 text-xs rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6]"
            >
              <option value="all">All Categories ({categoryOptions.length})</option>
              {categoryOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={dojoFilter}
              onChange={(e) => setDojoFilter(e.target.value)}
              className="px-3 py-2 text-xs rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6]"
            >
              <option value="all">All Dojos ({dojoOptions.length})</option>
              {dojoOptions.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

            <select
              value={districtFilter}
              onChange={(e) => setDistrictFilter(e.target.value)}
              className="px-3 py-2 text-xs rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6]"
            >
              <option value="all">All Districts ({districtOptions.length})</option>
              {districtOptions.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>

            <select
              value={stateFilter}
              onChange={(e) => setStateFilter(e.target.value)}
              className="px-3 py-2 text-xs rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6]"
            >
              <option value="all">All States ({stateOptions.length})</option>
              {stateOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          {/* Overall Standings */}
          <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-[#27251F] dark:text-[#F3F4F6]">
                  Overall Medal Standings ({standingGroup.toUpperCase()})
                </h3>
                {championTeam && (
                  <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] mt-0.5 tabular-nums">
                    Overall Champion:{' '}
                    <span className="font-semibold text-[#B9954D] dark:text-[#D4AF37]">
                      {championTeam.key}
                    </span>{' '}
                    ({championTeam.gold}G / {championTeam.silver}S / {championTeam.bronze}B)
                  </p>
                )}
              </div>

              <div className="inline-flex p-0.5 rounded-[10px] bg-[#F1EDE4] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33]">
                {(['dojo', 'district', 'state'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setStandingGroup(g)}
                    className={`px-3 py-1 text-xs font-semibold rounded-[8px] capitalize transition-colors ${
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

            {standings.length === 0 ? (
              <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] py-6 text-center">
                No medal results available for the selected filters.
              </p>
            ) : (
              <div className="overflow-x-auto scrollbar-thin rounded-[12px] border border-[#E8E2D8] dark:border-[#262A33]">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#14161B] border-b border-[#E8E2D8] dark:border-[#262A33]">
                      <th className="py-2.5 px-4 w-16">Rank</th>
                      <th className="py-2.5 px-3 capitalize">{standingGroup}</th>
                      <th className="py-2.5 px-3 text-right">Gold</th>
                      <th className="py-2.5 px-3 text-right">Silver</th>
                      <th className="py-2.5 px-3 text-right">Bronze</th>
                      <th className="py-2.5 px-4 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1D2028]">
                    {standings.map((row, idx) => (
                      <tr
                        key={row.key}
                        className={`h-12 ${
                          idx === 0
                            ? 'bg-[#F5F0E5]/70 dark:bg-[#1B1810]'
                            : 'hover:bg-[#F7F4ED]/60 dark:hover:bg-[#1C1F26]/60'
                        }`}
                      >
                        <td className="py-2 px-4 font-bold tabular-nums text-[#27251F] dark:text-[#F3F4F6]">
                          #{idx + 1}
                        </td>
                        <td className="py-2 px-3 font-semibold text-[#27251F] dark:text-[#F3F4F6]">
                          <div className="flex items-center gap-2">
                            <span>{row.key}</span>
                            {idx === 0 && (
                              <span className="px-2 py-0.5 rounded-[6px] text-[10px] font-semibold bg-[#D4AF37]/20 text-[#9C6C22] dark:text-[#D4AF37] border border-[#D4AF37]/40">
                                Champion
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-right font-bold tabular-nums text-[#B9954D] dark:text-[#D4AF37]">
                          {row.gold}
                        </td>
                        <td className="py-2 px-3 text-right font-semibold tabular-nums text-[#716D65] dark:text-[#D1D5DB]">
                          {row.silver}
                        </td>
                        <td className="py-2 px-3 text-right font-semibold tabular-nums text-[#9C6C22] dark:text-[#E5AC4E]">
                          {row.bronze}
                        </td>
                        <td className="py-2 px-4 text-right font-bold tabular-nums text-[#27251F] dark:text-[#F3F4F6]">
                          {row.total}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Winners Roster */}
          <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#27251F] dark:text-[#F3F4F6]">
              Winners List ({filteredWinners.length})
            </h3>
            {filteredWinners.length === 0 ? (
              <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] py-6 text-center">
                No winners match the selected filters.
              </p>
            ) : (
              <div className="overflow-x-auto scrollbar-thin rounded-[12px] border border-[#E8E2D8] dark:border-[#262A33]">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#14161B] border-b border-[#E8E2D8] dark:border-[#262A33]">
                      <th className="py-2.5 px-4">Medal</th>
                      <th className="py-2.5 px-3">Winner</th>
                      <th className="py-2.5 px-3">Dojo</th>
                      <th className="py-2.5 px-3">District / State</th>
                      <th className="py-2.5 px-4">Category</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1D2028]">
                    {filteredWinners.map((w) => (
                      <tr
                        key={w.id}
                        className="h-12 hover:bg-[#F7F4ED]/60 dark:hover:bg-[#1C1F26]/60"
                      >
                        <td className="py-2 px-4 whitespace-nowrap">
                          <span className="inline-flex items-center px-2 py-0.5 rounded-[6px] text-[11px] font-semibold bg-[#F1EDE4] dark:bg-[#22262E] text-[#27251F] dark:text-[#E5E7EB]">
                            {w.label}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-semibold text-[#27251F] dark:text-[#F3F4F6] whitespace-nowrap">
                          {onOpenAthleteProfile ? (
                            <button
                              type="button"
                              onClick={() => onOpenAthleteProfile(w.athleteId)}
                              className="hover:underline text-left"
                            >
                              {w.name}
                            </button>
                          ) : (
                            w.name
                          )}
                        </td>
                        <td className="py-2 px-3 text-[#716D65] dark:text-[#9CA3AF] whitespace-nowrap">
                          {w.dojo}
                        </td>
                        <td className="py-2 px-3 text-xs text-[#716D65] dark:text-[#9CA3AF] whitespace-nowrap">
                          {w.district} / {w.stateName}
                        </td>
                        <td className="py-2 px-4 text-[#27251F] dark:text-[#E5E7EB]">
                          {w.divisionName}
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
  );
}

/* ==================== 2. CERTIFICATES HUB ==================== */
function CertificatesHubPanel({
  state,
  onNotify,
}: {
  state: TournamentState;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}) {
  const [certSettings, setCertSettings] = useState<CertificateSettings>(() =>
    loadCertificateSettings(),
  );
  const [showStudio, setShowStudio] = useState(false);
  const [tab, setTab] = useState<CertGroupTab>('medalists');
  const [staffInput, setStaffInput] = useState('');

  const medalistRecipients = useMemo<CertificateRecipient[]>(() => {
    const out: CertificateRecipient[] = [];
    for (const br of state.brackets) {
      const podium = computeBracketPodium(br);
      const push = (
        comp: { id: string; name: string; dojo: string; isBye?: boolean } | null | undefined,
        placeKey: 'gold' | 'silver' | 'bronze' | 'fourth',
        placeLabel: string,
      ) => {
        if (!comp || comp.isBye) return;
        out.push({
          athleteName: comp.name,
          dojo: comp.dojo || '',
          divisionName: br.divisionName,
          discipline: br.discipline,
          placeKey,
          placeLabel,
          tatami: br.tatami,
          serialNumber: makeSerialNumber('MED', out.length, `${br.id}-${comp.id}-${placeKey}`),
        });
      };
      push(podium.gold, 'gold', '1st Place (Gold Medal)');
      push(podium.silver, 'silver', '2nd Place (Silver Medal)');
      push(podium.bronze1, 'bronze', '3rd Place (Bronze Medal)');
      push(podium.bronze2, 'bronze', '3rd Place (Bronze Medal)');
      push(podium.fourth, 'fourth', '4th Place (Merit)');
    }
    return out;
  }, [state.brackets]);

  const participantRecipients = useMemo<CertificateRecipient[]>(
    () =>
      state.athletes.map((a, idx) => ({
        athleteName: a.name,
        dojo: a.dojo || '',
        divisionName:
          a.discipline === 'Kumite'
            ? a.kumiteDivision
            : a.kataDivision || a.kumiteDivision || 'Tournament Participant',
        discipline: a.discipline === 'Kumite' ? 'kumite' : 'kata',
        placeKey: 'fourth',
        placeLabel: 'Certificate of Participation',
        serialNumber: makeSerialNumber('PAR', idx, `${a.id}-${a.name}`),
      })),
    [state.athletes],
  );

  const importedReferees = useMemo(
    () => (state.staff ?? []).filter((s) => s.role === 'referee'),
    [state.staff],
  );
  const importedVolunteers = useMemo(
    () => (state.staff ?? []).filter((s) => s.role === 'volunteer'),
    [state.staff],
  );

  const staffRecipients = useMemo<CertificateRecipient[]>(() => {
    const role: 'referee' | 'volunteer' = tab === 'referees' ? 'referee' : 'volunteer';
    const staffProfile = resolveStaffProfile(certSettings, role);
    const roleLabel = role === 'referee' ? 'Official Referee' : 'Tournament Volunteer';
    const prefix = role === 'referee' ? 'REF' : 'VOL';

    const importedList = role === 'referee' ? importedReferees : importedVolunteers;
    const fromRoster: CertificateRecipient[] = importedList.map((member, idx) => ({
      athleteName: member.name,
      dojo: member.dojo || certSettings.organizer || 'KAAI Organizing Committee',
      divisionName: member.designation || staffProfile.serviceHighlight || roleLabel,
      discipline: 'kata',
      placeKey: 'gold',
      placeLabel: staffProfile.ribbonTitle || roleLabel,
      recipientType: role,
      serialNumber: member.licenseId?.trim() || makeSerialNumber(prefix, idx, `${member.id}-${member.name}`),
    }));

    const existingNames = new Set(fromRoster.map((r) => r.athleteName.trim().toLowerCase()));
    const fromManual: CertificateRecipient[] = staffInput
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line, idx) => {
        const [namePart, orgPart] = line.split(',').map((s) => s.trim());
        return {
          athleteName: namePart,
          dojo: orgPart || certSettings.organizer || 'KAAI Organizing Committee',
          divisionName: staffProfile.serviceHighlight || roleLabel,
          discipline: 'kata' as const,
          placeKey: 'gold' as const,
          placeLabel: staffProfile.ribbonTitle || roleLabel,
          recipientType: role,
          serialNumber: makeSerialNumber(prefix, fromRoster.length + idx, `${namePart}-${orgPart ?? ''}`),
        };
      })
      .filter((r) => !existingNames.has(r.athleteName.trim().toLowerCase()));

    return [...fromRoster, ...fromManual];
  }, [staffInput, tab, certSettings, importedReferees, importedVolunteers]);

  const activeList =
    tab === 'medalists'
      ? medalistRecipients
      : tab === 'participants'
        ? participantRecipients
        : staffRecipients;

  function handleSettingsChange(next: CertificateSettings) {
    setCertSettings(next);
    saveCertificateSettings(next);
  }

  function handleDownloadAll() {
    if (activeList.length === 0) {
      onNotify('No recipients available for this certificate category.', 'error');
      return;
    }
    downloadCertificatesPdf(activeList, certSettings, `all-${tab}`);
    onNotify(`Downloaded ${activeList.length} ${tab} certificate(s) PDF.`, 'success');
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-[#27251F] dark:text-[#F3F4F6]">
            Certificates
          </h2>
          <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] mt-1">
            Print-ready PDFs with exact database spellings, categories, and deterministic unique serial numbers.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setShowStudio((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB] hover:bg-[#F1EDE4] dark:hover:bg-[#242933]"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            {showStudio ? 'Hide Studio & Template' : 'Certificate Studio & Template'}
          </button>
          <button
            type="button"
            onClick={handleDownloadAll}
            disabled={activeList.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] hover:bg-[#A7833D] dark:hover:bg-[#E0BD4D] disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Download All Certificates PDF ({activeList.length})
          </button>
        </div>
      </div>

      {showStudio && (
        <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5">
          <CertificateStudioPanel
            settings={certSettings}
            onChange={handleSettingsChange}
            onNotify={onNotify}
            initialCategory={
              tab === 'referees' ? 'referee' : tab === 'volunteers' ? 'volunteer' : 'winner'
            }
          />
        </div>
      )}

      <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 space-y-4">
        <div className="inline-flex flex-wrap p-0.5 rounded-[10px] bg-[#F1EDE4] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33]">
          {(
            [
              { id: 'medalists', label: `Medalists (${medalistRecipients.length})` },
              { id: 'participants', label: `Participants (${participantRecipients.length})` },
              { id: 'referees', label: `Referees (${importedReferees.length})` },
              { id: 'volunteers', label: `Volunteers (${importedVolunteers.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-[8px] transition-colors ${
                tab === item.id
                  ? 'bg-[#FFFFFF] dark:bg-[#1C1F26] text-[#27251F] dark:text-[#D4AF37]'
                  : 'text-[#716D65] dark:text-[#9CA3AF]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {(tab === 'referees' || tab === 'volunteers') && (
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-[#27251F] dark:text-[#F3F4F6]">
              Optional extra {tab === 'referees' ? 'Referee' : 'Volunteer'} names (one per line, optional &quot;, Dojo/Association&quot;)
            </label>
            <p className="text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
              {(tab === 'referees' ? importedReferees.length : importedVolunteers.length) > 0
                ? `${tab === 'referees' ? importedReferees.length : importedVolunteers.length} imported ${tab === 'referees' ? 'referee(s)' : 'volunteer(s)'} from Operations → Referees & Volunteers are already included automatically below.`
                : `Import ${tab} via Operations → Referees & Volunteers to auto-fill this list, or type names manually below.`}
            </p>
            <textarea
              rows={3}
              value={staffInput}
              onChange={(e) => setStaffInput(e.target.value)}
              placeholder="Sensei Rajesh Kumar, National Federation&#10;Anita Verma, State Organizing Committee"
              className="w-full px-3 py-2 text-xs rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6] focus:outline-none focus:border-[#D4AF37]"
            />
          </div>
        )}

        {activeList.length === 0 ? (
          <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] py-6 text-center">
            No recipients ready for this tab yet.
          </p>
        ) : (
          <div className="overflow-x-auto scrollbar-thin rounded-[12px] border border-[#E8E2D8] dark:border-[#262A33]">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#14161B] border-b border-[#E8E2D8] dark:border-[#262A33]">
                  <th className="py-2.5 px-4">Serial #</th>
                  <th className="py-2.5 px-3">Recipient</th>
                  <th className="py-2.5 px-3">Category / Role</th>
                  <th className="py-2.5 px-3">Dojo / Affiliation</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1D2028]">
                {activeList.map((rec) => (
                  <tr
                    key={rec.serialNumber ?? `${rec.athleteName}-${rec.divisionName}`}
                    className="h-12 hover:bg-[#F7F4ED]/60 dark:hover:bg-[#1C1F26]/60"
                  >
                    <td className="py-2 px-4 text-[11px] font-mono-tabular text-[#716D65] dark:text-[#9CA3AF] whitespace-nowrap">
                      {rec.serialNumber}
                    </td>
                    <td className="py-2 px-3 font-semibold text-[#27251F] dark:text-[#F3F4F6] whitespace-nowrap">
                      {rec.athleteName}
                    </td>
                    <td className="py-2 px-3 text-[#27251F] dark:text-[#E5E7EB]">
                      {rec.placeLabel} · {rec.divisionName}
                    </td>
                    <td className="py-2 px-3 text-[#716D65] dark:text-[#9CA3AF] whitespace-nowrap">
                      {rec.dojo || '—'}
                    </td>
                    <td className="py-2 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          downloadCertificatesPdf([rec], certSettings, rec.athleteName);
                          onNotify(`Downloaded certificate for ${rec.athleteName}.`, 'success');
                        }}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded-[8px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB] hover:border-[#D4AF37]"
                      >
                        PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ==================== 3. CHECK-IN ATTENDANCE ==================== */
function AttendanceBreakdownPanel({
  state,
  onNotify,
}: {
  state: TournamentState;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}) {
  const [dojoFilter, setDojoFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'checked' | 'pending'>('all');

  const dojoOptions = useMemo(
    () =>
      Array.from(
        new Set(state.athletes.map((a) => a.dojo?.trim() || 'Independent')),
      ).sort(),
    [state.athletes],
  );

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const a of state.athletes) {
      if (a.kataDivision && a.kataDivision !== '—' && a.kataDivision !== 'No Division') {
        set.add(a.kataDivision);
      }
      if (a.kumiteDivision && a.kumiteDivision !== '—' && a.kumiteDivision !== 'No Division') {
        set.add(a.kumiteDivision);
      }
    }
    return Array.from(set).sort();
  }, [state.athletes]);

  const filtered = useMemo(
    () =>
      state.athletes.filter((a) => {
        const dojo = a.dojo?.trim() || 'Independent';
        if (dojoFilter !== 'all' && dojo !== dojoFilter) return false;
        if (
          categoryFilter !== 'all' &&
          a.kataDivision !== categoryFilter &&
          a.kumiteDivision !== categoryFilter
        ) {
          return false;
        }
        if (statusFilter === 'checked' && !a.checkedIn) return false;
        if (statusFilter === 'pending' && a.checkedIn) return false;
        return true;
      }),
    [state.athletes, dojoFilter, categoryFilter, statusFilter],
  );

  const checkedInCount = filtered.filter((a) => a.checkedIn).length;
  const pendingCount = filtered.length - checkedInCount;

  function handleExportCsv() {
    const headers = ['Name', 'Dojo', 'Discipline', 'Kata Division', 'Kumite Division', 'Status', 'Checked In At'];
    const lines = [
      headers.map(csvEscape).join(','),
      ...filtered.map((a) =>
        [
          a.name,
          a.dojo,
          a.discipline,
          a.kataDivision,
          a.kumiteDivision,
          a.checkedIn ? 'Checked In' : 'Pending / Absent',
          a.checkedInAt || '',
        ]
          .map(csvEscape)
          .join(','),
      ),
    ];
    downloadFile(lines.join('\n'), 'kaai-check-in-attendance.csv', 'text/csv;charset=utf-8;');
    onNotify('Exported check-in attendance CSV.', 'success');
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-[#27251F] dark:text-[#F3F4F6]">
            Check-In Attendance
          </h2>
          <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] mt-1 tabular-nums">
            {checkedInCount} checked in · {pendingCount} absent / pending · {filtered.length} total matching
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportCsv}
          disabled={filtered.length === 0}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB] hover:bg-[#F1EDE4] dark:hover:bg-[#242933] disabled:opacity-50"
        >
          <Download className="w-3.5 h-3.5" />
          Export Attendance CSV
        </button>
      </div>

      <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 grid sm:grid-cols-3 gap-3">
        <select
          value={dojoFilter}
          onChange={(e) => setDojoFilter(e.target.value)}
          className="px-3 py-2 text-xs rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6]"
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
          className="px-3 py-2 text-xs rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6]"
        >
          <option value="all">All Categories ({categoryOptions.length})</option>
          {categoryOptions.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | 'checked' | 'pending')}
          className="px-3 py-2 text-xs rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F3F4F6]"
        >
          <option value="all">All Statuses</option>
          <option value="checked">Checked In Only</option>
          <option value="pending">Absent / Pending Only</option>
        </select>
      </div>

      <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5">
        {filtered.length === 0 ? (
          <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] py-6 text-center">
            No athletes match the current filters.
          </p>
        ) : (
          <div className="overflow-x-auto scrollbar-thin rounded-[12px] border border-[#E8E2D8] dark:border-[#262A33]">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#14161B] border-b border-[#E8E2D8] dark:border-[#262A33]">
                  <th className="py-2.5 px-4">Athlete</th>
                  <th className="py-2.5 px-3">Dojo</th>
                  <th className="py-2.5 px-3">Categories</th>
                  <th className="py-2.5 px-4 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1D2028]">
                {filtered.map((a) => (
                  <tr
                    key={a.id}
                    className="h-12 hover:bg-[#F7F4ED]/60 dark:hover:bg-[#1C1F26]/60"
                  >
                    <td className="py-2 px-4 font-semibold text-[#27251F] dark:text-[#F3F4F6] whitespace-nowrap">
                      {a.name}
                    </td>
                    <td className="py-2 px-3 text-[#716D65] dark:text-[#9CA3AF] whitespace-nowrap">
                      {a.dojo || '—'}
                    </td>
                    <td className="py-2 px-3 text-xs text-[#716D65] dark:text-[#9CA3AF]">
                      {[a.kataDivision, a.kumiteDivision]
                        .filter((d) => d && d !== '—' && d !== 'No Division')
                        .join(' · ') || '—'}
                    </td>
                    <td className="py-2 px-4 text-right whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[6px] text-[11px] font-semibold bg-[#F1EDE4] dark:bg-[#22262E] text-[#27251F] dark:text-[#E5E7EB]">
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            a.checkedIn ? 'bg-[#16A34A]' : 'bg-[#9CA3AF]'
                          }`}
                        />
                        {a.checkedIn ? 'Checked In' : 'Pending'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ==================== 4. DOWNLOAD FREEZE SCORESHEET ==================== */
function FreezeScoresheetPanel({
  state,
  onNotify,
}: {
  state: TournamentState;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}) {
  const [freezeMeta, setFreezeMeta] = useState<FreezeMeta>(() => loadFreezeMeta());
  const [confirmUnfinishedOpen, setConfirmUnfinishedOpen] = useState(false);

  const summary = useMemo(() => {
    const unfinishedDivisions: string[] = [];
    for (const br of state.brackets) {
      const podium = computeBracketPodium(br);
      if (!podium.gold) {
        unfinishedDivisions.push(br.divisionName);
      }
    }
    return {
      totalDivisions: state.brackets.length,
      completedDivisions: state.brackets.length - unfinishedDivisions.length,
      unfinishedDivisions,
    };
  }, [state.brackets]);

  function performFreeze() {
    const frozenAt = new Date().toISOString();
    const next: FreezeMeta = { frozen: true, frozenAt };
    saveFreezeMeta(next);
    setFreezeMeta(next);
    setConfirmUnfinishedOpen(false);
    savePublicResultsSnapshot(state);
    const uid = resolveWorkspaceUid(auth.currentUser?.uid);
    if (uid) {
      void saveFrozenSnapshotToCloud(uid, getActiveCloudTournamentId(), state, frozenAt)
        .then(() => {
          onNotify('Final tournament scoresheet frozen and saved to cloud.', 'success');
        })
        .catch(() => {
          onNotify('Scoresheet frozen locally (cloud sync failed).', 'info');
        });
      return;
    }
    onNotify('Final tournament scoresheet frozen with timestamp.', 'success');
  }

  function handleFreezeClick() {
    if (summary.unfinishedDivisions.length > 0) {
      setConfirmUnfinishedOpen(true);
      return;
    }
    performFreeze();
  }

  function handleUnfreeze() {
    const next: FreezeMeta = { frozen: false, frozenAt: null };
    saveFreezeMeta(next);
    setFreezeMeta(next);
    const uid = resolveWorkspaceUid(auth.currentUser?.uid);
    if (uid) {
      void unfreezeCloudTournament(uid, getActiveCloudTournamentId()).catch(() => {});
    }
    onNotify('Scoresheet lock released.', 'info');
  }

  function buildSnapshotJson(): string {
    return JSON.stringify(
      {
        frozen: freezeMeta.frozen,
        frozenAt: freezeMeta.frozenAt ?? new Date().toISOString(),
        exportedAt: new Date().toISOString(),
        summary: {
          athletes: state.athletes.length,
          divisions: state.brackets.length,
          completedDivisions: summary.completedDivisions,
        },
        results: state.brackets.map((br) => ({
          divisionName: br.divisionName,
          discipline: br.discipline,
          tatami: br.tatami ?? null,
          podium: computeBracketPodium(br),
        })),
      },
      null,
      2,
    );
  }

  function handleExportCsv() {
    const stamp = freezeMeta.frozenAt ?? new Date().toISOString();
    const headers = ['Frozen At', 'Category', 'Discipline', 'Gold', 'Silver', 'Bronze 1', 'Bronze 2', '4th Place'];
    const lines = [
      headers.map(csvEscape).join(','),
      ...state.brackets.map((br) => {
        const p = computeBracketPodium(br);
        return [
          stamp,
          br.divisionName,
          br.discipline,
          p.gold ? `${p.gold.name} (${p.gold.dojo})` : '',
          p.silver ? `${p.silver.name} (${p.silver.dojo})` : '',
          p.bronze1 ? `${p.bronze1.name} (${p.bronze1.dojo})` : '',
          p.bronze2 ? `${p.bronze2.name} (${p.bronze2.dojo})` : '',
          p.fourth ? `${p.fourth.name} (${p.fourth.dojo})` : '',
        ]
          .map(csvEscape)
          .join(',');
      }),
    ];
    downloadFile(lines.join('\n'), 'kaai-frozen-scoresheet.csv', 'text/csv;charset=utf-8;');
    onNotify('Downloaded frozen scoresheet CSV.', 'success');
  }

  function handleExportJson() {
    downloadFile(buildSnapshotJson(), 'kaai-frozen-scoresheet.json', 'application/json;charset=utf-8;');
    onNotify('Downloaded frozen scoresheet JSON snapshot.', 'success');
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-[#27251F] dark:text-[#F3F4F6]">
            Download Freeze Scoresheet
          </h2>
          <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] mt-1 tabular-nums">
            {summary.completedDivisions} / {summary.totalDivisions} divisions finalized
            {freezeMeta.frozenAt
              ? ` · Frozen at ${new Date(freezeMeta.frozenAt).toLocaleString()}`
              : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap no-print">
          {!freezeMeta.frozen ? (
            <button
              type="button"
              onClick={handleFreezeClick}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] hover:bg-[#A7833D] dark:hover:bg-[#E0BD4D]"
            >
              <Lock className="w-3.5 h-3.5" />
              Freeze Final Results
            </button>
          ) : (
            <button
              type="button"
              onClick={handleUnfreeze}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB]"
            >
              <Unlock className="w-3.5 h-3.5" />
              Unfreeze
            </button>
          )}
        </div>
      </div>

      {confirmUnfinishedOpen && (
        <div className="rounded-[16px] bg-[#F5F0E5] dark:bg-[#1B1810] border border-[#C28A35]/50 p-5 space-y-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-5 h-5 text-[#C28A35] dark:text-[#E5AC4E] shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-bold text-[#27251F] dark:text-[#F3F4F6]">
                {summary.unfinishedDivisions.length} division(s) are still unfinished
              </div>
              <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] mt-1">
                Incomplete divisions: {summary.unfinishedDivisions.join(', ')}. Do you still want to freeze this snapshot as-is?
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 justify-end">
            <button
              type="button"
              onClick={() => setConfirmUnfinishedOpen(false)}
              className="px-3 py-1.5 text-xs font-semibold rounded-[8px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={performFreeze}
              className="px-3.5 py-1.5 text-xs font-semibold rounded-[8px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10]"
            >
              Freeze Anyway
            </button>
          </div>
        </div>
      )}

      <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#27251F] dark:text-[#F3F4F6]">
            {freezeMeta.frozen ? (
              <CheckCircle2 className="w-4 h-4 text-[#16A34A]" />
            ) : (
              <Lock className="w-4 h-4 text-[#9CA3AF]" />
            )}
            {freezeMeta.frozen ? 'Scoresheet Frozen (Read-Only Snapshot)' : 'Draft Preview (Not Yet Frozen)'}
          </div>

          <div className="flex items-center gap-2 flex-wrap no-print">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-[8px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB]"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-[8px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB]"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-[8px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB]"
            >
              <FileJson className="w-3.5 h-3.5" />
              Export JSON
            </button>
          </div>
        </div>

        <div className="overflow-x-auto scrollbar-thin rounded-[12px] border border-[#E8E2D8] dark:border-[#262A33]">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#14161B] border-b border-[#E8E2D8] dark:border-[#262A33]">
                <th className="py-2.5 px-4">Category</th>
                <th className="py-2.5 px-3">Gold</th>
                <th className="py-2.5 px-3">Silver</th>
                <th className="py-2.5 px-3">Bronze</th>
                <th className="py-2.5 px-4">Bronze / 4th</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1D2028]">
              {state.brackets.map((br) => {
                const p = computeBracketPodium(br);
                return (
                  <tr key={br.id} className="h-12">
                    <td className="py-2 px-4 font-semibold text-[#27251F] dark:text-[#F3F4F6]">
                      {br.divisionName}
                    </td>
                    <td className="py-2 px-3 text-[#27251F] dark:text-[#E5E7EB]">
                      {p.gold ? p.gold.name : '—'}
                    </td>
                    <td className="py-2 px-3 text-[#716D65] dark:text-[#9CA3AF]">
                      {p.silver ? p.silver.name : '—'}
                    </td>
                    <td className="py-2 px-3 text-[#716D65] dark:text-[#9CA3AF]">
                      {p.bronze1 ? p.bronze1.name : '—'}
                    </td>
                    <td className="py-2 px-4 text-[#716D65] dark:text-[#9CA3AF]">
                      {p.bronze2 ? p.bronze2.name : p.fourth ? p.fourth.name : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ==================== 5. SHARE PUBLIC RESULTS PAGE ==================== */
function SharePublicResultsPanel({
  state,
  onNotify,
}: {
  state: TournamentState;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}) {
  const [copied, setCopied] = useState(false);
  const shareUrl = getPublicResultsShareUrl(
    resolveWorkspaceUid(auth.currentUser?.uid) || null,
    getActiveCloudTournamentId(),
  );

  function handleCopy() {
    savePublicResultsSnapshot(state);
    if (navigator.clipboard) {
      void navigator.clipboard.writeText(shareUrl);
    }
    setCopied(true);
    onNotify('Public results share link copied.', 'success');
    window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="space-y-5">
      <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="text-sm font-bold text-[#27251F] dark:text-[#F3F4F6]">
            Public Results Share Link
          </div>
          <div className="text-xs font-mono-tabular text-[#716D65] dark:text-[#9CA3AF] truncate">
            {shareUrl}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB] hover:border-[#D4AF37]"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy Link'}
          </button>
          <a
            href={shareUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => savePublicResultsSnapshot(state)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10]"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Open Standalone View
          </a>
        </div>
      </div>

      <PublicResultsPage state={state} embedded />
    </div>
  );
}
