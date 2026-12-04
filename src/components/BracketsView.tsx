import { useEffect, useState } from 'react';
import {
  Award,
  Download,
  ExternalLink,
  FileText,
  Flag,
  GitBranch,
  Link2,
  ListOrdered,
  Lock,
  MapPin,
  Medal,
  Monitor,
  Pencil,
  Play,
  Printer,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Trophy,
  Unlock,
  Volume2,
  Zap,
} from 'lucide-react';
import type {
  Athlete,
  Bout,
  BoutCompetitor,
  BoutSide,
  Bracket,
  KataJudgingMode,
  KataPoolScoreEntry,
  ManualBoutEditPayload,
  PodiumSlots,
  SecurityStatus,
} from '../types';
import { getArenaSpectatorHref, openArenaSpectatorWindow } from '../utils/arenaSync';
import { type MedalPlaceKey } from '../utils/athleteStats';
import { announceBoutMatchup, announcePlayerName } from '../utils/audio';
import {
  downloadCertificatesPdf,
  loadCertificateSettings,
} from '../utils/pdfPassesAndCerts';
import { getActiveMatNames } from '../utils/tatamiConfig';
import {
  analyzeKataPoolStandings,
  computeBracketPodium,
  computeDojoMedalTally,
} from '../utils/tournament';
import {
  BoutSheetCard,
  BoutSheetsModal,
  CategoryFlowchartCard,
  type BoutPrintOptions,
  type PrintableBoutItem,
} from './BoutSheetsModal';
import { BoutLockUnlockModal } from './BoutLockUnlockModal';
import { ConfirmModal } from './ConfirmModal';
import { KataCategoryPoolModal } from './KataCategoryPoolModal';
import { ManualBoutEditModal } from './ManualBoutEditModal';
import { PodiumOverrideModal } from './PodiumOverrideModal';

