import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Clock,
  Download,
  Gauge,
  RefreshCw,
  Scale,
  Trash2,
  Tv,
  Users,
  Wifi,
} from 'lucide-react';
import { auth, getActiveCloudTournamentId } from '../lib/firebase';
import { mysqlApiGet } from '../lib/mysqlApi';
import { resolveWorkspaceUid } from '../utils/workspaceRoles';
import {
  clearJudgeAnalytics,
  computeJudgeCalibrationSummary,
  exportJudgeReportCsv,
  subscribeJudgeAnalytics,
  type JudgeAnalyticsEvent,
} from '../utils/judgeAnalytics';
import { formatMatLabel, normalizeMatNumber } from '../utils/judgeSync';
import { getActiveMatNames } from '../utils/tatamiConfig';
import {
  loadAppSettings,
  saveAppSettings,
  subscribeAppSettings,
} from '../utils/appSettings';

export type MetricsTabId = 'overview' | 'latency' | 'bias' | 'log';

interface ApiTimingSample {
  id: string;
  action: string;
  durationMs: number;
  transferBytes: number;
  recordedAt: string;
  source: 'browser-perf' | 'live-ping';
}

interface JudgeAnalyticsViewProps {
  initialTab?: MetricsTabId;
  onOpenScoreboard: () => void;
  onOpenBroadcastOverlay: (defaultTatami?: string | null) => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

function readMysqlPerformanceTimings(): ApiTimingSample[] {
  if (typeof performance === 'undefined' || typeof performance.getEntriesByType !== 'function') {
    return [];
  }
  try {
    const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
    return entries
      .filter((entry) => entry.name.includes('kaai-api/api.php'))
      .slice(-20)
      .reverse()
      .map((entry, idx) => {
        let action = 'api.php';
        try {
          const parsed = new URL(entry.name);
          action = parsed.searchParams.get('action') || 'api.php';
        } catch {
          // ignore
        }
        return {
          id: `perf-${idx}-${Math.round(entry.startTime)}`,
          action,
          durationMs: Math.max(0, Math.round(entry.duration)),
          transferBytes: Math.max(0, Math.round(entry.transferSize || entry.encodedBodySize || 0)),
          recordedAt: new Date(performance.timeOrigin + entry.startTime).toLocaleTimeString(),
          source: 'browser-perf',
        };
      });
  } catch {
    return [];
  }
}

export function JudgeAnalyticsView({
  initialTab = 'overview',
  onOpenScoreboard,
  onOpenBroadcastOverlay,
  onNotify,
}: JudgeAnalyticsViewProps) {
  const [events, setEvents] = useState<JudgeAnalyticsEvent[]>([]);
  const [matFilter, setMatFilter] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<MetricsTabId>(initialTab);
  const [confirmClear, setConfirmClear] = useState(false);
  const [enabled, setEnabled] = useState<boolean>(() => loadAppSettings().judgeAnalyticsEnabled);
  const [apiTimings, setApiTimings] = useState<ApiTimingSample[]>(() =>
    readMysqlPerformanceTimings(),
  );
  const [pingingApi, setPingingApi] = useState(false);
  const [lastPingMs, setLastPingMs] = useState<number | null>(null);
  const [pingError, setPingError] = useState<string | null>(null);

  const ownerUid = resolveWorkspaceUid(auth.currentUser?.uid) || null;
  const tournamentId = getActiveCloudTournamentId();

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    return subscribeAppSettings((next) => setEnabled(next.judgeAnalyticsEnabled));
  }, []);

  useEffect(() => {
    if (!enabled) {
      setEvents([]);
      return;
    }
    return subscribeJudgeAnalytics(ownerUid, tournamentId, setEvents);
  }, [enabled, ownerUid, tournamentId]);

  const refreshBrowserTimings = useCallback(() => {
    setApiTimings((prev) => {
      const manualPings = prev.filter((item) => item.source === 'live-ping');
      const perfSamples = readMysqlPerformanceTimings();
      return [...manualPings, ...perfSamples].slice(0, 24);
    });
  }, []);

  useEffect(() => {
    if (activeTab === 'latency') {
      refreshBrowserTimings();
    }
  }, [activeTab, refreshBrowserTimings]);

  async function handleRunLivePing() {
    setPingingApi(true);
    setPingError(null);
    const start = performance.now();
    try {
      await mysqlApiGet('get_mat_session', {
        uid: ownerUid || 'anonymous',
        tournament_id: tournamentId || 'default',
        mat_number: matFilter === 'all' ? '1' : normalizeMatNumber(matFilter),
      });
      const rtt = Math.max(1, Math.round(performance.now() - start));
      setLastPingMs(rtt);
      setApiTimings((prev) => [
        {
          id: `ping-${Date.now()}`,
          action: 'get_mat_session (live test)',
          durationMs: rtt,
          transferBytes: 0,
          recordedAt: new Date().toLocaleTimeString(),
          source: 'live-ping',
        },
        ...prev.filter((item) => item.source === 'browser-perf').slice(0, 20),
      ]);
      onNotify(`Cloud API round-trip measured at ${rtt} ms.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach Cloud API.';
      setPingError(msg);
      onNotify(msg, 'error');
    } finally {
      setPingingApi(false);
    }
  }

  function handleEnableAnalytics() {
    const current = loadAppSettings();
    saveAppSettings({ ...current, judgeAnalyticsEnabled: true });
    setEnabled(true);
    onNotify('Metrics & Judge Analytics enabled. Live calls will now be tracked.', 'success');
  }

  const matOptions = useMemo(() => {
    const set = new Set<string>();
    getActiveMatNames().forEach((n) => set.add(normalizeMatNumber(n)));
    events.forEach((e) => set.add(normalizeMatNumber(e.matNumber)));
    return Array.from(set).sort((a, b) => Number(a) - Number(b));
  }, [events]);

  const summary = useMemo(
    () => computeJudgeCalibrationSummary(events, matFilter),
    [events, matFilter],
  );

  const recentEvents = useMemo(() => {
    const scoped =
      matFilter === 'all'
        ? events
        : events.filter((e) => normalizeMatNumber(e.matNumber) === normalizeMatNumber(matFilter));
    return scoped.slice(0, 40);
  }, [events, matFilter]);

  const latencyStats = useMemo(() => {
    const consensusSpreads = events
      .filter((e) => {
        if (e.kind !== 'kumite_consensus' || typeof e.consensusSpreadMs !== 'number') return false;
        if (matFilter === 'all') return true;
        return normalizeMatNumber(e.matNumber) === normalizeMatNumber(matFilter);
      })
      .map((e) => e.consensusSpreadMs as number);

    const apiDurations = apiTimings.map((t) => t.durationMs).filter((d) => d > 0);
    const avgApiMs =
      apiDurations.length > 0
        ? Math.round(apiDurations.reduce((a, b) => a + b, 0) / apiDurations.length)
        : null;
    const sortedSpread = [...consensusSpreads].sort((a, b) => a - b);
    const p95SpreadMs =
      sortedSpread.length > 0
        ? sortedSpread[Math.min(sortedSpread.length - 1, Math.floor(sortedSpread.length * 0.95))]
        : null;

    return {
      avgApiMs,
      apiSampleCount: apiDurations.length,
      p95SpreadMs,
      fastestSpreadMs: sortedSpread[0] ?? null,
    };
  }, [events, matFilter, apiTimings]);

  function handleExportCsv() {
    if (summary.totalEvents === 0) {
      onNotify('No judge calibration events to export yet.', 'info');
      return;
    }
    const csv = exportJudgeReportCsv(summary);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kaai-judge-calibration-${matFilter === 'all' ? 'all-mats' : `tatami-${matFilter}`}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    onNotify('Exported Judge Calibration Report CSV.', 'success');
  }

  async function handleClearAll() {
    await clearJudgeAnalytics(ownerUid, tournamentId, events);
    setConfirmClear(false);
    onNotify('Judge calibration history cleared.', 'info');
  }

  const tabs: Array<{ id: MetricsTabId; label: string; icon: typeof Gauge }> = [
    { id: 'overview', label: 'Judge Calibration', icon: Gauge },
    { id: 'latency', label: 'Latency & Sync', icon: Activity },
    { id: 'bias', label: 'Bias & Kata Spread', icon: Scale },
    { id: 'log', label: `Event Log (${recentEvents.length})`, icon: Clock },
  ];

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black tracking-tight text-[#27251F] dark:text-[#F5F2EB] font-display">
            Metrics &amp; Judge Telemetry
          </h1>
          <p className="text-xs sm:text-sm text-[#716D65] dark:text-[#A8A298] mt-1">
            Live referee consistency, Kumite consensus latency, Cloud API round-trip speed, and Kata scoring spreads.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={matFilter}
            onChange={(e) => setMatFilter(e.target.value)}
            aria-label="Filter analytics by mat"
            className="px-3 py-2 text-xs font-semibold rounded-[10px] bg-[#FFFFFF] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB]"
          >
            <option value="all">All Tatami Mats</option>
            {matOptions.map((m) => (
              <option key={m} value={m}>
                {formatMatLabel(m)}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => onOpenBroadcastOverlay(matFilter === 'all' ? null : matFilter)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-[10px] bg-[#FFFFFF] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] hover:border-[#D4AF37]"
          >
            <Tv className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D4AF37]" />
            OBS Overlay URL
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={summary.totalEvents === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold rounded-[10px] bg-[#D4AF37] hover:bg-[#E0BD4D] disabled:opacity-45 text-[#0C0D10]"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>

          {events.length > 0 &&
            (confirmClear ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleClearAll()}
                  className="px-3 py-2 text-xs font-bold rounded-[10px] bg-[#C83E35] text-white"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-3 py-2 text-xs font-semibold rounded-[10px] border border-[#D8D0C2] dark:border-[#262A33] text-[#716D65] dark:text-[#9CA3AF]"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                aria-label="Clear judge analytics history"
                className="p-2 rounded-[10px] border border-[#D8D0C2] dark:border-[#262A33] text-[#716D65] dark:text-[#9CA3AF] hover:text-[#C83E35] hover:border-[#C83E35]/50"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            ))}
        </div>
      </div>

      {/* Metrics Tabs */}
      <div
        role="tablist"
        aria-label="Metrics views"
        className="inline-flex flex-wrap gap-1 p-1 rounded-[12px] bg-[#F1EDE4] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33]"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-[9px] transition-colors ${
                active
                  ? 'bg-[#FFFFFF] dark:bg-[#1C1F26] text-[#27251F] dark:text-[#D4AF37] border border-[#D8D0C2] dark:border-[#D4AF37]/40'
                  : 'text-[#716D65] dark:text-[#9CA3AF] hover:text-[#27251F] dark:hover:text-[#F5F2EB] border border-transparent'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF]">
            <span>Consistency Score</span>
            <Gauge className="w-4 h-4 text-[#D4AF37]" />
          </div>
          <div className="mt-2 font-mono-tabular text-3xl font-black text-[#27251F] dark:text-[#F5F2EB]">
            {summary.overallConsistencyScore !== null ? `${summary.overallConsistencyScore}` : '—'}
            {summary.overallConsistencyScore !== null && (
              <span className="text-sm font-semibold text-[#716D65] dark:text-[#9CA3AF]"> /100</span>
            )}
          </div>
          <p className="text-[11px] text-[#716D65] dark:text-[#9CA3AF] mt-1">
            Composite sync &amp; spread index
          </p>
        </div>

        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF]">
            <span>Consensus Events</span>
            <Users className="w-4 h-4 text-[#4776AD] dark:text-[#75ACE8]" />
          </div>
          <div className="mt-2 font-mono-tabular text-3xl font-black text-[#27251F] dark:text-[#F5F2EB]">
            {summary.totalConsensusEvents}
          </div>
          <p className="text-[11px] text-[#716D65] dark:text-[#9CA3AF] mt-1">
            {summary.totalEvents} total logged observations
          </p>
        </div>

        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF]">
            <span>Avg Sync Spread</span>
            <Activity className="w-4 h-4 text-[#2F855A] dark:text-[#68D391]" />
          </div>
          <div className="mt-2 font-mono-tabular text-3xl font-black text-[#27251F] dark:text-[#F5F2EB]">
            {summary.avgConsensusSpreadMs !== null ? `${summary.avgConsensusSpreadMs}` : '—'}
            {summary.avgConsensusSpreadMs !== null && (
              <span className="text-sm font-semibold text-[#716D65] dark:text-[#9CA3AF]"> ms</span>
            )}
          </div>
          <p className="text-[11px] text-[#716D65] dark:text-[#9CA3AF] mt-1">
            2,000 ms maximum sync window
          </p>
        </div>

        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4">
          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF]">
            <span>Cloud API Latency</span>
            <Wifi className="w-4 h-4 text-[#D4AF37]" />
          </div>
          <div className="mt-2 font-mono-tabular text-3xl font-black text-[#27251F] dark:text-[#F5F2EB]">
            {lastPingMs !== null
              ? `${lastPingMs}`
              : latencyStats.avgApiMs !== null
                ? `${latencyStats.avgApiMs}`
                : '—'}
            {(lastPingMs !== null || latencyStats.avgApiMs !== null) && (
              <span className="text-sm font-semibold text-[#716D65] dark:text-[#9CA3AF]"> ms</span>
            )}
          </div>
          <p className="text-[11px] text-[#716D65] dark:text-[#9CA3AF] mt-1">
            {summary.alertCount > 0
              ? `${summary.alertCount} judge drift alert(s)`
              : `${latencyStats.apiSampleCount} API request sample(s)`}
          </p>
        </div>
      </div>

      {/* Latency & Sync Tab works even before judge calls are recorded */}
      {activeTab === 'latency' ? (
        <div className="space-y-5">
          <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
                  Cloud Sync &amp; Consensus Timing
                </h2>
                <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] mt-0.5">
                  Real browser timings for requests to your MySQL PHP bridge plus corner-judge reaction lag.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={refreshBrowserTimings}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#E5E7EB]"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh Timings
                </button>
                <button
                  type="button"
                  onClick={() => void handleRunLivePing()}
                  disabled={pingingApi}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold rounded-[10px] bg-[#D4AF37] hover:bg-[#E0BD4D] disabled:opacity-50 text-[#0C0D10]"
                >
                  <Wifi className={`w-3.5 h-3.5 ${pingingApi ? 'animate-pulse' : ''}`} />
                  {pingingApi ? 'Testing Ping...' : 'Test Cloud API Ping'}
                </button>
              </div>
            </div>

            {pingError && (
              <div className="rounded-xl bg-[#C83E35]/10 border border-[#C83E35]/30 px-3.5 py-2 text-xs text-[#C83E35] dark:text-[#F26B61]">
                {pingError}
              </div>
            )}

            <div className="grid sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3">
                <div className="text-[10px] uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF] font-semibold">
                  Avg API RTT
                </div>
                <div className="mt-1 font-mono-tabular text-lg font-black text-[#27251F] dark:text-[#F5F2EB]">
                  {latencyStats.avgApiMs !== null ? `${latencyStats.avgApiMs} ms` : 'No requests yet'}
                </div>
              </div>
              <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3">
                <div className="text-[10px] uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF] font-semibold">
                  Fastest Consensus
                </div>
                <div className="mt-1 font-mono-tabular text-lg font-black text-[#27251F] dark:text-[#F5F2EB]">
                  {latencyStats.fastestSpreadMs !== null ? `${latencyStats.fastestSpreadMs} ms` : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3">
                <div className="text-[10px] uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF] font-semibold">
                  P95 Consensus Spread
                </div>
                <div className="mt-1 font-mono-tabular text-lg font-black text-[#27251F] dark:text-[#F5F2EB]">
                  {latencyStats.p95SpreadMs !== null ? `${latencyStats.p95SpreadMs} ms` : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3">
                <div className="text-[10px] uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF] font-semibold">
                  Sync Window Limit
                </div>
                <div className="mt-1 font-mono-tabular text-lg font-black text-[#D4AF37]">
                  2,000 ms
                </div>
              </div>
            </div>

            {/* Per-judge reaction lag bars */}
            <div className="space-y-2.5 pt-2 border-t border-[#EEE9E0] dark:border-[#262A33]">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF]">
                Judge Reaction Lag vs Fastest Matching Judge
              </h3>
              <div className="space-y-2">
                {summary.byJudge.map((j) => {
                  const pct =
                    j.avgReactionLagMs !== null
                      ? Math.min(100, Math.round((j.avgReactionLagMs / 2000) * 100))
                      : 0;
                  return (
                    <div key={j.judgeSlot} className="grid grid-cols-[72px_1fr_72px] items-center gap-3 text-xs">
                      <span className="font-bold text-[#27251F] dark:text-[#F5F2EB]">
                        Judge {j.judgeSlot}
                      </span>
                      <div className="h-2 rounded-full bg-[#EEE9E0] dark:bg-[#232730] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[#D4AF37] transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="text-right font-mono-tabular text-[#716D65] dark:text-[#9CA3AF]">
                        {j.avgReactionLagMs !== null ? `${j.avgReactionLagMs} ms` : '—'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Recorded API requests */}
            <div className="overflow-x-auto rounded-xl border border-[#E8E2D8] dark:border-[#262A33]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F7F4ED] dark:bg-[#0C0D10] border-b border-[#E8E2D8] dark:border-[#262A33] text-[10px] font-bold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB]">
                  <tr>
                    <th className="px-4 py-2.5">Recorded</th>
                    <th className="px-4 py-2.5">Endpoint Action</th>
                    <th className="px-4 py-2.5 text-right">Round-Trip</th>
                    <th className="px-4 py-2.5 text-right">Transfer Size</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1F232B]">
                  {apiTimings.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-5 text-center text-[#716D65] dark:text-[#9CA3AF]">
                        No MySQL API resource timings captured in this browser session yet. Click &quot;Test Cloud API Ping&quot; to run a live check.
                      </td>
                    </tr>
                  ) : (
                    apiTimings.map((sample) => (
                      <tr key={sample.id} className="hover:bg-[#F7F4ED]/60 dark:hover:bg-[#1A1D24]">
                        <td className="px-4 py-2 font-mono-tabular text-[#716D65] dark:text-[#9CA3AF]">
                          {sample.recordedAt}
                        </td>
                        <td className="px-4 py-2 font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                          {sample.action}
                        </td>
                        <td className="px-4 py-2 text-right font-mono-tabular font-bold text-[#D4AF37]">
                          {sample.durationMs} ms
                        </td>
                        <td className="px-4 py-2 text-right font-mono-tabular text-[#716D65] dark:text-[#9CA3AF]">
                          {sample.transferBytes > 0 ? `${sample.transferBytes} B` : 'Live Ping'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : !enabled ? (
        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-dashed border-[#D8D0C2] dark:border-[#262A33] p-10 text-center space-y-3">
          <Gauge className="w-8 h-8 text-[#D4AF37] mx-auto" />
          <h2 className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB]">
            Metrics &amp; Judge Analytics is currently Off
          </h2>
          <p className="text-xs text-[#716D65] dark:text-[#A8A298] max-w-md mx-auto leading-relaxed">
            Disabled by default to keep live tournament bandwidth minimal. Enable it whenever you want to track referee consensus rates, reaction latency, side bias, and Kata spread.
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={handleEnableAnalytics}
              className="px-4 py-2 rounded-[10px] text-xs font-bold bg-[#D4AF37] hover:bg-[#E0BD4D] text-[#0C0D10]"
            >
              Enable Metrics &amp; Analytics
            </button>
          </div>
        </div>
      ) : summary.totalEvents === 0 ? (
        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-dashed border-[#D8D0C2] dark:border-[#262A33] p-10 text-center space-y-3">
          <Scale className="w-8 h-8 text-[#D4AF37] mx-auto" />
          <h2 className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB]">
            Waiting for live judge calls
          </h2>
          <p className="text-xs text-[#716D65] dark:text-[#A8A298] max-w-md mx-auto leading-relaxed">
            Every Kumite 2-second consensus match, manual judge confirmation/rejection, Kata panel score, and flag vote automatically updates this telemetry report in real time.
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onOpenScoreboard}
              className="px-4 py-2 rounded-[10px] text-xs font-bold bg-[#D4AF37] hover:bg-[#E0BD4D] text-[#0C0D10]"
            >
              Open Live Scoreboard
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('latency')}
              className="px-4 py-2 rounded-[10px] text-xs font-semibold border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] hover:border-[#D4AF37]"
            >
              View Latency &amp; Sync
            </button>
          </div>
        </div>
      ) : activeTab === 'bias' ? (
        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#EEE9E0] dark:border-[#1F232B] flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Side Lean &amp; Kata Deviation Matrix
              </h2>
              <p className="text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
                Compares AKA vs AO call share, Kata panel median deviation, and high/low score drop frequency.
              </p>
            </div>
            <span className="text-[11px] font-mono-tabular text-[#716D65] dark:text-[#9CA3AF]">
              Avg Kata spread: {summary.avgKataSpread !== null ? `${summary.avgKataSpread.toFixed(2)} pts` : '—'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F4ED] dark:bg-[#14161B] border-b border-[#E8E2D8] dark:border-[#262A33] text-[10px] font-bold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB]">
                <tr>
                  <th className="px-4 py-2.5">Judge</th>
                  <th className="px-4 py-2.5">AKA Calls</th>
                  <th className="px-4 py-2.5">AO Calls</th>
                  <th className="px-4 py-2.5">Side Balance</th>
                  <th className="px-4 py-2.5">Kata Deviation</th>
                  <th className="px-4 py-2.5">Drop Rate</th>
                  <th className="px-4 py-2.5">Flags Majority</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1F232B]">
                {summary.byJudge.map((j) => (
                  <tr key={j.judgeSlot} className="hover:bg-[#F7F4ED]/60 dark:hover:bg-[#1A1D24]">
                    <td className="px-4 py-2.5 font-bold text-[#27251F] dark:text-[#F5F2EB]">
                      Judge {j.judgeSlot}
                    </td>
                    <td className="px-4 py-2.5 font-mono-tabular text-[#C83E35] dark:text-[#F26B61]">
                      {j.akaCalls}
                    </td>
                    <td className="px-4 py-2.5 font-mono-tabular text-[#4776AD] dark:text-[#75ACE8]">
                      {j.aoCalls}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`text-[11px] font-semibold ${
                          j.sideBiasLabel.includes('Alert')
                            ? 'text-[#C83E35] dark:text-[#F26B61]'
                            : 'text-[#27251F] dark:text-[#E5E7EB]'
                        }`}
                      >
                        {j.sideBiasLabel} ({j.sideBiasPct >= 0 ? `+${j.sideBiasPct}%` : `${j.sideBiasPct}%`})
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono-tabular text-[#27251F] dark:text-[#F5F2EB]">
                      {j.avgKataDeviation !== null
                        ? `${j.avgKataDeviation >= 0 ? '+' : ''}${j.avgKataDeviation.toFixed(2)}`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono-tabular text-[#716D65] dark:text-[#9CA3AF]">
                      {j.kataDropRatePct !== null ? `${j.kataDropRatePct}%` : '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono-tabular text-[#716D65] dark:text-[#9CA3AF]">
                      {j.flagVotes > 0 ? `${j.flagMajorityMatches}/${j.flagVotes}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeTab === 'log' ? (
        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#EEE9E0] dark:border-[#1F232B] flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
              Recent Calibration Log
            </h2>
            <span className="text-[11px] font-mono-tabular text-[#716D65] dark:text-[#9CA3AF]">
              Showing latest {recentEvents.length}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F7F4ED] dark:bg-[#14161B] border-b border-[#E8E2D8] dark:border-[#262A33] text-[10px] font-bold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB]">
                <tr>
                  <th className="px-4 py-2.5">Time</th>
                  <th className="px-4 py-2.5">Mat</th>
                  <th className="px-4 py-2.5">Event</th>
                  <th className="px-4 py-2.5">Division / Bout</th>
                  <th className="px-4 py-2.5">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1F232B]">
                {recentEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-[#F7F4ED]/60 dark:hover:bg-[#1A1D24]">
                    <td className="px-4 py-2.5 font-mono-tabular text-[#716D65] dark:text-[#9CA3AF] whitespace-nowrap">
                      {new Date(ev.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="px-4 py-2.5 font-semibold whitespace-nowrap text-[#27251F] dark:text-[#F5F2EB]">
                      {formatMatLabel(ev.matNumber)}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      <span className="font-semibold text-[#D4AF37]">
                        {ev.kind === 'kumite_consensus'
                          ? 'Consensus'
                          : ev.kind === 'kumite_call'
                            ? `Call (${ev.outcome ?? 'logged'})`
                            : ev.kind === 'kata_flags'
                              ? 'Kata Flags'
                              : 'Kata Scores'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 max-w-[260px] truncate text-[#27251F] dark:text-[#E5E7EB]">
                      {ev.competitorLabel || ev.divisionName}
                    </td>
                    <td className="px-4 py-2.5 font-mono-tabular text-[#716D65] dark:text-[#9CA3AF] whitespace-nowrap">
                      {ev.kind === 'kumite_consensus' &&
                        `${(ev.side ?? '').toUpperCase()} +${ev.points ?? 0} · J${(ev.judgeSlots ?? []).join('+J')} · ${ev.consensusSpreadMs ?? 0}ms`}
                      {ev.kind === 'kumite_call' &&
                        `${(ev.side ?? '').toUpperCase()} ${ev.isPenalty ? 'Chui' : `+${ev.points ?? 0}`} · J${(ev.judgeSlots ?? []).join(',J')}`}
                      {ev.kind === 'kata_scores' &&
                        `[${(ev.kataScores ?? []).map((v) => (typeof v === 'number' ? v.toFixed(1) : '–')).join(', ')}] → ${(ev.kataTotal ?? 0).toFixed(1)}`}
                      {ev.kind === 'kata_flags' &&
                        `Winner: ${(ev.kataWinner ?? '—').toUpperCase()} (${(ev.kataFlags ?? []).filter((f) => f === 'aka').length}-${(ev.kataFlags ?? []).filter((f) => f === 'ao').length})`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Judge Calibration Overview */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3.5">
          {summary.byJudge.map((j) => {
            const totalSides = j.akaCalls + j.aoCalls;
            const akaShare = totalSides > 0 ? Math.round((j.akaCalls / totalSides) * 100) : 50;
            const isSideAlert = j.sideBiasLabel.includes('Alert');
            const isKataAlert = j.kataBiasLabel === 'Runs High' || j.kataBiasLabel === 'Runs Low';

            return (
              <div
                key={j.judgeSlot}
                className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="font-display text-base font-black text-[#27251F] dark:text-[#F5F2EB]">
                    Judge {j.judgeSlot}
                  </span>
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                      isSideAlert || isKataAlert
                        ? 'bg-[#C83E35]/15 text-[#C83E35] dark:text-[#F26B61]'
                        : 'bg-[#2F855A]/15 text-[#2F855A] dark:text-[#68D391]'
                    }`}
                  >
                    {isSideAlert ? j.sideBiasLabel : isKataAlert ? j.kataBiasLabel : 'Calibrated'}
                  </span>
                </div>

                {/* Consensus rate */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#716D65] dark:text-[#9CA3AF]">Consensus match</span>
                    <span className="font-mono-tabular font-bold text-[#27251F] dark:text-[#F5F2EB]">
                      {j.consensusRatePct !== null ? `${j.consensusRatePct}%` : '—'}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#EEE9E0] dark:bg-[#232730] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#D4AF37]"
                      style={{ width: `${j.consensusRatePct ?? 0}%` }}
                    />
                  </div>
                  <div className="text-[10px] font-mono-tabular text-[#716D65] dark:text-[#9CA3AF]">
                    {j.consensusMatches}/{j.kumiteCalls} calls · Lag:{' '}
                    {j.avgReactionLagMs !== null ? `${j.avgReactionLagMs}ms` : '—'}
                  </div>
                </div>

                {/* Aka vs Ao balance bar */}
                <div className="space-y-1 pt-2 border-t border-[#EEE9E0] dark:border-[#1F232B]">
                  <div className="flex items-center justify-between text-[10px] font-bold">
                    <span className="text-[#C83E35] dark:text-[#F26B61]">AKA {j.akaCalls}</span>
                    <span className="text-[#716D65] dark:text-[#9CA3AF] font-medium">
                      {totalSides >= 3 ? j.sideBiasLabel : 'Low sample'}
                    </span>
                    <span className="text-[#4776AD] dark:text-[#75ACE8]">{j.aoCalls} AO</span>
                  </div>
                  <div className="h-2 rounded-full bg-[#1D4ED8]/70 overflow-hidden flex">
                    <div
                      className="h-full bg-[#C83E35]/85 transition-all"
                      style={{ width: `${akaShare}%` }}
                    />
                  </div>
                </div>

                {/* Kata deviation */}
                <div className="pt-2 border-t border-[#EEE9E0] dark:border-[#1F232B] flex items-center justify-between text-[11px]">
                  <span className="text-[#716D65] dark:text-[#9CA3AF]">Kata deviation</span>
                  <span
                    className={`font-mono-tabular font-bold ${
                      isKataAlert
                        ? 'text-[#C83E35] dark:text-[#F26B61]'
                        : 'text-[#27251F] dark:text-[#F5F2EB]'
                    }`}
                  >
                    {j.avgKataDeviation !== null
                      ? `${j.avgKataDeviation >= 0 ? '+' : ''}${j.avgKataDeviation.toFixed(2)}`
                      : '—'}
                  </span>
                </div>
                <div className="text-[10px] font-mono-tabular text-[#716D65] dark:text-[#9CA3AF]">
                  {j.kataCount} scores · High/low drop:{' '}
                  {j.kataDropRatePct !== null ? `${j.kataDropRatePct}%` : '—'}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
