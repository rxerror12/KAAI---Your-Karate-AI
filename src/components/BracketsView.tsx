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
import { loadAppSettings } from '../utils/appSettings';
import { getActiveMatNames } from '../utils/tatamiConfig';
import {
  analyzeKataPoolStandings,
  computeBracketPodium,
  computeDojoMedalTally,
  computeRepechagePools,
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
  filter: 'all' | 'kata' | 'kumite' | 'teams';
  teamEventsEnabled?: boolean;
  securityStatus: SecurityStatus;
  onFilterChange: (filter: 'all' | 'kata' | 'kumite' | 'teams') => void;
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
  teamEventsEnabled = true,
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

  const filteredBrackets = brackets.filter((b) => {
    if (filter === 'all') return true;
    if (filter === 'teams') return Boolean(b.isTeam || /\bteam\b/i.test(b.divisionName));
    return b.discipline === filter;
  });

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
          <h1 className="text-[26px] md:text-[30px] font-bold tracking-tight text-[#27251F] dark:text-[#F5F2EB]">
            Bracket &amp; Bout Generation
          </h1>
          <p className="text-[13px] md:text-[14px] text-[#716D65] dark:text-[#A8A298] mt-1">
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
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F5F0E5] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
            Spectator TV
          </a>

          <button
            type="button"
            onClick={onOpenSecuritySettings}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F5F0E5] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
          >
            {dualAuthReady && (
              <span className="w-1.5 h-1.5 rounded-full bg-[#16A34A] shrink-0" aria-hidden="true" />
            )}
            <ShieldCheck className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
            {dualAuthReady ? 'Bout Lock: Active' : 'Set Bout Passwords'}
          </button>

          {hasKataBrackets && (
            <button
              type="button"
              onClick={() => {
                const firstKata = filteredBrackets.find((b) => b.discipline === 'kata');
                if (firstKata) setKataPoolTarget({ bracketId: firstKata.id });
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white dark:text-[#0C0D10] bg-[#B9954D] dark:bg-[#D4AF37] hover:bg-[#A7833D] dark:hover:bg-[#E0BD4D] border border-[#B9954D] dark:border-[#D4AF37] rounded-[10px] shadow-sm transition-colors whitespace-nowrap shrink-0"
            >
              <Medal className="w-4 h-4" aria-hidden="true" />
              Kata Pool Scorer (Main)
            </button>
          )}

          {brackets.length > 0 && (
            <>
              <button
                type="button"
                onClick={exportBoutCSV}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F1EDE4] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
                Export Bouts CSV
              </button>
              <button
                type="button"
                onClick={() => {
                  setPrintMode('brackets');
                  window.requestAnimationFrame(() => window.print());
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F1EDE4] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
              >
                <Printer className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
                Print Brackets
              </button>
              <button
                type="button"
                onClick={() => setBoutSheetsOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F1EDE4] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
                Bout Sheets (PDF)
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#EF4444] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#EF4444]/10 border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5 text-[#EF4444]" aria-hidden="true" />
                Clear
              </button>
            </>
          )}
        </div>
      </div>

      {/* DISCIPLINE FILTER & LEADERBOARD TOGGLES */}
      <div className="flex items-center justify-between gap-4 flex-wrap no-print">
        <div className="flex items-center gap-1 p-1 bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px]">
          {(teamEventsEnabled
            ? ([
                { id: 'all', label: 'All Divisions' },
                { id: 'kata', label: 'Kata Only' },
                { id: 'kumite', label: 'Kumite Only' },
                { id: 'teams', label: 'Teams' },
              ] as const)
            : ([
                { id: 'all', label: 'All Divisions' },
                { id: 'kata', label: 'Kata Only' },
                { id: 'kumite', label: 'Kumite Only' },
              ] as const)
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onFilterChange(item.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-[8px] transition-colors whitespace-nowrap shrink-0 ${
                filter === item.id
                  ? 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] shadow-[0_1px_2px_rgba(39,37,31,0.06)]'
                  : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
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
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-[10px] border transition-colors whitespace-nowrap shrink-0 ${
                showMedalTally
                  ? 'bg-[#B9954D] border-[#B9954D] text-white'
                  : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13]'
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
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-[10px] border transition-colors whitespace-nowrap shrink-0 ${
                showTop4Kata
                  ? 'bg-[#27251F] dark:bg-[#B9954D] dark:text-[#0A0A0A] border-[#27251F] dark:border-[#B9954D] text-white'
                  : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13]'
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
        <section className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#B9954D]/45 p-5 shadow-[0_1px_3px_rgba(39,37,31,0.04)] no-print">
          <div className="flex items-center justify-between gap-4 pb-3 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
            <div>
              <h2 className="text-[15px] font-bold text-[#8A692B] dark:text-[#DFBE76]">
                Dojo Medal Standings (Gold · Silver · Dual Bronze)
              </h2>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
                Aggregated across {filteredBrackets.length} active divisions, including both 3rd-place semifinalists.
              </p>
            </div>
          </div>

          {medalTally.length > 0 ? (
            <div className="overflow-x-auto mt-3">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-[#27251F] dark:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#14161B] border-b border-[#E8E2D8] dark:border-[#262A33] font-semibold">
                    <th className="py-2 px-2.5 w-10 rounded-l-[8px]">#</th>
                    <th className="py-2 pr-3">Dojo / Club</th>
                    <th className="py-2 pr-3 text-right text-[#A7833D] dark:text-[#D4AF37]">Gold</th>
                    <th className="py-2 pr-3 text-right text-[#716D65] dark:text-[#C5BFB4]">Silver</th>
                    <th className="py-2 pr-3 text-right text-[#C28A35] dark:text-[#E5AC4E]">Bronze</th>
                    <th className="py-2 px-2.5 text-right rounded-r-[8px]">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1B1A17]">
                  {medalTally.map((row, idx) => (
                    <tr key={row.dojo} className="hover:bg-[#F7F4ED]/70 dark:hover:bg-[#161512]">
                      <td className="py-2 px-2.5 font-mono-tabular text-[#A09A90] dark:text-[#787268]">{idx + 1}</td>
                      <td className="py-2 pr-3 font-semibold text-[#27251F] dark:text-[#F5F2EB] whitespace-nowrap">
                        {row.dojo}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono-tabular font-bold text-[#A7833D] dark:text-[#D4AF63]">
                        {row.gold}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono-tabular font-bold text-[#716D65] dark:text-[#A8A298]">
                        {row.silver}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono-tabular font-bold text-[#C28A35] dark:text-[#E5AC4E]">
                        {row.bronze}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono-tabular font-bold text-[#27251F] dark:text-[#F5F2EB]">
                        {row.total}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-[#716D65] dark:text-[#A8A298] pt-3">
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
                  { label: '1st · Gold', placeKey: 'gold', comp: podium.gold, color: 'text-[#8A692B] dark:text-[#DFBE76] border-[#B9954D]/45 bg-[#F5F0E5] dark:bg-[#1C1810]' },
                  { label: '2nd · Silver', placeKey: 'silver', comp: podium.silver, color: 'text-[#5A564E] dark:text-[#C5BFB4] border-[#D8D0C2] dark:border-[#302D28] bg-[#F1EDE4] dark:bg-[#0A0A0A]' },
                  { label: '3rd · Bronze', placeKey: 'bronze', comp: podium.bronze1, color: 'text-[#9C6C22] dark:text-[#EAB354] border-[#C28A35]/40 bg-[#FFFDF9] dark:bg-[#111111]' },
                  { label: '4th Place', placeKey: 'fourth', comp: podium.fourth ?? null, color: 'text-[#716D65] dark:text-[#A8A298] border-[#E8E2D8] dark:border-[#22201D] bg-[#FFFFFF] dark:bg-[#161616]' },
                ]
              : [
                  { label: '1st · Gold', placeKey: 'gold', comp: podium.gold, color: 'text-[#8A692B] dark:text-[#DFBE76] border-[#B9954D]/45 bg-[#F5F0E5] dark:bg-[#1C1810]' },
                  { label: '2nd · Silver', placeKey: 'silver', comp: podium.silver, color: 'text-[#5A564E] dark:text-[#C5BFB4] border-[#D8D0C2] dark:border-[#302D28] bg-[#F1EDE4] dark:bg-[#0A0A0A]' },
                  { label: '3rd · Bronze #1', placeKey: 'bronze', comp: podium.bronze1, color: 'text-[#9C6C22] dark:text-[#EAB354] border-[#C28A35]/40 bg-[#FFFDF9] dark:bg-[#111111]' },
                  { label: '3rd · Bronze #2', placeKey: 'bronze', comp: podium.bronze2, color: 'text-[#9C6C22] dark:text-[#EAB354] border-[#C28A35]/40 bg-[#FFFDF9] dark:bg-[#111111]' },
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
                className="rounded-[20px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_1px_4px_rgba(39,37,31,0.04)] print-card"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2
                        className={`text-[18px] md:text-[20px] font-bold print-text-dark ${
                          isKata ? 'text-[#27251F] dark:text-[#F5F2EB]' : 'text-[#27251F] dark:text-[#F5F2EB]'
                        }`}
                      >
                        {br.divisionName}
                      </h2>
                      {(br.isTeam || /\bteam\b/i.test(br.divisionName)) && (
                        <span className="px-2 py-0.5 rounded-[6px] bg-[#D4AF37]/15 border border-[#D4AF37]/45 text-[#8A692B] dark:text-[#D4AF37] text-[10px] font-extrabold uppercase font-mono-tabular">
                          {isKata ? 'TEAM KATA' : 'TEAM KUMITE'}
                          {br.teamSize ? ` · ${br.teamSize}P` : ''}
                        </span>
                      )}
                      {isKata && (
                        <span className="px-2 py-0.5 rounded-[6px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#D8D0C2] dark:border-[#302D28] text-[#8A692B] dark:text-[#DFBE76] text-[10px] font-bold uppercase font-mono-tabular">
                          {kataMode === 'pool'
                            ? 'Category Pool (Main)'
                            : kataMode === 'flags'
                              ? '1v1 Flowchart · Flags'
                              : '1v1 Flowchart · Points'}
                        </span>
                      )}
                    </div>
                    <div className="text-[12px] text-[#716D65] dark:text-[#A8A298] print-text-muted mt-0.5 font-mono-tabular">
                      {isKata
                        ? isKataPoolMode
                          ? `${br.isTeam ? 'Team Kata Pool' : 'Kata Pool'} · ${rankedPoolEntries.length} / ${poolRoster.length || br.athleteCount} ${br.isTeam ? 'teams' : 'competitors'} scored`
                          : `${br.isTeam ? 'Team Kata 1v1' : 'Kata 1v1'} · ${br.athleteCount} ${br.isTeam ? 'teams' : 'athletes'} · ${br.boutCount} bouts`
                        : `${br.isTeam ? 'Team Kumite' : 'Kumite'} · ${br.athleteCount} ${br.isTeam ? 'teams' : 'athletes'} · ${br.boutCount} bouts`}
                    </div>
                  </div>

                  <div className="flex items-center gap-2.5 flex-wrap">
                    {br.champion && (
                      <div className="flex items-center gap-1.5 text-xs font-bold text-[#8A692B] dark:text-[#DFBE76] print-text-dark mr-1">
                        <Trophy className="w-4 h-4 text-[#B9954D] dark:text-[#D9B76E] shrink-0" aria-hidden="true" />
                        <span>
                          {isKataPoolMode ? 'Leader' : 'Champion'}: {br.champion.name} (
                          {br.champion.dojo})
                        </span>
                      </div>
                    )}

                    {isKataPoolMode && (
                      <button
                        type="button"
                        onClick={() => setKataPoolTarget({ bracketId: br.id })}
                        className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Score Competitors (Big Screen)
                      </button>
                    )}

                    {br.tatami && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-[#4776AD]/10 border border-[#4776AD]/30 text-[#4776AD] dark:text-[#75ACE8] text-[10px] font-bold uppercase font-mono-tabular">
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
                          className="no-print px-2.5 py-1 text-[11px] font-semibold bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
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
                        className={`no-print inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold border rounded-[8px] transition-colors whitespace-nowrap ${
                          connectBracketId === br.id
                            ? 'text-white bg-[#B9954D] hover:bg-[#A7833D] border-[#B9954D]'
                            : 'text-[#2861CE] dark:text-[#6CA2FF] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] border-[#D8D0C2] dark:border-[#302D28]'
                        }`}
                      >
                        <Link2 className="w-3 h-3" aria-hidden="true" />
                        {connectBracketId === br.id
                          ? 'Done Connecting'
                          : 'Connect Players'}
                        {connectBracketId !== br.id &&
                          (isSessionLockUnlocked ? (
                            <Unlock className="w-3 h-3 text-[#32835C] dark:text-[#4BC489]" aria-hidden="true" />
                          ) : (
                            <Lock className="w-3 h-3 text-[#C28A35] dark:text-[#E5AC4E]" aria-hidden="true" />
                          ))}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setPodiumEditBracket(br)}
                      className="no-print inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] transition-colors whitespace-nowrap"
                    >
                      <Lock className="w-3 h-3 text-[#B9954D] dark:text-[#D9B76E]" aria-hidden="true" />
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
                        className={`rounded-[12px] border px-3 py-2.5 print-card flex items-start justify-between gap-2 ${slot.color}`}
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] font-bold print-text-dark">{slot.label}</div>
                          <div className="text-xs font-bold text-[#27251F] dark:text-[#F5F2EB] print-text-dark truncate mt-0.5">
                            {slot.comp ? slot.comp.name : 'Pending'}
                          </div>
                          <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] print-text-muted truncate">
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
                            className="no-print p-1 rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#B9954D] hover:text-white text-[#B9954D] dark:text-[#D9B76E] border border-[#E8E2D8] dark:border-[#22201D] transition-colors shrink-0"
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
                    <div className="rounded-[14px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] overflow-hidden">
                      <div className="px-4 py-3 bg-[#F7F4ED] dark:bg-[#000000] border-b border-[#E8E2D8] dark:border-[#22201D] flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-xs font-bold uppercase tracking-wider text-[#8A692B] dark:text-[#DFBE76]">
                              Category Pool Leaderboard &amp; Roster
                            </h3>
                            {poolAnalysis.hasUnresolvedTies && (
                              <span className="px-2 py-0.5 rounded-[6px] bg-[#C28A35]/15 border border-[#C28A35]/40 text-[#9C6C22] dark:text-[#EAB354] text-[10px] font-bold uppercase">
                                Tie-Break · Round 2 Needed
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#716D65] dark:text-[#A8A298] mt-0.5">
                            Click any competitor to open the Big-Screen Scorer on that athlete. Top 4 update automatically with WKF tie-breakers.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setKataPoolTarget({ bracketId: br.id })}
                          className="no-print inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#8A692B] dark:text-[#DFBE76] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
                        >
                          <Medal className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" />
                          {pendingPoolRoster.length > 0
                            ? `Score Next Pending (${pendingPoolRoster[0].name})`
                            : 'Open Pool Scorer'}
                        </button>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-left text-[#27251F] dark:text-[#F5F2EB] font-semibold border-b border-[#E8E2D8] dark:border-[#262A33] bg-[#F7F4ED] dark:bg-[#14161B]">
                              <th className="py-2.5 px-4 w-16">Rank</th>
                              <th className="py-2.5 px-3">Competitor</th>
                              <th className="py-2.5 px-3">Dojo</th>
                              <th className="py-2.5 px-3">J1 – J5 Scores</th>
                              <th className="py-2.5 px-3 text-right text-[#8A692B] dark:text-[#D4AF37]">Trimmed Total</th>
                              <th className="py-2.5 px-4 text-right no-print">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1B1A17]">
                            {rankedPoolEntries.map((entry, idx) => {
                              const info = poolAnalysis.byAthleteId[entry.athleteId];
                              const rankNum = info?.rank ?? idx + 1;
                              const rankBadgeCls =
                                rankNum === 1
                                  ? 'bg-[#B9954D] text-white'
                                  : rankNum === 2
                                    ? 'bg-[#716D65] text-white'
                                    : rankNum === 3
                                      ? 'bg-[#C28A35] text-white'
                                      : rankNum === 4
                                        ? 'bg-[#27251F] dark:bg-[#B9954D] dark:text-[#0A0A0A] text-white'
                                        : 'bg-[#F1EDE4] dark:bg-[#0A0A0A] text-[#716D65] dark:text-[#A8A298] border border-[#D8D0C2] dark:border-[#302D28]';
                              return (
                                <tr
                                  key={entry.athleteId}
                                  className={`h-12 ${
                                    info?.isUnresolvedTie
                                      ? 'bg-[#C28A35]/10 dark:bg-[#2A2012]'
                                      : rankNum <= 4
                                        ? 'bg-[#F5F0E5]/55 dark:bg-[#1B1810]/70'
                                        : 'hover:bg-[#F7F4ED]/60 dark:hover:bg-[#1C1F26]'
                                  }`}
                                >
                                  <td className="py-2.5 px-4">
                                    <span
                                      className={`inline-flex items-center justify-center w-6 h-6 rounded-[6px] text-[11px] font-bold font-mono-tabular ${rankBadgeCls}`}
                                    >
                                      #{rankNum}
                                    </span>
                                  </td>
                                  <td className="py-2.5 px-3 font-bold text-[#27251F] dark:text-[#F5F2EB] whitespace-nowrap">
                                    <div className="flex items-center gap-2">
                                      <span>{entry.name}</span>
                                      {info?.isUnresolvedTie && (
                                        <span className="px-1.5 py-0.5 rounded-[6px] bg-[#C28A35]/15 border border-[#C28A35]/40 text-[#9C6C22] dark:text-[#EAB354] text-[9px] font-bold uppercase">
                                          TIED · R2 Needed
                                        </span>
                                      )}
                                      {!info?.isUnresolvedTie && info?.tieBreakReason && (
                                        <span className="px-1.5 py-0.5 rounded-[6px] bg-[#32835C]/12 border border-[#32835C]/35 text-[#32835C] dark:text-[#4BC489] text-[9px] font-bold">
                                          TB: {info.tieBreakReason}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="py-2.5 px-3 text-[#716D65] dark:text-[#A8A298] whitespace-nowrap">
                                    {entry.dojo || '—'}
                                  </td>
                                  <td className="py-2.5 px-3 text-[#716D65] dark:text-[#A8A298] font-mono-tabular whitespace-nowrap">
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
                                      <div className="text-[10px] text-[#8A692B] dark:text-[#DFBE76] mt-0.5">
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
                                  <td className="py-2.5 px-3 text-right font-bold font-mono-tabular text-[#8A692B] dark:text-[#DFBE76] whitespace-nowrap">
                                    <div>{entry.totalScore.toFixed(1)}</div>
                                    {info?.hasRound2 && typeof entry.round2TotalScore === 'number' && (
                                      <div className="text-[10px] text-[#B9954D] dark:text-[#D9B76E]">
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
                                      className="p-1 text-[#B9954D] dark:text-[#D9B76E] hover:text-[#A7833D] mr-1.5 align-middle"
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
                                      className="px-2.5 py-1 text-[11px] font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] transition-colors"
                                    >
                                      Edit Score
                                    </button>
                                  </td>
                                </tr>
                              );
                            })}

                            {pendingPoolRoster.map((comp) => (
                              <tr key={comp.id} className="h-12 hover:bg-[#F7F4ED]/60 dark:hover:bg-[#1C1F26]">
                                <td className="py-2.5 px-4">
                                  <span className="px-2 py-0.5 rounded-[6px] bg-[#F1EDE4] dark:bg-[#0A0A0A] text-[#716D65] dark:text-[#A8A298] text-[10px] font-semibold">
                                    Wait
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 font-semibold text-[#27251F] dark:text-[#F5F2EB] whitespace-nowrap">
                                  {comp.name}
                                </td>
                                <td className="py-2.5 px-3 text-[#716D65] dark:text-[#A8A298] whitespace-nowrap">
                                  {comp.dojo || '—'}
                                </td>
                                <td className="py-2.5 px-3 text-[#A09A90] dark:text-[#787268] font-mono-tabular">
                                  Pending judge scores
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono-tabular text-[#A09A90] dark:text-[#787268]">
                                  —
                                </td>
                                <td className="py-2.5 px-4 text-right no-print whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      announcePlayerName(comp.name, comp.dojo, br.tatami)
                                    }
                                    title={`Call out ${comp.name} (Indian Voice)`}
                                    className="p-1 text-[#B9954D] dark:text-[#D9B76E] hover:text-[#A7833D] mr-1.5 align-middle"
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
                                    className="px-2.5 py-1 text-[11px] font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[8px] transition-colors"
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

                    <div className="no-print flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-[10px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] text-[11px] text-[#716D65] dark:text-[#A8A298]">
                      <span>
                        1v1 elimination flowchart bouts ({br.boutCount} bouts) are sidelined while Category Pool (Top 4) is active.
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void onSetBracketKataMode(br.id, 'points')}
                          className="text-[#2861CE] dark:text-[#6CA2FF] hover:text-[#1D4ED8] dark:hover:text-[#93B8FF] font-semibold underline underline-offset-2"
                        >
                          Switch to 1v1 Flowchart (Points)
                        </button>
                        <span>·</span>
                        <button
                          type="button"
                          onClick={() => void onSetBracketKataMode(br.id, 'flags')}
                          className="text-[#C83E35] dark:text-[#F26B61] hover:text-[#A9322A] font-semibold underline underline-offset-2"
                        >
                          Switch to 1v1 Flowchart (Flags)
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {isKata && !isKataPoolMode && showTop4Kata && (
                  <div className="mt-4 rounded-[14px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] p-4">
                    <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
                      <h3 className="text-xs font-bold text-[#8A692B] dark:text-[#DFBE76]">
                        Top 4 Kata Leaderboard
                      </h3>
                      <span className="text-[11px] text-[#716D65] dark:text-[#A8A298] font-mono-tabular">
                        Ranked by highest trimmed 5-judge score
                      </span>
                    </div>

                    {(() => {
                      const top4 = getTop4KataScores(br);
                      if (top4.length === 0) {
                        return (
                          <p className="text-xs text-[#716D65] dark:text-[#A8A298] pt-3">
                            No Kata scores recorded yet in this division.
                          </p>
                        );
                      }
                      const rankLabels = ['1st', '2nd', '3rd', '4th'];
                      const rankColors = [
                        'text-[#A7833D] dark:text-[#D4AF63]',
                        'text-[#5A564E] dark:text-[#C5BFB4]',
                        'text-[#C28A35] dark:text-[#E5AC4E]',
                        'text-[#716D65] dark:text-[#A8A298]',
                      ];
                      return (
                        <div className="overflow-x-auto mt-2">
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="text-left text-[#27251F] dark:text-[#F5F2EB] font-semibold bg-[#F7F4ED] dark:bg-[#14161B] border-b border-[#E8E2D8] dark:border-[#262A33]">
                                <th className="py-2 px-2.5">Place</th>
                                <th className="py-2 pr-3">Athlete</th>
                                <th className="py-2 pr-3">Dojo</th>
                                <th className="py-2 pr-3">Round · Bout</th>
                                <th className="py-2 pr-3">J1–J5</th>
                                <th className="py-2 px-2.5 text-right text-[#8A692B] dark:text-[#D4AF37]">Total</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1B1A17]">
                              {top4.map((entry, idx) => (
                                <tr key={entry.athleteId}>
                                  <td className={`py-2 pr-3 font-bold font-mono-tabular ${rankColors[idx]}`}>
                                    {rankLabels[idx]}
                                  </td>
                                  <td className="py-2 pr-3 font-semibold text-[#27251F] dark:text-[#F5F2EB] whitespace-nowrap">
                                    {entry.name}
                                  </td>
                                  <td className="py-2 pr-3 text-[#716D65] dark:text-[#A8A298] whitespace-nowrap">
                                    {entry.dojo}
                                  </td>
                                  <td className="py-2 pr-3 text-[#716D65] dark:text-[#A8A298] font-mono-tabular whitespace-nowrap">
                                    {entry.roundLabel} · Bout {entry.boutNumber}
                                  </td>
                                  <td className="py-2 pr-3 text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular whitespace-nowrap">
                                    {entry.judgeScores
                                      .map((v) => (v !== null && v !== undefined ? v.toFixed(1) : '—'))
                                      .join(' / ')}
                                  </td>
                                  <td className="py-2 text-right font-bold font-mono-tabular text-[#8A692B] dark:text-[#DFBE76] whitespace-nowrap">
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
                    .map((a) => ({
                      id: a.id,
                      name: a.name,
                      dojo: a.dojo,
                      isTeam: a.isTeam,
                      teamMembers: a.teamMembers,
                    }));
                  const unplacedDivisionAthletes = divisionAthletesList.filter(
                    (c) => !placedIds.has(c.id),
                  );
                  const allTournamentAthletes: BoutCompetitor[] = athletes
                    .map((a) => ({
                      id: a.id,
                      name: a.name,
                      dojo: a.dojo,
                      isTeam: a.isTeam,
                      teamMembers: a.teamMembers,
                    }))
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
                        <div className="mt-4 rounded-[14px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#B9954D]/45 p-4 space-y-3 no-print">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="text-xs text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-2 flex-wrap">
                              <Unlock className="w-4 h-4 text-[#32835C] dark:text-[#4BC489] shrink-0" />
                              {activeSourceForThisBracket ? (
                                <span>
                                  Connecting{' '}
                                  <strong className="text-[#8A692B] dark:text-[#DFBE76]">
                                    {activeSourceForThisBracket.competitor.name}
                                  </strong>{' '}
                                  — click any <strong>AKA</strong>, <strong>AO</strong>, or{' '}
                                  <strong>BYE</strong> slot in the flowchart below to place them.
                                </span>
                              ) : activeTargetForThisBracket ? (
                                <span>
                                  Target{' '}
                                  <strong className="text-[#2861CE] dark:text-[#6CA2FF]">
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
                                  className="px-2 py-0.5 text-[11px] font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[6px]"
                                >
                                  Clear Selection
                                </button>
                              )}
                            </div>

                            <div className="flex items-center gap-2 flex-wrap">
                              <div className="inline-flex items-center p-0.5 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] text-[11px]">
                                <button
                                  type="button"
                                  onClick={() => setConnectActionMode('place')}
                                  className={`px-2.5 py-1 rounded-[8px] font-semibold transition-colors ${
                                    connectActionMode === 'place'
                                      ? 'bg-[#2861CE] text-white'
                                      : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                                  }`}
                                >
                                  Connect / Copy
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConnectActionMode('move')}
                                  className={`px-2.5 py-1 rounded-[8px] font-semibold transition-colors ${
                                    connectActionMode === 'move'
                                      ? 'bg-[#B9954D] text-white'
                                      : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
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
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-white bg-[#2861CE] hover:bg-[#1D4ED8] disabled:opacity-50 rounded-[8px] transition-colors"
                                >
                                  <Sparkles className="w-3.5 h-3.5" />
                                  Auto-Fill Gaps ({Math.min(unplacedDivisionAthletes.length, openGapCount)})
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="pt-2 border-t border-[#E8E2D8] dark:border-[#22201D] flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] font-semibold text-[#716D65] dark:text-[#A8A298] mr-1">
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
                                      className={`px-2.5 py-1 rounded-[8px] border text-xs font-semibold transition-colors ${
                                        isPicked
                                          ? 'bg-[#B9954D] text-white border-[#B9954D]'
                                          : 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] border-[#D8D0C2] dark:border-[#302D28] hover:border-[#B9954D]'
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
                                <span className="text-[11px] text-[#A09A90] dark:text-[#787268]">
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
                              className="px-2.5 py-1.5 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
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
                            <div key={rIdx} className="flex flex-col min-w-[228px]">
                              <div className="text-xs font-semibold text-[#716D65] dark:text-[#A8A298] print-text-muted mb-4 text-center uppercase tracking-wider">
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
                                             bout.isThirdPlace ? 'text-[#C28A35] dark:text-[#E5AC4E]' : 'text-[#8A692B] dark:text-[#DFBE76]'
                                           }`}
                                         >
                                           {bout.isThirdPlace
                                             ? '3rd / 4th Place Match (Bronze)'
                                             : 'Championship Final (1st / 2nd)'}
                                         </div>
                                       )}
                                       <div className="flex flex-col gap-1.5 w-[228px]">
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
                                           className={`px-3 py-2 rounded-[10px] border border-l-[3px] border-l-[#C83E35] transition-all print-slot-aka shadow-[0_1px_2px_rgba(39,37,31,0.03)] ${
                                             isConnectMode ? 'cursor-pointer' : ''
                                           } ${
                                             isAkaSource
                                               ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] ring-2 ring-[#B9954D]/50'
                                               : isAkaPendingTarget
                                                 ? 'bg-[#2861CE]/8 border-[#2861CE] border-dashed ring-2 ring-[#2861CE]/40'
                                                 : isConnectMode && activeSourceForThisBracket
                                                   ? 'bg-[#FFFFFF] dark:bg-[#161616] border-[#B9954D]/60 border-dashed hover:border-[#B9954D]'
                                                   : winnerIsAka
                                                     ? 'bg-[#FFFFFF] dark:bg-[#161616] border-[#B9954D] ring-1 ring-[#B9954D]/35 print-winner-slot'
                                                     : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D]'
                                           }`}
                                         >
                                           <div className="flex items-center justify-between gap-2">
                                             <span className="text-xs font-bold text-[#27251F] dark:text-[#F5F2EB] print-text-dark truncate">
                                               {bout.aka
                                                 ? bout.aka.name
                                                 : isConnectMode
                                                   ? '+ Connect AKA'
                                                   : 'TBD'}
                                             </span>
                                             <span className="text-[11px] font-mono-tabular font-bold text-[#8A692B] dark:text-[#DFBE76] print-text-dark shrink-0">
                                               {bout.status === 'completed' && !bout.isBye
                                                 ? isKata
                                                   ? bout.kataScores?.aka.totalScore.toFixed(1) ?? ''
                                                   : bout.akaScore
                                                 : ''}
                                             </span>
                                           </div>
                                           <div className="flex items-center justify-between gap-2 mt-0.5">
                                             <span className="text-[11px] text-[#716D65] dark:text-[#A8A298] print-text-muted truncate">
                                               {bout.aka?.teamMembers && bout.aka.teamMembers.length > 0
                                                  ? `${bout.aka.dojo} · ${bout.aka.teamMembers.length} athletes`
                                                  : bout.aka?.dojo || (isConnectMode && !bout.aka ? 'Click to assign' : '')}
                                             </span>
                                             {winnerIsAka && (
                                               <span className="inline-flex items-center gap-1 shrink-0">
                                                 {isKikenWin && (
                                                   <span className="px-1 py-0.5 rounded bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/50 text-[9px] font-bold text-[#8A692B] dark:text-[#DFBE76] print-text-dark uppercase">
                                                     KIKEN
                                                   </span>
                                                 )}
                                                 {isShikkakuWin && (
                                                   <span className="px-1 py-0.5 rounded bg-[#C83E35]/10 border border-[#C83E35]/40 text-[9px] font-bold text-[#C83E35] dark:text-[#F26B61] print-text-dark uppercase">
                                                     SHIKKAKU
                                                   </span>
                                                 )}
                                                 <span className="text-[10px] font-bold text-[#B9954D] dark:text-[#D9B76E] print-text-dark">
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
                                           className={`px-3 py-2 rounded-[10px] border border-l-[3px] transition-all print-slot-ao shadow-[0_1px_2px_rgba(39,37,31,0.03)] ${
                                             bout.isBye ? 'border-l-[#D8D0C2]' : 'border-l-[#2861CE]'
                                           } ${
                                             isConnectMode ? 'cursor-pointer' : ''
                                           } ${
                                             isAoSource
                                               ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] ring-2 ring-[#B9954D]/50'
                                               : isAoPendingTarget
                                                 ? 'bg-[#2861CE]/8 border-[#2861CE] border-dashed ring-2 ring-[#2861CE]/40'
                                                 : isConnectMode && activeSourceForThisBracket
                                                   ? 'bg-[#FFFFFF] dark:bg-[#161616] border-[#B9954D]/60 border-dashed hover:border-[#B9954D]'
                                                   : winnerIsAo
                                                     ? 'bg-[#FFFFFF] dark:bg-[#161616] border-[#B9954D] ring-1 ring-[#B9954D]/35 print-winner-slot'
                                                     : bout.isBye
                                                       ? 'bg-[#F7F4ED] dark:bg-[#000000] border-[#E8E2D8] dark:border-[#22201D]'
                                                       : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D]'
                                           }`}
                                         >
                                           <div className="flex items-center justify-between gap-2">
                                             <span
                                               className={`text-xs font-bold truncate ${
                                                 bout.isBye && !isConnectMode
                                                   ? 'text-[#A09A90] dark:text-[#787268] italic'
                                                   : 'text-[#27251F] dark:text-[#F5F2EB] print-text-dark'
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
                                             <span className="text-[11px] font-mono-tabular font-bold text-[#8A692B] dark:text-[#DFBE76] print-text-dark shrink-0">
                                               {bout.status === 'completed' && !bout.isBye
                                                 ? isKata
                                                   ? bout.kataScores?.ao.totalScore.toFixed(1) ?? ''
                                                   : bout.aoScore
                                                 : ''}
                                             </span>
                                           </div>
                                           <div className="flex items-center justify-between gap-2 mt-0.5">
                                             <span className="text-[11px] text-[#716D65] dark:text-[#A8A298] print-text-muted truncate">
                                               {bout.isBye
                                                 ? isConnectMode
                                                   ? 'Click to fill match'
                                                   : 'Auto-advance'
                                                 : bout.ao?.teamMembers && bout.ao.teamMembers.length > 0
                                                    ? `${bout.ao.dojo} · ${bout.ao.teamMembers.length} athletes`
                                                    : bout.ao?.dojo || (isConnectMode && !bout.ao ? 'Click to assign' : '')}
                                             </span>
                                             {winnerIsAo && (
                                               <span className="inline-flex items-center gap-1 shrink-0">
                                                 {isKikenWin && (
                                                   <span className="px-1 py-0.5 rounded bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/50 text-[9px] font-bold text-[#8A692B] dark:text-[#DFBE76] print-text-dark uppercase">
                                                     KIKEN
                                                   </span>
                                                 )}
                                                 {isShikkakuWin && (
                                                   <span className="px-1 py-0.5 rounded bg-[#C83E35]/10 border border-[#C83E35]/40 text-[#C83E35] dark:text-[#F26B61] text-[9px] font-bold print-text-dark uppercase">
                                                     SHIKKAKU
                                                   </span>
                                                 )}
                                                 <span className="text-[10px] font-bold text-[#B9954D] dark:text-[#D9B76E] print-text-dark">
                                                   WIN
                                                 </span>
                                               </span>
                                             )}
                                           </div>
                                         </div>
                                       </div>

                                       {/* BOUT ACTION FOOTER */}
                                       <div className="mt-1.5 flex items-center justify-between gap-1 px-0.5 no-print w-[228px]">
                                         {bout.isBye ? (
                                           <span className="flex-1 min-w-0 text-[11px] text-[#A09A90] dark:text-[#787268] font-mono-tabular truncate">
                                             Bout {bout.number} · BYE
                                           </span>
                                         ) : isPlayable ? (
                                           <button
                                             type="button"
                                             onClick={() => onOpenBout(bout.id)}
                                             className="flex-1 min-w-0 py-1 px-2 text-[11px] font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[8px] transition-colors font-mono-tabular truncate"
                                           >
                                             Bout {bout.number} ·{' '}
                                             {isKata
                                               ? kataMode === 'flags'
                                                 ? 'Judge Kata (Flags)'
                                                 : 'Judge Kata'
                                               : 'Scoreboard'}
                                           </button>
                                         ) : bout.winner ? (
                                           <div className="flex-1 min-w-0 flex items-center justify-between text-[11px] text-[#716D65] dark:text-[#A8A298]">
                                             <span
                                               className={`font-mono-tabular truncate ${
                                                 isKikenWin ? 'text-[#9C6C22] dark:text-[#EAB354] font-bold' : ''
                                               }`}
                                             >
                                               Bout {bout.number} · {bout.winReason || 'Completed'}
                                             </span>
                                            {resettable && (
                                              <button
                                                type="button"
                                                onClick={() => setResetTargetBout(bout)}
                                                title="Reset bout result"
                                                className="inline-flex items-center gap-0.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#C83E35] transition-colors shrink-0 ml-1"
                                              >
                                                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                                                Reset
                                              </button>
                                            )}
                                          </div>
                                        ) : (
                                          <span className="flex-1 min-w-0 text-[11px] text-[#A09A90] dark:text-[#787268] font-mono-tabular truncate">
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
                                              className="inline-flex items-center justify-center p-1 text-[#8A692B] dark:text-[#DFBE76] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] rounded-[6px] transition-colors shrink-0"
                                            >
                                              <Volume2 className="w-3 h-3" aria-hidden="true" />
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => onProjectBout(bout, br)}
                                              title="Display on Connected Arena TV"
                                              aria-label={`Project Bout ${bout.number} to Arena Display`}
                                              className="inline-flex items-center justify-center p-1 text-[#2861CE] dark:text-[#6CA2FF] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] border border-[#D8D0C2] dark:border-[#302D28] rounded-[6px] transition-colors shrink-0"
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
                                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[6px] transition-colors shrink-0"
                                        >
                                          <Pencil className="w-3 h-3 text-[#B9954D] dark:text-[#D9B76E]" aria-hidden="true" />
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
                                              ? 'bg-[#B9954D]'
                                              : 'bg-[#D8D0C2]'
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
                        <div className="rounded-[16px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/45 p-5 text-center print-card">
                          <Trophy className="w-8 h-8 text-[#B9954D] dark:text-[#D9B76E] mx-auto mb-2" aria-hidden="true" />
                          <div className="text-xs font-bold text-[#8A692B] dark:text-[#DFBE76] print-text-dark">
                            Division Champion
                          </div>
                          <div className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB] print-text-dark mt-1">
                            {br.champion.name}
                          </div>
                          <div className="text-xs text-[#716D65] dark:text-[#A8A298] print-text-muted mt-0.5">
                            {br.champion.dojo}
                          </div>
                        </div>
                      </div>
                    )}
                      </div>
                    </div>

                    {/* WKF REPECHAGE A & B POOLS (SHOWN WHEN ENABLED) */}
                    {(() => {
                      const appCfg = loadAppSettings();
                      const overrideVal =
                        appCfg.categoryRepechageOverrides?.[br.divisionName];
                      const effectiveRepechage =
                        typeof overrideVal === 'boolean'
                          ? overrideVal
                          : typeof br.repechageEnabled === 'boolean'
                            ? br.repechageEnabled
                            : appCfg.repechageEnabled;
                      const rep = computeRepechagePools(
                        { ...br, repechageEnabled: effectiveRepechage },
                        effectiveRepechage,
                      );
                      if (!rep.enabled || br.rounds.length < 2) return null;

                      const renderPool = (pool: typeof rep.poolA) => (
                        <div className="rounded-[12px] bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-4 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold uppercase tracking-wider text-[#27251F] dark:text-[#F3F4F6]">
                              Repechage Pool {pool.side} (Bronze {pool.side === 'A' ? '1' : '2'})
                            </span>
                            {pool.finalist ? (
                              <span className="text-[11px] text-[#716D65] dark:text-[#9CA3AF] truncate">
                                Lost to {pool.finalist.name}
                              </span>
                            ) : (
                              <span className="text-[11px] text-[#A09A90] dark:text-[#6B7280]">
                                Awaiting Finalist {pool.side}
                              </span>
                            )}
                          </div>

                          {pool.losersInOrder.length === 0 ? (
                            <p className="text-xs text-[#716D65] dark:text-[#9CA3AF]">
                              Competitors defeated by Finalist {pool.side} will appear here automatically in round order.
                            </p>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              {pool.losersInOrder.map((entry, idx) => (
                                <div
                                  key={`${pool.side}-${entry.competitor.id}-${entry.boutNumber}`}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[8px] bg-[#FFFFFF] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] text-xs"
                                >
                                  <span className="text-[10px] font-semibold text-[#B9954D] dark:text-[#D4AF37] tabular-nums">
                                    {entry.roundLabel}
                                  </span>
                                  <span className="font-semibold text-[#27251F] dark:text-[#F3F4F6]">
                                    {entry.competitor.name}
                                  </span>
                                  {idx < pool.losersInOrder.length - 1 && (
                                    <span className="text-[#9CA3AF] ml-1" aria-hidden="true">
                                      →
                                    </span>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}

                          {pool.bronzeMatch && pool.bronzeMatch.aka && pool.bronzeMatch.ao && (
                            <div className="pt-2 border-t border-[#E8E2D8] dark:border-[#262A33] text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
                              Bronze Match {pool.side}:{' '}
                              <span className="font-semibold text-[#27251F] dark:text-[#F3F4F6]">
                                {pool.bronzeMatch.aka.name}
                              </span>{' '}
                              vs{' '}
                              <span className="font-semibold text-[#27251F] dark:text-[#F3F4F6]">
                                {pool.bronzeMatch.ao.name}
                              </span>
                            </div>
                          )}
                        </div>
                      );

                      return (
                        <div className="mt-5 pt-4 border-t border-[#E8E2D8] dark:border-[#262A33] space-y-3">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#B9954D] dark:text-[#D4AF37]">
                              WKF Repechage (2 Bronze Medals)
                            </span>
                            <span className="text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
                              Pool A &amp; Pool B winners feed Final · Repechage A &amp; B award Bronze 1 &amp; 2
                            </span>
                          </div>
                          <div className="grid md:grid-cols-2 gap-3">
                            {renderPool(rep.poolA)}
                            {renderPool(rep.poolB)}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                  );
                })()}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-12 text-center shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <h2 className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB]">
            {brackets.length === 0
              ? 'No brackets generated yet'
              : 'No brackets match this discipline filter'}
          </h2>
          <p className="text-sm text-[#716D65] dark:text-[#A8A298] mt-1 max-w-md mx-auto">
            {brackets.length === 0
              ? 'Ensure at least 2 athletes belong to a Kata or Kumite division, then click Generate Brackets.'
              : 'Switch the discipline filter above to view your active tournament trees.'}
          </p>
          {brackets.length === 0 && (
            <button
              type="button"
              onClick={handleGenerate}
              disabled={generating}
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors"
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