interface BracketsViewProps {
  brackets: Bracket[];
  athletes: Athlete[];
  filter: 'all' | 'kata' | 'kumite';
  securityStatus: SecurityStatus;
  onFilterChange: (filter: 'all' | 'kata' | 'kumite') => void;
  onGenerateBrackets: () => Promise<void>;
  onClearBrackets: () => Promise<void>;
  onOpenBout: (boutId: string) => void;
  onProjectBout: (bout: Bout, bracket: Bracket) => void;
  onResetBout: (boutId: string) => Promise<void>;
  onManualEditBout: (boutId: string, payload: ManualBoutEditPayload) => Promise<void>;
  onUpdateBracketPodium: (
    bracketId: string,
    overrides: PodiumSlots | null,
    tatamiManagerPassword: string,
    officialPassword: string,
  ) => Promise<void>;
  onSaveKataPoolEntry: (
    bracketId: string,
    entry: {
      athleteId: string;
      name: string;
      dojo: string;
      judgeScores: Array<number | null>;
      round2JudgeScores?: Array<number | null>;
    },
  ) => Promise<void>;
  onDeleteKataPoolEntry: (bracketId: string, athleteId: string) => Promise<void>;
  onKataPoolCompleted?: (payload: { bracket: Bracket; ranked: KataPoolScoreEntry[] }) => void;
  onSetBracketKataMode: (bracketId: string, kataMode: KataJudgingMode) => Promise<void>;
  onSetBracketTatami?: (bracketId: string, tatami: string | null) => Promise<void>;
  onOpenSecuritySettings: () => void;
  onOpenPodium?: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function BracketsView({
  brackets,
  athletes,
  filter,
  securityStatus,
  onFilterChange,
  onGenerateBrackets,
  onClearBrackets,
  onOpenBout,
  onProjectBout,
  onResetBout,
  onManualEditBout,
  onUpdateBracketPodium,
  onSaveKataPoolEntry,
  onDeleteKataPoolEntry,
  onKataPoolCompleted,
  onSetBracketKataMode,
  onSetBracketTatami,
  onOpenSecuritySettings,
  onOpenPodium,
  onNotify,
}: BracketsViewProps) {
  const [generating, setGenerating] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [resetTargetBout, setResetTargetBout] = useState<Bout | null>(null);
  const [boutSheetsOpen, setBoutSheetsOpen] = useState(false);
  const [printMode, setPrintMode] = useState<'brackets' | 'bout-sheets'>('brackets');
  const [showTop4Kata, setShowTop4Kata] = useState(false);
  const [showMedalTally, setShowMedalTally] = useState(false);
  const [manualEditTarget, setManualEditTarget] = useState<{
    bout: Bout;
    bracket: Bracket;
  } | null>(null);
  const [podiumEditBracket, setPodiumEditBracket] = useState<Bracket | null>(null);
  const [printJob, setPrintJob] = useState<BoutPrintOptions | null>(null);
  const [kataPoolTarget, setKataPoolTarget] = useState<{
    bracketId: string;
    athleteId?: string;
  } | null>(null);
  const [connectBracketId, setConnectBracketId] = useState<string | null>(null);
  const [unlockModalTargetBracketId, setUnlockModalTargetBracketId] = useState<string | null>(null);
  const [connectActionMode, setConnectActionMode] = useState<'place' | 'move'>('place');
  const [selectedConnectSource, setSelectedConnectSource] = useState<{
    bracketId: string;
    competitor: BoutCompetitor;
    sourceBoutId?: string;
    sourceSide?: BoutSide;
  } | null>(null);
  const [selectedPendingTarget, setSelectedPendingTarget] = useState<{
    bracketId: string;
    boutId: string;
    side: BoutSide;
    label: string;
  } | null>(null);
  const [connectingBusy, setConnectingBusy] = useState(false);

  const isSessionLockUnlocked =
    typeof window !== 'undefined' &&
    sessionStorage.getItem('kaai_bout_lock_unlocked') === 'true' &&
    Boolean(sessionStorage.getItem('kaai_tm_pwd')) &&
    Boolean(sessionStorage.getItem('kaai_off_pwd'));

  useEffect(() => {
    const onAfterPrint = () => {
      setPrintMode('brackets');
    };
    window.addEventListener('afterprint', onAfterPrint);
    return () => window.removeEventListener('afterprint', onAfterPrint);
  }, []);

  function getSessionPasswords(): { tm: string; off: string } | null {
    if (typeof window === 'undefined') return null;
    if (sessionStorage.getItem('kaai_bout_lock_unlocked') !== 'true') return null;
    const tm = sessionStorage.getItem('kaai_tm_pwd') || '';
    const off = sessionStorage.getItem('kaai_off_pwd') || '';
    if (!tm || !off) return null;
    return { tm, off };
  }

  function handleToggleConnectMode(bracketId: string) {
    if (connectBracketId === bracketId) {
      setConnectBracketId(null);
      setSelectedConnectSource(null);
      setSelectedPendingTarget(null);
      return;
    }
    if (!getSessionPasswords()) {
      setUnlockModalTargetBracketId(bracketId);
      return;
    }
    setConnectBracketId(bracketId);
    setSelectedConnectSource(null);
    setSelectedPendingTarget(null);
  }

  async function applyFlowchartConnection(
    bracket: Bracket,
    targetBout: Bout,
    targetSide: BoutSide,
    source: {
      competitor: BoutCompetitor;
      sourceBoutId?: string;
      sourceSide?: BoutSide;
    },
  ) {
    const creds = getSessionPasswords();
    if (!creds) {
      setUnlockModalTargetBracketId(bracket.id);
      return;
    }

    const currentAka = targetBout.aka && !targetBout.aka.isBye ? targetBout.aka : null;
    const currentAo = targetBout.ao && !targetBout.ao.isBye ? targetBout.ao : null;
    const displaced = targetSide === 'aka' ? currentAka : currentAo;

    const nextAka = targetSide === 'aka' ? source.competitor : currentAka;
    const nextAo = targetSide === 'ao' ? source.competitor : currentAo;

    if (nextAka && nextAo && nextAka.id === nextAo.id) {
      onNotify('AKA and AO cannot be the same athlete in the same bout.', 'error');
      return;
    }

    let nextWinnerSide: BoutSide | 'none' = 'none';
    if (!targetBout.isBye && targetBout.winner) {
      if (nextAka && targetBout.winner.id === nextAka.id) nextWinnerSide = 'aka';
      else if (nextAo && targetBout.winner.id === nextAo.id) nextWinnerSide = 'ao';
    }

    setConnectingBusy(true);
    try {
      await onManualEditBout(targetBout.id, {
        aka: nextAka,
        ao: nextAo,
        winnerSide: nextWinnerSide,
        winReason:
          nextWinnerSide === 'none'
            ? 'Flowchart Connect'
            : targetBout.winReason || 'Flowchart Connect',
        akaScore: targetBout.akaScore ?? 0,
        aoScore: targetBout.aoScore ?? 0,
        akaPenalties: targetBout.akaPenalties ?? 0,
        aoPenalties: targetBout.aoPenalties ?? 0,
        akaSenshu: Boolean(targetBout.akaSenshu),
        aoSenshu: Boolean(targetBout.aoSenshu),
        tatamiManagerPassword: creds.tm,
        officialPassword: creds.off,
      });

      // If in Move / Swap mode and moving from another bout slot, update the source bout too
      if (
        connectActionMode === 'move' &&
        source.sourceBoutId &&
        source.sourceSide &&
        source.sourceBoutId !== targetBout.id
      ) {
        let srcBout: Bout | undefined;
        for (const r of bracket.rounds) {
          const found = r.find((b) => b.id === source.sourceBoutId);
          if (found) {
            srcBout = found;
            break;
          }
        }
        if (srcBout) {
          const srcAka = srcBout.aka && !srcBout.aka.isBye ? srcBout.aka : null;
          const srcAo = srcBout.ao && !srcBout.ao.isBye ? srcBout.ao : null;
          const replacement =
            displaced &&
            ((source.sourceSide === 'aka' && srcAo?.id !== displaced.id) ||
              (source.sourceSide === 'ao' && srcAka?.id !== displaced.id))
              ? displaced
              : null;

          const updatedSrcAka = source.sourceSide === 'aka' ? replacement : srcAka;
          const updatedSrcAo = source.sourceSide === 'ao' ? replacement : srcAo;
          const srcWinnerSide: BoutSide | 'none' =
            srcBout.winner && updatedSrcAka && srcBout.winner.id === updatedSrcAka.id
              ? 'aka'
              : srcBout.winner && updatedSrcAo && srcBout.winner.id === updatedSrcAo.id
                ? 'ao'
                : 'none';

          await onManualEditBout(srcBout.id, {
            aka: updatedSrcAka,
            ao: updatedSrcAo,
            winnerSide: srcWinnerSide,
            winReason:
              srcWinnerSide === 'none'
                ? 'Flowchart Swap'
                : srcBout.winReason || 'Flowchart Swap',
            akaScore: srcBout.akaScore ?? 0,
            aoScore: srcBout.aoScore ?? 0,
            akaPenalties: srcBout.akaPenalties ?? 0,
            aoPenalties: srcBout.aoPenalties ?? 0,
            akaSenshu: Boolean(srcBout.akaSenshu),
            aoSenshu: Boolean(srcBout.aoSenshu),
            tatamiManagerPassword: creds.tm,
            officialPassword: creds.off,
          });
        }
      }

      onNotify(
        `Connected ${source.competitor.name} into Bout #${targetBout.number} (${targetSide.toUpperCase()}).`,
        'success',
      );
      setSelectedConnectSource(null);
      setSelectedPendingTarget(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to connect player.';
      if (msg.toLowerCase().includes('password') || msg.toLowerCase().includes('authorization')) {
        sessionStorage.removeItem('kaai_bout_lock_unlocked');
        sessionStorage.removeItem('kaai_tm_pwd');
        sessionStorage.removeItem('kaai_off_pwd');
        setUnlockModalTargetBracketId(bracket.id);
      }
      onNotify(msg, 'error');
    } finally {
      setConnectingBusy(false);
    }
  }

  async function handleAutoFillBracketGaps(
    bracket: Bracket,
    unplacedAthletes: BoutCompetitor[],
  ) {
    const creds = getSessionPasswords();
    if (!creds) {
      setUnlockModalTargetBracketId(bracket.id);
      return;
    }
    if (unplacedAthletes.length === 0) {
      onNotify('No unplaced division athletes available to fill gaps.', 'info');
      return;
    }

    // Collect open gaps: prioritize Round 1 BYE AO slots first, then any TBD empty slots
    const gaps: Array<{ bout: Bout; side: BoutSide }> = [];
    bracket.rounds.forEach((round, rIdx) => {
      for (const b of round) {
        if (b.isBye && b.aka && (!b.ao || b.ao.isBye)) {
          gaps.push({ bout: b, side: 'ao' });
          continue;
        }
        if (rIdx === 0 && !b.aka) gaps.push({ bout: b, side: 'aka' });
        if (rIdx === 0 && !b.ao) gaps.push({ bout: b, side: 'ao' });
      }
    });
    if (gaps.length === 0) {
      for (const round of bracket.rounds) {
        for (const b of round) {
          if (b.isBye) continue;
          if (!b.aka) gaps.push({ bout: b, side: 'aka' });
          if (!b.ao) gaps.push({ bout: b, side: 'ao' });
        }
      }
    }

    if (gaps.length === 0) {
      onNotify('No empty TBD or BYE gaps found in this bracket.', 'info');
      return;
    }

    setConnectingBusy(true);
    let filled = 0;
    try {
      const queue = [...unplacedAthletes];
      const boutCache = new Map<string, Bout>();
      for (const round of bracket.rounds) {
        for (const b of round) boutCache.set(b.id, { ...b });
      }

      for (const gap of gaps) {
        const nextPlayer = queue.shift();
        if (!nextPlayer) break;
        const latestBout = boutCache.get(gap.bout.id) ?? gap.bout;
        const nextAka =
          gap.side === 'aka'
            ? nextPlayer
            : latestBout.aka && !latestBout.aka.isBye
              ? latestBout.aka
              : null;
        const nextAo =
          gap.side === 'ao'
            ? nextPlayer
            : latestBout.ao && !latestBout.ao.isBye
              ? latestBout.ao
              : null;

        await onManualEditBout(latestBout.id, {
          aka: nextAka,
          ao: nextAo,
          winnerSide: 'none',
          winReason: 'Auto-Fill Gap',
          akaScore: latestBout.akaScore ?? 0,
          aoScore: latestBout.aoScore ?? 0,
          akaPenalties: latestBout.akaPenalties ?? 0,
          aoPenalties: latestBout.aoPenalties ?? 0,
          akaSenshu: Boolean(latestBout.akaSenshu),
          aoSenshu: Boolean(latestBout.aoSenshu),
          tatamiManagerPassword: creds.tm,
          officialPassword: creds.off,
        });

        boutCache.set(latestBout.id, {
          ...latestBout,
          aka: nextAka,
          ao: nextAo,
          isBye: false,
          winner: null,
        });
        filled++;
      }

      if (filled > 0) {
        onNotify(`Auto-filled ${filled} open slot(s) in ${bracket.divisionName}.`, 'success');
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to auto-fill gaps.',
        'error',
      );
    } finally {
      setConnectingBusy(false);
    }
  }

  function handleTriggerBoutSheetsPrint(options: BoutPrintOptions) {
    setPrintJob(options);
    setPrintMode('bout-sheets');
    setBoutSheetsOpen(false);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        window.print();
      });
    });
  }

  const filteredBrackets = brackets.filter(
    (b) => filter === 'all' || b.discipline === filter,
  );

  async function handleGenerate() {
    setGenerating(true);
    try {
      await onGenerateBrackets();
    } finally {
      setGenerating(false);
    }
  }

  function exportBoutCSV() {
    let csv = 'Bout #,Discipline,Division,Round,Aka Name,Aka Dojo,Ao Name,Ao Dojo,Winner,Reason\n';
    for (const br of brackets) {
      br.rounds.forEach((round, rIdx) => {
        for (const bout of round) {
          if (!bout.isBye) {
            const clean = (s?: string | null) => (s ? s.replace(/,/g, '') : '');
            const akaName = bout.aka ? clean(bout.aka.name) : 'TBD';
            const akaDojo = bout.aka ? clean(bout.aka.dojo) : 'TBD';
            const aoName = bout.ao ? clean(bout.ao.name) : 'TBD';
            const aoDojo = bout.ao ? clean(bout.ao.dojo) : 'TBD';
            const winnerName = bout.winner ? clean(bout.winner.name) : '';
            const reason = clean(bout.winReason);
            const roundLabel = bout.isThirdPlace ? '3rd / 4th Place' : String(rIdx + 1);
            csv += `${bout.number},${br.discipline},${clean(br.divisionName)},${roundLabel},${akaName},${akaDojo},${aoName},${aoDojo},${winnerName},${reason}\n`;
          }
        }
      });
    }
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'bout_list.csv';
    link.click();
    URL.revokeObjectURL(url);
    onNotify('Bout list exported to CSV.', 'success');
  }

  function getRoundLabel(rIdx: number, totalRounds: number): string {
    const remaining = totalRounds - rIdx;
    if (remaining === 1) return 'Finals & Medal Matches';
    if (remaining === 2) return 'Semifinals';
    if (remaining === 3) return 'Quarterfinals';
    return `Round ${rIdx + 1}`;
  }

  function canResetBout(bracket: Bracket, roundIdx: number, slotIdx: number, bout: Bout): boolean {
    if (bout.isBye || !bout.winner) return false;
    if (roundIdx === bracket.rounds.length - 1) return true;
    const nextRound = bracket.rounds[roundIdx + 1];
    const nextBout =
      nextRound?.find((b) => !b.isThirdPlace && b.slotIndex === Math.floor(slotIdx / 2)) ??
      nextRound?.[Math.floor(slotIdx / 2)];
    if (nextBout && nextBout.status === 'completed') return false;
    if (roundIdx === bracket.rounds.length - 2) {
      const thirdPlaceBout = nextRound?.find((b) => Boolean(b.isThirdPlace));
      if (thirdPlaceBout && thirdPlaceBout.status === 'completed') return false;
    }
    return true;
  }

  interface KataTopScoreEntry {
    athleteId: string;
    name: string;
    dojo: string;
    totalScore: number;
    judgeScores: Array<number | null>;
    roundLabel: string;
    roundIdx: number;
    boutNumber: number;
  }

  function getTop4KataScores(bracket: Bracket): KataTopScoreEntry[] {
    const byAthlete = new Map<string, KataTopScoreEntry>();

    bracket.rounds.forEach((round, rIdx) => {
      const defaultRoundLabel =
        rIdx === bracket.rounds.length - 1
          ? 'Final'
          : getRoundLabel(rIdx, bracket.rounds.length);
      for (const bout of round) {
        if (bout.isBye || !bout.kataScores) continue;
        const roundLabel = bout.isThirdPlace ? '3rd / 4th Place' : defaultRoundLabel;
        const sides = [
          { competitor: bout.aka, scoreData: bout.kataScores.aka },
          { competitor: bout.ao, scoreData: bout.kataScores.ao },
        ];
        for (const { competitor, scoreData } of sides) {
          if (!competitor) continue;
          const validCount = scoreData.judgeScores.filter(
            (v) => typeof v === 'number' && !Number.isNaN(v),
          ).length;
          if (validCount < 3 || scoreData.totalScore <= 0) continue;

          const existing = byAthlete.get(competitor.id);
          if (
            !existing ||
            scoreData.totalScore > existing.totalScore ||
            (scoreData.totalScore === existing.totalScore && rIdx > existing.roundIdx)
          ) {
            byAthlete.set(competitor.id, {
              athleteId: competitor.id,
              name: competitor.name,
              dojo: competitor.dojo,
              totalScore: scoreData.totalScore,
              judgeScores: scoreData.judgeScores.slice(0, 5),
              roundLabel,
              roundIdx: rIdx,
              boutNumber: bout.number,
            });
          }
        }
      }
    });

    return Array.from(byAthlete.values())
      .sort((a, b) => b.totalScore - a.totalScore || b.roundIdx - a.roundIdx)
      .slice(0, 4);
  }

  const hasKataBrackets = filteredBrackets.some((b) => b.discipline === 'kata');
  const hasFlowchartKataBrackets = filteredBrackets.some(
    (b) => b.discipline === 'kata' && (b.kataMode ?? 'pool') !== 'pool',
  );
  const dualAuthReady =
    securityStatus.tatamiManagerConfigured && securityStatus.officialConfigured;
  const medalTally = showMedalTally ? computeDojoMedalTally(filteredBrackets) : [];

  return (
    <div className="space-y-6">
      {/* HEADER & ACTIONS */}
      <div className="flex flex-wrap items-start justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white">
            Bracket &amp; Bout Generation
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Single-elimination trees with Round 1 dojo separation, 3rd &amp; 4th place determination, connected Arena TV sync, and password-locked overrides.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href={getArenaSpectatorHref()}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              e.preventDefault();
              openArenaSpectatorWindow();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-200 bg-blue-950/50 hover:bg-blue-900/60 border border-blue-700/80 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
            Spectator TV
          </a>

          <button
            type="button"
            onClick={onOpenSecuritySettings}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              dualAuthReady
                ? 'text-emerald-300 bg-emerald-950/40 hover:bg-emerald-900/50 border-emerald-800/70'
                : 'text-amber-300 bg-amber-950/40 hover:bg-amber-900/50 border-amber-700/70'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            {dualAuthReady ? 'Bout Lock: Active' : 'Set Bout Passwords'}
          </button>

          {hasKataBrackets && (
            <button
              type="button"
              onClick={() => {
                const firstKata = filteredBrackets.find((b) => b.discipline === 'kata');
                if (firstKata) setKataPoolTarget({ bracketId: firstKata.id });
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-extrabold text-slate-950 bg-amber-400 hover:bg-amber-300 border border-amber-300 rounded-lg shadow-sm transition-colors whitespace-nowrap shrink-0"
            >
              <Medal className="w-4 h-4 text-slate-950" aria-hidden="true" />
              Kata Pool Scorer (Main)
            </button>
          )}

          {onOpenPodium && (
            <button
              type="button"
              onClick={onOpenPodium}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-amber-200 bg-amber-950/60 hover:bg-amber-900/70 border border-amber-700/60 rounded-lg transition-all shadow-sm whitespace-nowrap shrink-0"
            >
              <Trophy className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
              Grand Podium
            </button>
          )}

          <button
            type="button"
            disabled={generating}
            onClick={handleGenerate}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Zap className="w-3.5 h-3.5" aria-hidden="true" />
            {generating ? 'Generating...' : 'Generate Brackets'}
          </button>

          {brackets.length > 0 && (
            <>
              <button
                type="button"
                onClick={exportBoutCSV}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Export Bouts CSV
              </button>
              <button
                type="button"
                onClick={() => {
                  setPrintMode('brackets');
                  window.requestAnimationFrame(() => window.print());
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                Print Brackets
              </button>
              <button
                type="button"
                onClick={() => setBoutSheetsOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                Bout Sheets (PDF)
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-red-300 bg-red-950/50 hover:bg-red-900/60 border border-red-900/70 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Clear
              </button>
            </>
          )}
        </div>
      </div>

      {/* DISCIPLINE FILTER & LEADERBOARD TOGGLES */}
      <div className="flex items-center justify-between gap-4 flex-wrap no-print">
        <div className="flex items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg">
          {(
            [
              { id: 'all', label: 'All Divisions' },
              { id: 'kata', label: 'Kata Only' },
              { id: 'kumite', label: 'Kumite Only' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onFilterChange(item.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === item.id
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {filteredBrackets.length > 0 && (
            <button
              type="button"
              onClick={() => setShowMedalTally((v) => !v)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                showMedalTally
                  ? 'bg-amber-500 border-amber-400 text-slate-950'
                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
              }`}
            >
              <Medal className="w-3.5 h-3.5" aria-hidden="true" />
              {showMedalTally ? 'Dojo Medal Tally: On' : 'Dojo Medal Tally'}
            </button>
          )}

          {hasFlowchartKataBrackets && (
            <button
              type="button"
              onClick={() => setShowTop4Kata((v) => !v)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                showTop4Kata
                  ? 'bg-violet-600 border-violet-500 text-white'
                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
              }`}
            >
              <ListOrdered className="w-3.5 h-3.5" aria-hidden="true" />
              {showTop4Kata ? 'Top 4 Kata Scores: On' : 'Show Top 4 Kata Scores'}
            </button>
          )}
        </div>
      </div>

      {/* DOJO MEDAL TALLY PANEL */}
      {showMedalTally && filteredBrackets.length > 0 && (
        <section className="rounded-xl bg-[#111827] border border-amber-500/40 p-5 no-print">
          <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-800">
            <div>
              <h2 className="text-sm font-bold text-amber-300">
                Dojo Medal Standings (Gold · Silver · Dual Bronze)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Aggregated across {filteredBrackets.length} active divisions, including both 3rd-place semifinalists.
              </p>
            </div>
          </div>

          {medalTally.length > 0 ? (
            <div className="overflow-x-auto mt-3">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-400 border-b border-slate-800">
                    <th className="py-2 pr-3 w-10">#</th>
                    <th className="py-2 pr-3">Dojo / Club</th>
                    <th className="py-2 pr-3 text-right text-amber-300">Gold</th>
                    <th className="py-2 pr-3 text-right text-slate-200">Silver</th>
                    <th className="py-2 pr-3 text-right text-orange-300">Bronze</th>
                    <th className="py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {medalTally.map((row, idx) => (
                    <tr key={row.dojo}>
                      <td className="py-2 pr-3 font-mono-tabular text-slate-500">{idx + 1}</td>
                      <td className="py-2 pr-3 font-semibold text-white whitespace-nowrap">
                        {row.dojo}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono-tabular font-bold text-amber-300">
                        {row.gold}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono-tabular font-bold text-slate-200">
                        {row.silver}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono-tabular font-bold text-orange-300">
                        {row.bronze}
                      </td>
                      <td className="py-2 text-right font-mono-tabular font-extrabold text-white">
                        {row.total}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-slate-400 pt-3">
              Complete Semifinal or Final bouts to populate the Dojo medal standings.
            </p>
          )}
        </section>
      )}

      {/* BRACKET TREES */}
      {filteredBrackets.length > 0 ? (
        <div className={`space-y-8 ${printMode === 'bout-sheets' ? 'print:hidden' : ''}`}>
          {filteredBrackets.map((br) => {
            const isKata = br.discipline === 'kata';
            const kataMode: KataJudgingMode = isKata ? (br.kataMode ?? 'pool') : 'points';
            const isKataPoolMode = isKata && kataMode === 'pool';
            const podium = computeBracketPodium(br);
            const hasThirdPlaceBout = Boolean(
              br.rounds[br.rounds.length - 1]?.some((b) => Boolean(b.isThirdPlace)),
            );
            const hasAnyMedal = Boolean(
              podium.gold || podium.silver || podium.bronze1 || podium.bronze2 || podium.fourth,
            );
            const useThirdFourthCards =
              isKataPoolMode || ((hasThirdPlaceBout || Boolean(podium.fourth)) && !podium.bronze2);
            const podiumCards: Array<{
              label: string;
              placeKey: MedalPlaceKey;
              comp: typeof podium.gold;
              color: string;
            }> = useThirdFourthCards
              ? [
                  { label: '1st · Gold', placeKey: 'gold', comp: podium.gold, color: 'text-amber-300 border-amber-500/40 bg-amber-950/20' },
                  { label: '2nd · Silver', placeKey: 'silver', comp: podium.silver, color: 'text-slate-200 border-slate-600/60 bg-slate-900/50' },
                  { label: '3rd · Bronze', placeKey: 'bronze', comp: podium.bronze1, color: 'text-orange-300 border-orange-500/40 bg-orange-950/20' },
                  { label: '4th Place', placeKey: 'fourth', comp: podium.fourth ?? null, color: 'text-slate-300 border-slate-700 bg-slate-900/40' },
                ]
              : [
                  { label: '1st · Gold', placeKey: 'gold', comp: podium.gold, color: 'text-amber-300 border-amber-500/40 bg-amber-950/20' },
                  { label: '2nd · Silver', placeKey: 'silver', comp: podium.silver, color: 'text-slate-200 border-slate-600/60 bg-slate-900/50' },
                  { label: '3rd · Bronze #1', placeKey: 'bronze', comp: podium.bronze1, color: 'text-orange-300 border-orange-500/40 bg-orange-950/20' },
                  { label: '3rd · Bronze #2', placeKey: 'bronze', comp: podium.bronze2, color: 'text-orange-300 border-orange-500/40 bg-orange-950/20' },
                ];

            // Gather Kata Pool Roster + Ranked Standings when isKataPoolMode
            const divisionKataAthletes = isKata
              ? athletes.filter(
                  (a) =>
                    (a.discipline === 'Kata' || a.discipline === 'Both') &&
                    a.kataDivision === br.divisionName,
                )
              : [];
            const fallbackKataRoster = new Map<string, { id: string; name: string; dojo: string }>();
            if (isKata && divisionKataAthletes.length === 0) {
              for (const round of br.rounds) {
                for (const bout of round) {
                  if (bout.aka && !bout.aka.isBye) fallbackKataRoster.set(bout.aka.id, bout.aka);
                  if (bout.ao && !bout.ao.isBye) fallbackKataRoster.set(bout.ao.id, bout.ao);
                }
              }
            }
            const poolRoster =
              divisionKataAthletes.length > 0
                ? divisionKataAthletes.map((a) => ({ id: a.id, name: a.name, dojo: a.dojo }))
                : Array.from(fallbackKataRoster.values());
            const poolScoreMap = br.kataPoolScores ?? {};
            const poolAnalysis = analyzeKataPoolStandings(Object.values(poolScoreMap));
            const rankedPoolEntries = poolAnalysis.rankedEntries;
            const pendingPoolRoster = poolRoster.filter((c) => !poolScoreMap[c.id]);

            return (
              <section
                key={br.id}
                className="rounded-xl bg-[#111827] border border-slate-800 p-6 print-card"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-800">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2
                        className={`text-lg font-extrabold print-text-dark ${
                          isKata ? 'text-amber-300' : 'text-red-300'
                        }`}
                      >
                        {br.divisionName}
                      </h2>
                      {isKata && (
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-extrabold uppercase font-mono-tabular">
                          {kataMode === 'pool'
                            ? 'Category Pool (Main)'
                            : kataMode === 'flags'
                              ? '1v1 Flowchart · Flags'
                              : '1v1 Flowchart · Points'}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-400 print-text-muted mt-0.5 font-mono-tabular">
                      {isKata
                        ? isKataPoolMode
                          ? `Kata Pool · ${rankedPoolEntries.length} / ${poolRoster.length || br.athleteCount} competitors scored`
                          : `Kata 1v1 · ${br.athleteCount} athletes · ${br.boutCount} bouts`
                        : `Kumite · ${br.athleteCount} athletes · ${br.boutCount} bouts`}
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 flex-wrap">
                    {br.champion && (
                      <div className="flex items-center gap-1.5 text-xs font-bold text-amber-400 print-text-dark mr-1">
                        <Trophy className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>
                          {isKataPoolMode ? 'Leader' : 'Champion'}: {br.champion.name} (
                          {br.champion.dojo})
                        </span>
                      </div>
                    )}

                    {/* 3-OPTION KATA SYSTEM SWITCHER */}
                    {isKata && (
                      <div
                        className="no-print inline-flex items-center p-0.5 rounded-lg bg-slate-950 border border-slate-700"
                        role="group"
                        aria-label={`Kata mode for ${br.divisionName}`}
                      >
                        <button
                          type="button"
                          onClick={() => void onSetBracketKataMode(br.id, 'pool')}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-md transition-colors ${
                            kataMode === 'pool'
                              ? 'bg-amber-400 text-slate-950'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          <Medal className="w-3 h-3" />
                          Category Pool (Top 4)
                        </button>
                        <button
                          type="button"
                          onClick={() => void onSetBracketKataMode(br.id, 'points')}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-md transition-colors ${
                            kataMode === 'points'
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          <GitBranch className="w-3 h-3" />
                          1v1 Points
                        </button>
                        <button
                          type="button"
                          onClick={() => void onSetBracketKataMode(br.id, 'flags')}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-md transition-colors ${
                            kataMode === 'flags'
                              ? 'bg-red-600 text-white'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          <Flag className="w-3 h-3" />
                          1v1 Flags
                        </button>
                      </div>
                    )}

                    {isKataPoolMode && (
                      <button
                        type="button"
                        onClick={() => setKataPoolTarget({ bracketId: br.id })}
                        className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-extrabold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Score Competitors (Big Screen)
                      </button>
                    )}

                    {br.tatami && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-950/60 border border-blue-700/60 text-blue-200 text-[10px] font-extrabold uppercase font-mono-tabular">
                        <MapPin className="w-3 h-3" />
                        {br.tatami}
                      </span>
                    )}

                    {onSetBracketTatami && (() => {
                      const activeMats = getActiveMatNames();
                      return (
                        <select
                          aria-label={`Tatami assignment for ${br.divisionName}`}
                          value={br.tatami ?? ''}
                          onChange={(e) =>
                            void onSetBracketTatami(br.id, e.target.value || null)
                          }
                          className="no-print px-2 py-1 text-[11px] font-semibold bg-slate-900 border border-slate-700 rounded-md text-slate-200 focus:outline-none focus:border-blue-500"
                        >
                          <option value="">No Mat</option>
                          {activeMats.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                          {br.tatami && !activeMats.includes(br.tatami) && (
                            <option value={br.tatami}>{br.tatami} (Inactive)</option>
                          )}
                        </select>
                      );
                    })()}

                    {!isKataPoolMode && (
                      <button
                        type="button"
                        onClick={() => handleToggleConnectMode(br.id)}
                        className={`no-print inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold border rounded-md transition-colors whitespace-nowrap ${
                          connectBracketId === br.id
                            ? 'text-slate-950 bg-amber-400 hover:bg-amber-300 border-amber-300 font-bold'
                            : 'text-blue-200 bg-blue-950/50 hover:bg-blue-900/60 border-blue-800/70'
                        }`}
                      >
                        <Link2 className="w-3 h-3" aria-hidden="true" />
                        {connectBracketId === br.id
                          ? 'Done Connecting'
                          : 'Connect Players'}
                        {connectBracketId !== br.id &&
                          (isSessionLockUnlocked ? (
                            <Unlock className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                          ) : (
                            <Lock className="w-3 h-3 text-amber-400" aria-hidden="true" />
                          ))}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setPodiumEditBracket(br)}
                      className="no-print inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded-md transition-colors whitespace-nowrap"
                    >
                      <Lock className="w-3 h-3 text-amber-400" aria-hidden="true" />
                      Podium &amp; 3rd/4th
                    </button>
                  </div>
                </div>

                {/* PODIUM PLACEMENT STRIP (1st, 2nd, 3rd, 4th) */}
                {(hasAnyMedal || br.podiumOverrides || isKataPoolMode) && (
                  <div className="mt-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
                    {podiumCards.map((slot) => (
                      <div
                        key={slot.label}
                        className={`rounded-lg border px-3 py-2.5 print-card flex items-start justify-between gap-2 ${slot.color}`}
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold print-text-dark">{slot.label}</div>
                          <div className="text-xs font-extrabold text-white print-text-dark truncate mt-0.5">
                            {slot.comp ? slot.comp.name : 'Pending'}
                          </div>
                          <div className="text-[11px] text-slate-400 print-text-muted truncate">
                            {slot.comp ? slot.comp.dojo : '—'}
                          </div>
                        </div>
                        {slot.comp && (
                          <button
                            type="button"
                            onClick={() => {
                              downloadCertificatesPdf(
                                [
                                  {
                                    athleteName: slot.comp!.name,
                                    dojo: slot.comp!.dojo,
                                    divisionName: br.divisionName,
                                    discipline: br.discipline,
                                    placeKey: slot.placeKey,
                                    placeLabel: slot.label,
                                    tatami: br.tatami,
                                  },
                                ],
                                loadCertificateSettings(),
                                `${slot.comp!.name}-${br.divisionName}`,
                              );
                            }}
                            title={`Download Certificate PDF for ${slot.comp.name}`}
                            className="no-print p-1 rounded bg-slate-950/60 hover:bg-amber-400 hover:text-slate-950 text-amber-300 transition-colors shrink-0"
                          >
                            <Award className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {/* MAIN KATA SYSTEM: CATEGORY POOL LEADERBOARD & COMPETITOR QUEUE */}
                {isKataPoolMode && (
                  <div className="mt-5 space-y-4">
                    <div className="rounded-xl bg-slate-950/75 border border-slate-800 overflow-hidden">
                      <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
                              Category Pool Leaderboard &amp; Roster
                            </h3>
                            {poolAnalysis.hasUnresolvedTies && (
                              <span className="px-2 py-0.5 rounded bg-orange-500/20 border border-orange-400/60 text-orange-300 text-[10px] font-extrabold uppercase">
                                Tie-Break · Round 2 Needed
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            Click any competitor to open the Big-Screen Scorer on that athlete. Top 4 update automatically with WKF tie-breakers.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setKataPoolTarget({ bracketId: br.id })}
                          className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-amber-300 bg-amber-950/50 hover:bg-amber-900/60 border border-amber-700/60 rounded-lg transition-colors"
                        >
                          <Medal className="w-3.5 h-3.5" />
                          {pendingPoolRoster.length > 0
                            ? `Score Next Pending (${pendingPoolRoster[0].name})`
                            : 'Open Pool Scorer'}
                        </button>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-left text-slate-400 border-b border-slate-800/80 bg-slate-900/50">
                              <th className="py-2 px-4 w-16">Rank</th>
                              <th className="py-2 px-3">Competitor</th>
                              <th className="py-2 px-3">Dojo</th>
                              <th className="py-2 px-3">J1 – J5 Scores</th>
                              <th className="py-2 px-3 text-right">Trimmed Total</th>
                              <th className="py-2 px-4 text-right no-print">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/60">
                            {rankedPoolEntries.map((entry, idx) => {
                              const info = poolAnalysis.byAthleteId[entry.athleteId];
                              const rankNum = info?.rank ?? idx + 1;
                              const rankBadgeCls =
                                rankNum === 1
                                  ? 'bg-amber-400 text-slate-950'
                                  : rankNum === 2
                                    ? 'bg-slate-300 text-slate-950'
                                    : rankNum === 3
                                      ? 'bg-orange-400 text-slate-950'
                                      : rankNum === 4
                                        ? 'bg-slate-700 text-white'
                                        : 'bg-slate-800 text-slate-300';
                              return (
                                <tr
                                  key={entry.athleteId}
                                  className={
                                    info?.isUnresolvedTie
                                      ? 'bg-orange-950/15'
                                      : rankNum <= 4
                                        ? 'bg-amber-950/10'
                                        : ''
                                  }
                                >
                                  <td className="py-2.5 px-4">
                                    <span
                                      className={`inline-flex items-center justify-center w-6 h-6 rounded-md text-[11px] font-extrabold font-mono-tabular ${rankBadgeCls}`}
                                    >
                                      #{rankNum}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 font-bold text-white whitespace-nowrap">
                                    <div className="flex items-center gap-2">
                                      <span>{entry.name}</span>
                                      {info?.isUnresolvedTie && (
                                        <span className="px-1.5 py-0.5 rounded bg-orange-500/20 border border-orange-400/60 text-orange-300 text-[9px] font-extrabold uppercase">
                                          TIED · R2 Needed
                                        </span>
                                      )}
                                      {!info?.isUnresolvedTie && info?.tieBreakReason && (
                                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[9px] font-bold">
                                          TB: {info.tieBreakReason}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 text-slate-400 whitespace-nowrap">
                                    {entry.dojo || '—'}
                                  </td>
                                  <td className="py-2.5 px-3 text-slate-300 font-mono-tabular whitespace-nowrap">
                                    <div>
                                      {entry.judgeScores
                                        .map((v) =>
                                          typeof v === 'number' && !Number.isNaN(v)
                                            ? v.toFixed(1)
                                            : '—',
                                        )
                                        .join(' / ')}
                                    </div>
                                    {info?.hasRound2 && entry.round2JudgeScores && (
                                      <div className="text-[10px] text-amber-300 mt-0.5">
                                        R2:{' '}
                                        {entry.round2JudgeScores
                                          .map((v) =>
                                            typeof v === 'number' && !Number.isNaN(v)
                                              ? v.toFixed(1)
                                              : '—',
                                          )
                                          .join(' / ')}
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-extrabold font-mono-tabular text-amber-300 whitespace-nowrap">
                                    <div>{entry.totalScore.toFixed(1)}</div>
                                    {info?.hasRound2 && typeof entry.round2TotalScore === 'number' && (
                                      <div className="text-[10px] text-amber-200">
                                        R2: {entry.round2TotalScore.toFixed(1)}
                                      </div>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-4 text-right no-print whitespace-nowrap">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        announcePlayerName(entry.name, entry.dojo, br.tatami)
                                      }
                                      title={`Call out ${entry.name} (Indian Voice)`}
                                      className="p-1 text-amber-300 hover:text-amber-200 mr-1.5 align-middle"
                                    >
                                      <Volume2 className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setKataPoolTarget({
                                          bracketId: br.id,
                                          athleteId: entry.athleteId,
                                        })
                                      }
                                      className="px-2.5 py-1 text-[11px] font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded transition-colors"
                                    >
                                      Edit Score
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}

                            {pendingPoolRoster.map((comp) => (
                              <tr key={comp.id} className="opacity-85 hover:opacity-100">
                                <td className="py-2.5 px-4">
                                  <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400 text-[10px] font-semibold">
                                    Wait
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 font-semibold text-slate-200 whitespace-nowrap">
                                  {comp.name}
                                </td>
                                <td className="py-2.5 px-3 text-slate-400 whitespace-nowrap">
                                  {comp.dojo || '—'}
                                </td>
                                <td className="py-2.5 px-3 text-slate-500 font-mono-tabular">
                                  Pending judge scores
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono-tabular text-slate-500">
                                  —
                                </td>
                                <td className="py-2.5 px-4 text-right no-print whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      announcePlayerName(comp.name, comp.dojo, br.tatami)
                                    }
                                    title={`Call out ${comp.name} (Indian Voice)`}
                                    className="p-1 text-amber-300 hover:text-amber-200 mr-1.5 align-middle"
                                  >
                                    <Volume2 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setKataPoolTarget({
                                        bracketId: br.id,
                                        athleteId: comp.id,
                                      })
                                    }
                                    className="px-2.5 py-1 text-[11px] font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded transition-colors"
                                  >
                                    Score Player
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    <div className="no-print flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-900/50 border border-slate-800/80 text-[11px] text-slate-400">
                      <span>
                        1v1 elimination flowchart bouts ({br.boutCount} bouts) are sidelined while Category Pool (Top 4) is active.
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void onSetBracketKataMode(br.id, 'points')}
                          className="text-blue-300 hover:text-blue-200 font-semibold underline underline-offset-2"
                        >
                          Switch to 1v1 Flowchart (Points)
                        </button>
                        <span>·</span>
                        <button
                          type="button"
                          onClick={() => void onSetBracketKataMode(br.id, 'flags')}
                          className="text-red-300 hover:text-red-200 font-semibold underline underline-offset-2"
                        >
                          Switch to 1v1 Flowchart (Flags)
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {isKata && !isKataPoolMode && showTop4Kata && (
                  <div className="mt-4 rounded-xl bg-slate-950/70 border border-violet-800/60 p-4">
                    <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-slate-800">
                      <h3 className="text-xs font-bold text-violet-300">
                        Top 4 Kata Leaderboard
                      </h3>
                      <span className="text-[11px] text-slate-400 font-mono-tabular">
                        Ranked by highest trimmed 5-judge score
                      </span>
                    </div>

                    {(() => {
                      const top4 = getTop4KataScores(br);
                      if (top4.length === 0) {
                        return (
                          <p className="text-xs text-slate-400 pt-3">
                            No Kata scores recorded yet in this division.
                          </p>
                        );
                      }
                      const rankLabels = ['1st', '2nd', '3rd', '4th'];
                      const rankColors = [
                        'text-amber-300',
                        'text-slate-200',
                        'text-orange-300',
                        'text-slate-400',
                      ];
                      return (
                        <div className="overflow-x-auto mt-2">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="text-left text-slate-500 border-b border-slate-800/70">
                                <th className="py-1.5 pr-3">Place</th>
                                <th className="py-1.5 pr-3">Athlete</th>
                                <th className="py-1.5 pr-3">Dojo</th>
                                <th className="py-1.5 pr-3">Round · Bout</th>
                                <th className="py-1.5 pr-3">J1–J5</th>
                                <th className="py-1.5 text-right">Total</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/50">
                              {top4.map((entry, idx) => (
                                <tr key={entry.athleteId}>
                                  <td className={`py-2 pr-3 font-extrabold font-mono-tabular ${rankColors[idx]}`}>
                                    {rankLabels[idx]}
                                  </td>
                                  <td className="py-2 pr-3 font-semibold text-white whitespace-nowrap">
                                    {entry.name}
                                  </td>
                                  <td className="py-2 pr-3 text-slate-400 whitespace-nowrap">
                                    {entry.dojo}
                                  </td>
                                  <td className="py-2 pr-3 text-slate-400 font-mono-tabular whitespace-nowrap">
                                    {entry.roundLabel} · Bout {entry.boutNumber}
                                  </td>
                                  <td className="py-2 pr-3 text-slate-300 font-mono-tabular whitespace-nowrap">
                                    {entry.judgeScores
                                      .map((v) => (v !== null && v !== undefined ? v.toFixed(1) : '—'))
                                      .join(' / ')}
                                  </td>
                                  <td className="py-2 text-right font-extrabold font-mono-tabular text-amber-300 whitespace-nowrap">
                                    {entry.totalScore.toFixed(1)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {!isKataPoolMode && (() => {
                  const isConnectMode = connectBracketId === br.id;
                  const placedIds = new Set<string>();
                  let openGapCount = 0;
                  for (const round of br.rounds) {
                    for (const b of round) {
                      if (b.aka && !b.aka.isBye) placedIds.add(b.aka.id);
                      if (b.ao && !b.ao.isBye) placedIds.add(b.ao.id);
                      if (b.winner && !b.winner.isBye) placedIds.add(b.winner.id);
                      if (b.isBye || !b.aka || !b.ao) openGapCount++;
                    }
                  }
                  const divisionAthletesList: BoutCompetitor[] = athletes
                    .filter((a) =>
                      isKata
                        ? a.kataDivision === br.divisionName
                        : a.kumiteDivision === br.divisionName,
                    )
                    .map((a) => ({ id: a.id, name: a.name, dojo: a.dojo }));
                  const unplacedDivisionAthletes = divisionAthletesList.filter(
                    (c) => !placedIds.has(c.id),
                  );
                  const allTournamentAthletes: BoutCompetitor[] = athletes
                    .map((a) => ({ id: a.id, name: a.name, dojo: a.dojo }))
                    .sort((a, b) => a.name.localeCompare(b.name));

                  const activeSourceForThisBracket =
                    selectedConnectSource?.bracketId === br.id ? selectedConnectSource : null;
                  const activeTargetForThisBracket =
                    selectedPendingTarget?.bracketId === br.id ? selectedPendingTarget : null;

                  const handlePickAthleteFromTray = (comp: BoutCompetitor) => {
                    if (connectingBusy) return;
                    if (activeTargetForThisBracket) {
                      let tb: Bout | undefined;
                      for (const r of br.rounds) {
                        const found = r.find((b) => b.id === activeTargetForThisBracket.boutId);
                        if (found) {
                          tb = found;
                          break;
                        }
                      }
                      if (tb) {
                        void applyFlowchartConnection(br, tb, activeTargetForThisBracket.side, {
                          competitor: comp,
                        });
                        return;
                      }
                    }
                    setSelectedConnectSource({
                      bracketId: br.id,
                      competitor: comp,
                    });
                  };

                  const handleFlowchartSlotClick = (
                    bout: Bout,
                    side: BoutSide,
                    existingComp: BoutCompetitor | null,
                  ) => {
                    if (!isConnectMode || connectingBusy) return;

                    // Case 1: A source player is already picked -> connect them into this slot
                    if (activeSourceForThisBracket) {
                      if (
                        activeSourceForThisBracket.sourceBoutId === bout.id &&
                        activeSourceForThisBracket.sourceSide === side
                      ) {
                        setSelectedConnectSource(null);
                        return;
                      }
                      void applyFlowchartConnection(br, bout, side, {
                        competitor: activeSourceForThisBracket.competitor,
                        sourceBoutId: activeSourceForThisBracket.sourceBoutId,
                        sourceSide: activeSourceForThisBracket.sourceSide,
                      });
                      return;
                    }

                    // Case 2: A pending empty target slot was clicked first -> clicking a filled slot connects that player into the pending target
                    if (activeTargetForThisBracket) {
                      if (
                        activeTargetForThisBracket.boutId === bout.id &&
                        activeTargetForThisBracket.side === side
                      ) {
                        setSelectedPendingTarget(null);
                        return;
                      }
                      if (existingComp && !existingComp.isBye) {
                        let tb: Bout | undefined;
                        for (const r of br.rounds) {
                          const found = r.find((b) => b.id === activeTargetForThisBracket.boutId);
                          if (found) {
                            tb = found;
                            break;
                          }
                        }
                        if (tb) {
                          void applyFlowchartConnection(br, tb, activeTargetForThisBracket.side, {
                            competitor: existingComp,
                            sourceBoutId: bout.id,
                            sourceSide: side,
                          });
                          return;
                        }
                      }
                    }

                    // Case 3: Nothing picked yet -> if slot has a player, pick them up; otherwise lock this slot as target
                    if (existingComp && !existingComp.isBye) {
                      setSelectedPendingTarget(null);
                      setSelectedConnectSource({
                        bracketId: br.id,
                        competitor: existingComp,
                        sourceBoutId: bout.id,
                        sourceSide: side,
                      });
                    } else {
                      setSelectedConnectSource(null);
                      setSelectedPendingTarget({
                        bracketId: br.id,
                        boutId: bout.id,
                        side,
                        label: `Bout #${bout.number} · ${side.toUpperCase()}`,
                      });
                    }
                  };

                  return (
                    <div className="space-y-4">
                      {/* INTERACTIVE FLOWCHART CONNECTOR BAR */}
                      {isConnectMode && (
                        <div className="mt-4 rounded-xl bg-[#090d16] border border-amber-500/40 p-4 space-y-3 no-print">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="text-xs text-slate-200 flex items-center gap-2 flex-wrap">
                              <Unlock className="w-4 h-4 text-emerald-400 shrink-0" />
                              {activeSourceForThisBracket ? (
                                <span>
                                  Connecting{' '}
                                  <strong className="text-amber-300">
                                    {activeSourceForThisBracket.competitor.name}
                                  </strong>{' '}
                                  — click any <strong>AKA</strong>, <strong>AO</strong>, or{' '}
                                  <strong>BYE</strong> slot in the flowchart below to place them.
                                </span>
                              ) : activeTargetForThisBracket ? (
                                <span>
                                  Target{' '}
                                  <strong className="text-blue-300">
                                    {activeTargetForThisBracket.label}
                                  </strong>{' '}
                                  selected — click any athlete below or any player card in the flowchart.
                                </span>
                              ) : (
                                <span>
                                  <strong>Flowchart Connect Mode:</strong> Click any player card or spot athlete below, then click any bout slot (including BYEs) to connect them.
                                </span>
                              )}

                              {(activeSourceForThisBracket || activeTargetForThisBracket) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSelectedConnectSource(null);
                                    setSelectedPendingTarget(null);
                                  }}
                                  className="px-2 py-0.5 text-[11px] font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700 rounded"
                                >
                                  Clear Selection
                                </button>
                              )}
                            </div>

                            <div className="flex items-center gap-2 flex-wrap">
                              <div className="inline-flex items-center p-0.5 rounded-lg bg-[#0F1624] border border-slate-700 text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => setConnectActionMode('place')}
                                  className={`px-2.5 py-1 rounded font-semibold transition-colors ${
                                    connectActionMode === 'place'
                                      ? 'bg-blue-600 text-white'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                >
                                  Connect / Copy
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConnectActionMode('move')}
                                  className={`px-2.5 py-1 rounded font-semibold transition-colors ${
                                    connectActionMode === 'move'
                                      ? 'bg-amber-400 text-slate-950 font-bold'
                                      : 'text-slate-400 hover:text-white'
                                  }`}
                                >
                                  Move / Swap
                                </button>
                              </div>

                              {unplacedDivisionAthletes.length > 0 && openGapCount > 0 && (
                                <button
                                  type="button"
                                  disabled={connectingBusy}
                                  onClick={() =>
                                    void handleAutoFillBracketGaps(br, unplacedDivisionAthletes)
                                  }
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors"
                                >
                                  <Sparkles className="w-3.5 h-3.5" />
                                  Auto-Fill Gaps ({Math.min(unplacedDivisionAthletes.length, openGapCount)})
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] font-semibold text-slate-400 mr-1">
                                Unplaced / Spot Athletes:
                              </span>
                              {unplacedDivisionAthletes.length > 0 ? (
                                unplacedDivisionAthletes.map((comp) => {
                                  const isPicked =
                                    activeSourceForThisBracket?.competitor.id === comp.id &&
                                    !activeSourceForThisBracket.sourceBoutId;
                                  return (
                                    <button
                                      key={comp.id}
                                      type="button"
                                      disabled={connectingBusy}
                                      onClick={() => handlePickAthleteFromTray(comp)}
                                      className={`px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors ${
                                        isPicked
                                          ? 'bg-amber-400 text-slate-950 border-amber-300'
                                          : 'bg-[#0F1624] text-slate-200 border-slate-700 hover:border-amber-400/70'
                                      }`}
                                    >
                                      {comp.name}
                                      {comp.dojo ? (
                                        <span className="opacity-70 ml-1 text-[10px]">
                                          ({comp.dojo})
                                        </span>
                                      ) : null}
                                    </button>
                                  );
                                })
                              ) : (
                                <span className="text-[11px] text-slate-500">
                                  All athletes in {br.divisionName} are placed in the tree.
                                </span>
                              )}
                            </div>

                            <select
                              value=""
                              disabled={connectingBusy}
                              onChange={(e) => {
                                const found = allTournamentAthletes.find(
                                  (a) => a.id === e.target.value,
                                );
                                if (found) handlePickAthleteFromTray(found);
                              }}
                              className="px-2.5 py-1.5 text-xs bg-[#0F1624] border border-slate-700 rounded-lg text-slate-200 focus:outline-none focus:border-blue-500"
                            >
                              <option value="">+ Add any registered athlete to connect...</option>
                              {allTournamentAthletes.map((a) => (
                                <option key={a.id} value={a.id}>
                                  {a.name} {a.dojo ? `(${a.dojo})` : ''}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      )}

                      <div className="overflow-x-auto scrollbar-thin pt-6 pb-2">
                        <div className="flex items-stretch gap-8 min-w-max">
                          {br.rounds.map((round, rIdx) => {
                          const isFinalRound = rIdx === br.rounds.length - 1;
                          return (
                            <div key={rIdx} className="flex flex-col min-w-[220px]">
                              <div className="text-xs font-semibold text-slate-400 print-text-muted mb-4 text-center">
                                {getRoundLabel(rIdx, br.rounds.length)}
                              </div>

                              <div className="flex-1 flex flex-col justify-around gap-4">
                                {round.map((bout, bIdx) => {
                                   const winnerIsAka =
                                     Boolean(bout.winner && bout.aka && bout.winner.id === bout.aka.id);
                                   const winnerIsAo =
                                     Boolean(bout.winner && bout.ao && bout.winner.id === bout.ao.id);
                                   const isKikenWin = Boolean(bout.winner && /kiken/i.test(bout.winReason || ''));
                                   const isShikkakuWin = Boolean(bout.winner && /shikkaku/i.test(bout.winReason || ''));
                                   const isPlayable =
                                     !bout.isBye && !bout.winner && Boolean(bout.aka) && Boolean(bout.ao);
                                   const resettable = canResetBout(br, rIdx, bIdx, bout);
                                   const hasBothCompetitors = Boolean(!bout.isBye && bout.aka && bout.ao);

                                   const isAkaSource =
                                     isConnectMode &&
                                     activeSourceForThisBracket?.sourceBoutId === bout.id &&
                                     activeSourceForThisBracket?.sourceSide === 'aka';
                                   const isAoSource =
                                     isConnectMode &&
                                     activeSourceForThisBracket?.sourceBoutId === bout.id &&
                                     activeSourceForThisBracket?.sourceSide === 'ao';
                                   const isAkaPendingTarget =
                                     isConnectMode &&
                                     activeTargetForThisBracket?.boutId === bout.id &&
                                     activeTargetForThisBracket?.side === 'aka';
                                   const isAoPendingTarget =
                                     isConnectMode &&
                                     activeTargetForThisBracket?.boutId === bout.id &&
                                     activeTargetForThisBracket?.side === 'ao';

                                   return (
                                     <div key={bout.id} className="relative flex flex-col justify-center flex-1">
                                       {isFinalRound && !bout.isBye && (
                                         <div
                                           className={`mb-1.5 text-[11px] font-bold tracking-wide font-mono-tabular ${
                                             bout.isThirdPlace ? 'text-orange-300' : 'text-amber-300'
                                           }`}
                                         >
                                           {bout.isThirdPlace
                                             ? '3rd / 4th Place Match (Bronze)'
                                             : 'Championship Final (1st / 2nd)'}
                                         </div>
                                       )}
                                       <div className="flex flex-col gap-1.5 w-[220px]">
                                         {/* AKA SLOT */}
                                         <div
                                           role={isConnectMode ? 'button' : undefined}
                                           tabIndex={isConnectMode ? 0 : undefined}
                                           onClick={() =>
                                             isConnectMode &&
                                             handleFlowchartSlotClick(bout, 'aka', bout.aka)
                                           }
                                           onKeyDown={(e) => {
                                             if (isConnectMode && (e.key === 'Enter' || e.key === ' ')) {
                                               e.preventDefault();
                                               handleFlowchartSlotClick(bout, 'aka', bout.aka);
                                             }
                                           }}
                                           className={`px-3 py-2 rounded-lg border transition-all print-slot-aka ${
                                             isConnectMode ? 'cursor-pointer' : ''
                                           } ${
                                             isAkaSource
                                               ? 'bg-amber-950/60 border-amber-400 ring-2 ring-amber-400/70'
                                               : isAkaPendingTarget
                                                 ? 'bg-blue-950/70 border-blue-400 border-dashed ring-2 ring-blue-400/70'
                                                 : isConnectMode && activeSourceForThisBracket
                                                   ? 'bg-red-950/70 border-amber-400/50 border-dashed hover:border-amber-400'
                                                   : winnerIsAka
                                                     ? 'bg-red-900/80 border-amber-400 print-winner-slot'
                                                     : 'bg-red-950/60 border-red-900/60'
                                           }`}
                                         >
                                           <div className="flex items-center justify-between gap-2">
                                             <span className="text-xs font-bold text-white print-text-dark truncate">
                                               {bout.aka
                                                 ? bout.aka.name
                                                 : isConnectMode
                                                   ? '+ Connect AKA'
                                                   : 'TBD'}
                                             </span>
                                             <span className="text-[11px] font-mono-tabular font-bold text-amber-300 print-text-dark shrink-0">
                                               {bout.status === 'completed' && !bout.isBye
                                                 ? isKata
                                                   ? bout.kataScores?.aka.totalScore.toFixed(1) ?? ''
                                                   : bout.akaScore
                                                 : ''}
                                             </span>
                                           </div>
                                           <div className="flex items-center justify-between gap-2 mt-0.5">
                                             <span className="text-[11px] text-red-200/75 print-text-muted truncate">
                                               {bout.aka?.dojo || (isConnectMode && !bout.aka ? 'Click to assign' : '')}
                                             </span>
                                             {winnerIsAka && (
                                               <span className="inline-flex items-center gap-1 shrink-0">
                                                 {isKikenWin && (
                                                   <span className="px-1 py-0.5 rounded bg-amber-500/20 border border-amber-400/70 text-[9px] font-extrabold text-amber-300 print-text-dark uppercase">
                                                     KIKEN
                                                   </span>
                                                 )}
                                                 {isShikkakuWin && (
                                                   <span className="px-1 py-0.5 rounded bg-rose-500/20 border border-rose-400/70 text-[9px] font-extrabold text-rose-300 print-text-dark uppercase">
                                                     SHIKKAKU
                                                   </span>
                                                 )}
                                                 <span className="text-[10px] font-bold text-amber-300 print-text-dark">
                                                   WIN
                                                 </span>
                                               </span>
                                             )}
                                           </div>
                                         </div>

                                         {/* AO SLOT */}
                                         <div
                                           role={isConnectMode ? 'button' : undefined}
                                           tabIndex={isConnectMode ? 0 : undefined}
                                           onClick={() =>
                                             isConnectMode &&
                                             handleFlowchartSlotClick(bout, 'ao', bout.ao)
                                           }
                                           onKeyDown={(e) => {
                                             if (isConnectMode && (e.key === 'Enter' || e.key === ' ')) {
                                               e.preventDefault();
                                               handleFlowchartSlotClick(bout, 'ao', bout.ao);
                                             }
                                           }}
                                           className={`px-3 py-2 rounded-lg border transition-all print-slot-ao ${
                                             isConnectMode ? 'cursor-pointer' : ''
                                           } ${
                                             isAoSource
                                               ? 'bg-amber-950/60 border-amber-400 ring-2 ring-amber-400/70'
                                               : isAoPendingTarget
                                                 ? 'bg-blue-950/70 border-blue-400 border-dashed ring-2 ring-blue-400/70'
                                                 : isConnectMode && activeSourceForThisBracket
                                                   ? 'bg-blue-950/70 border-amber-400/50 border-dashed hover:border-amber-400'
                                                   : winnerIsAo
                                                     ? 'bg-blue-900/80 border-amber-400 print-winner-slot'
                                                     : bout.isBye
                                                       ? 'bg-slate-900/70 border-slate-800'
                                                       : 'bg-blue-950/60 border-blue-900/60'
                                           }`}
                                         >
                                           <div className="flex items-center justify-between gap-2">
                                             <span
                                               className={`text-xs font-bold truncate ${
                                                 bout.isBye && !isConnectMode
                                                   ? 'text-slate-500 italic'
                                                   : 'text-white print-text-dark'
                                               }`}
                                             >
                                               {bout.isBye
                                                 ? isConnectMode
                                                   ? '+ Replace BYE'
                                                   : 'BYE'
                                                 : bout.ao
                                                   ? bout.ao.name
                                                   : isConnectMode
                                                     ? '+ Connect AO'
                                                     : 'TBD'}
                                             </span>
                                             <span className="text-[11px] font-mono-tabular font-bold text-amber-300 print-text-dark shrink-0">
                                               {bout.status === 'completed' && !bout.isBye
                                                 ? isKata
                                                   ? bout.kataScores?.ao.totalScore.toFixed(1) ?? ''
                                                   : bout.aoScore
                                                 : ''}
                                             </span>
                                           </div>
                                           <div className="flex items-center justify-between gap-2 mt-0.5">
                                             <span className="text-[11px] text-blue-200/75 print-text-muted truncate">
                                               {bout.isBye
                                                 ? isConnectMode
                                                   ? 'Click to fill match'
                                                   : 'Auto-advance'
                                                 : bout.ao?.dojo || (isConnectMode && !bout.ao ? 'Click to assign' : '')}
                                             </span>
                                             {winnerIsAo && (
                                               <span className="inline-flex items-center gap-1 shrink-0">
                                                 {isKikenWin && (
                                                   <span className="px-1 py-0.5 rounded bg-amber-500/20 border border-amber-400/70 text-[9px] font-extrabold text-amber-300 print-text-dark uppercase">
                                                     KIKEN
                                                   </span>
                                                 )}
                                                 {isShikkakuWin && (
                                                   <span className="px-1 py-0.5 rounded bg-rose-500/20 border border-rose-400/70 text-rose-300 text-[9px] font-extrabold print-text-dark uppercase">
                                                     SHIKKAKU
                                                   </span>
                                                 )}
                                                 <span className="text-[10px] font-bold text-amber-300 print-text-dark">
                                                   WIN
                                                 </span>
                                               </span>
                                             )}
                                           </div>
                                         </div>
                                       </div>

                                       {/* BOUT ACTION FOOTER */}
                                       <div className="mt-1.5 flex items-center justify-between gap-1 px-0.5 no-print w-[220px]">
                                         {bout.isBye ? (
                                           <span className="flex-1 min-w-0 text-[11px] text-slate-500 font-mono-tabular truncate">
                                             Bout {bout.number} · BYE
                                           </span>
                                         ) : isPlayable ? (
                                           <button
                                             type="button"
                                             onClick={() => onOpenBout(bout.id)}
                                             className="flex-1 min-w-0 py-1 px-2 text-[11px] font-semibold text-white bg-slate-800 hover:bg-blue-600 border border-slate-700 hover:border-blue-500 rounded transition-colors font-mono-tabular truncate"
                                           >
                                             Bout {bout.number} ·{' '}
                                             {isKata
                                               ? kataMode === 'flags'
                                                 ? 'Judge Kata (Flags)'
                                                 : 'Judge Kata'
                                               : 'Scoreboard'}
                                           </button>
                                         ) : bout.winner ? (
                                           <div className="flex-1 min-w-0 flex items-center justify-between text-[11px] text-slate-400">
                                             <span
                                               className={`font-mono-tabular truncate ${
                                                 isKikenWin ? 'text-amber-300 font-bold' : ''
                                               }`}
                                             >
                                               Bout {bout.number} · {bout.winReason || 'Completed'}
                                             </span>
                                            {resettable && (
                                              <button
                                                type="button"
                                                onClick={() => setResetTargetBout(bout)}
                                                title="Reset bout result"
                                                className="inline-flex items-center gap-0.5 text-slate-400 hover:text-amber-400 transition-colors shrink-0 ml-1"
                                              >
                                                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                                Reset
                                              </button>
                                            )}
                                          </div>
                                        ) : (
                                          <span className="flex-1 min-w-0 text-[11px] text-slate-500 font-mono-tabular truncate">
                                            Bout {bout.number} · Awaiting feeder
                                          </span>
                                        )}
                                        {hasBothCompetitors && (
                                          <>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                announceBoutMatchup(bout, br.divisionName, br.tatami)
                                              }
                                              title="Call Out Players (Indian Voice)"
                                              aria-label={`Call out Bout ${bout.number}`}
                                              className="inline-flex items-center justify-center p-1 text-amber-300 bg-amber-950/40 hover:bg-amber-900/60 border border-amber-800/60 rounded transition-colors shrink-0"
                                            >
                                              <Volume2 className="w-3 h-3" aria-hidden="true" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => onProjectBout(bout, br)}
                                              title="Display on Connected Arena TV"
                                              aria-label={`Project Bout ${bout.number} to Arena Display`}
                                              className="inline-flex items-center justify-center p-1 text-blue-300 bg-blue-950/60 hover:bg-blue-900/70 border border-blue-800/80 rounded transition-colors shrink-0"
                                            >
                                              <Monitor className="w-3 h-3" aria-hidden="true" />
                                            </button>
                                          </>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() => setManualEditTarget({ bout, bracket: br })}
                                          title={
                                            bout.isBye
                                              ? 'Add spot player / replace BYE (Dual password required)'
                                              : 'Manual bout edit (Tatami Manager & Official passwords required)'
                                          }
                                          aria-label={`Manually edit Bout ${bout.number}`}
                                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded transition-colors shrink-0"
                                        >
                                          <Pencil className="w-3 h-3 text-amber-400" aria-hidden="true" />
                                          {bout.isBye ? 'Fill' : 'Edit'}
                                        </button>
                                      </div>

                                      {/* HORIZONTAL CONNECTOR STUB TO NEXT ROUND */}
                                      {!isFinalRound && (
                                        <div
                                          aria-hidden="true"
                                          className={`hidden md:block absolute -right-8 top-1/2 w-8 h-px ${
                                            isConnectMode &&
                                            (isAkaSource || isAoSource || isAkaPendingTarget || isAoPendingTarget)
                                              ? 'bg-amber-400'
                                              : 'bg-slate-700'
                                          }`}
                                        />
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })}

                    {/* CHAMPION COLUMN */}
                    {br.champion && (
                      <div className="flex flex-col justify-center pl-2 min-w-[180px]">
                        <div className="rounded-xl bg-amber-950/25 border border-amber-500/40 p-5 text-center print-card">
                          <Trophy className="w-8 h-8 text-amber-400 mx-auto mb-2" aria-hidden="true" />
                          <div className="text-xs font-bold text-amber-400 print-text-dark">
                            Division Champion
                          </div>
                          <div className="text-base font-extrabold text-white print-text-dark mt-1">
                            {br.champion.name}
                          </div>
                          <div className="text-xs text-slate-400 print-text-muted mt-0.5">
                            {br.champion.dojo}
                          </div>
                        </div>
                      </div>
                    )}
                      </div>
                    </div>
                  </div>
                  );
                })()}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl bg-[#111827] border border-slate-800 p-12 text-center">
          <h2 className="text-base font-bold text-slate-200">
            {brackets.length === 0
              ? 'No brackets generated yet'
              : 'No brackets match this discipline filter'}
          </h2>
          <p className="text-sm text-slate-400 mt-1 max-w-md mx-auto">
            {brackets.length === 0
              ? 'Ensure at least 2 athletes belong to a Kata or Kumite division, then click Generate Brackets.'
              : 'Switch the discipline filter above to view your active tournament trees.'}
          </p>
          {brackets.length === 0 && (
            <button
              type="button"
              onClick={handleGenerate}
              disabled={generating}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
            >
              <Zap className="w-3.5 h-3.5" aria-hidden="true" />
              Generate Brackets
            </button>
          )}
        </div>
      )}

      <ConfirmModal
        open={confirmClear}
        title="Clear All Brackets"
        message="Delete all generated brackets, bouts, and match results? Registered athletes and divisions will be kept."
        confirmLabel="Clear Brackets"
        danger
        onCancel={() => setConfirmClear(false)}
        onConfirm={async () => {
          setConfirmClear(false);
          await onClearBrackets();
        }}
      />

      <ConfirmModal
        open={resetTargetBout !== null}
        title={`Reset Bout ${resetTargetBout?.number ?? ''}`}
        message="Reset this bout's score and winner? The next round slot will be cleared if it has not yet finished."
        confirmLabel="Reset Bout"
        danger
        onCancel={() => setResetTargetBout(null)}
        onConfirm={async () => {
          const target = resetTargetBout;
          setResetTargetBout(null);
          if (target) await onResetBout(target.id);
        }}
      />

      <BoutSheetsModal
        open={boutSheetsOpen}
        brackets={brackets}
        activeFilter={filter}
        onClose={() => setBoutSheetsOpen(false)}
        onTriggerPrint={handleTriggerBoutSheetsPrint}
        onNotify={onNotify}
      />

      <ManualBoutEditModal
        target={manualEditTarget}
        athletes={athletes}
        securityStatus={securityStatus}
        onClose={() => setManualEditTarget(null)}
        onOpenSecuritySettings={onOpenSecuritySettings}
        onSubmit={onManualEditBout}
      />

      <BoutLockUnlockModal
        open={unlockModalTargetBracketId !== null}
        securityStatus={securityStatus}
        onClose={() => setUnlockModalTargetBracketId(null)}
        onOpenSecuritySettings={onOpenSecuritySettings}
        onUnlocked={() => {
          if (unlockModalTargetBracketId) {
            setConnectBracketId(unlockModalTargetBracketId);
            setSelectedConnectSource(null);
            setSelectedPendingTarget(null);
            onNotify('Bout Lock unlocked for this session. Click any player or slot to connect.', 'success');
          }
        }}
      />

      <PodiumOverrideModal
        bracket={podiumEditBracket}
        athletes={athletes}
        securityStatus={securityStatus}
        onClose={() => setPodiumEditBracket(null)}
        onOpenSecuritySettings={onOpenSecuritySettings}
        onSavePodium={onUpdateBracketPodium}
      />

      <KataCategoryPoolModal
        open={kataPoolTarget !== null}
        brackets={brackets}
        athletes={athletes}
        initialBracketId={kataPoolTarget?.bracketId ?? null}
        initialAthleteId={kataPoolTarget?.athleteId ?? null}
        onClose={() => setKataPoolTarget(null)}
        onSavePoolEntry={onSaveKataPoolEntry}
        onDeletePoolEntry={onDeleteKataPoolEntry}
        onPoolCompleted={onKataPoolCompleted}
        onNotify={onNotify}
      />

      {/* PRINT-ONLY BOUT SHEETS & FLOWCHARTS CONTAINER */}
      {printMode === 'bout-sheets' && printJob && (
        <div className="hidden print:block space-y-8">
          {printJob.brackets.map((bracket) => {
            const catBouts = printJob.items.filter((item) => item.bracket.id === bracket.id);
            return (
              <div key={bracket.id} className="category-print-packet space-y-6 bout-sheet-page-break">
                {/* 1. Category Elimination Flowchart */}
                {printJob.includeFlowcharts && (
                  <div
                    className={
                      catBouts.length > 0 && !printJob.flowchartsOnly
                        ? 'bout-sheet-page-break'
                        : ''
                    }
                  >
                    <CategoryFlowchartCard
                      bracket={bracket}
                      tatamiLabel={printJob.tatamiLabel}
                      kataJudgingSystem={printJob.kataJudgingSystem}
                      flagJudgeCount={printJob.flagJudgeCount}
                    />
                  </div>
                )}

                {/* 2. Category Bout Sheets */}
                {!printJob.flowchartsOnly && catBouts.length > 0 && (
                  <div
                    className={
                      printJob.perPage === 4
                        ? 'grid grid-cols-2 gap-4'
                        : 'space-y-6'
                    }
                  >
                    {catBouts.map((item, idx) => {
                      const shouldBreak =
                        printJob.perPage === 1
                          ? idx < catBouts.length - 1
                          : printJob.perPage === 2
                            ? idx % 2 === 1 && idx < catBouts.length - 1
                            : idx % 4 === 3 && idx < catBouts.length - 1;
                      return (
                        <div
                          key={item.bout.id}
                          className={shouldBreak ? 'bout-sheet-page-break' : ''}
                        >
                          <BoutSheetCard
                            item={item}
                            tatamiLabel={printJob.tatamiLabel}
                            compact={printJob.perPage === 4 || printJob.perPage === 2}
                            kataJudgingSystem={printJob.kataJudgingSystem}
                            flagJudgeCount={printJob.flagJudgeCount}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
