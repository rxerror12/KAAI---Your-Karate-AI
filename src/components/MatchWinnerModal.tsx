import { useEffect } from 'react';
import { Award, CheckCircle2, GitBranch, Play, Trophy, X } from 'lucide-react';
import type { BoutSide } from '../types';

export interface WinnerAnnouncementData {
  discipline: 'kumite' | 'kata';
  divisionName: string;
  roundLabel: string;
  boutNumber?: number;
  winnerName: string;
  winnerDojo?: string;
  winnerSide?: BoutSide | null;
  winReason: string;
  scoreSummary?: string;
  isChampionshipFinal?: boolean;
  advancedToLabel?: string;
  nextPendingBoutId?: string | null;
  nextPendingLabel?: string | null;
}

interface MatchWinnerModalProps {
  winner: WinnerAnnouncementData | null;
  onLoadNextBout?: (boutId: string) => void;
  onViewBrackets?: () => void;
  onClose: () => void;
}

export function MatchWinnerModal({
  winner,
  onLoadNextBout,
  onViewBrackets,
  onClose,
}: MatchWinnerModalProps) {
  useEffect(() => {
    if (!winner) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [winner, onClose]);

  if (!winner) return null;

  const isAka = winner.winnerSide === 'aka';
  const isAo = winner.winnerSide === 'ao';

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#27251F]/45 dark:bg-black/80 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="match-winner-modal-title"
        className={`w-full max-w-lg rounded-[20px] border-2 bg-[#FFFFFF] dark:bg-[#161616] p-6 shadow-[0_24px_64px_rgba(39,37,31,0.18)] transition-all ${
          isAka
            ? 'border-[#C83E35]'
            : isAo
              ? 'border-[#2861CE]'
              : 'border-[#B9954D]'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] text-[11px] font-extrabold uppercase tracking-wider ${
                winner.isChampionshipFinal
                  ? 'bg-[#B9954D] text-white'
                  : 'bg-[#32835C]/12 border border-[#32835C]/30 text-[#32835C] dark:text-[#4BC489]'
              }`}
            >
              <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
              {winner.isChampionshipFinal ? 'Division Champion' : 'Match Complete'}
            </span>
            <span className="text-xs font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
              {winner.discipline === 'kumite' ? 'Kumite' : 'Kata'}
              {winner.boutNumber ? ` · Bout #${winner.boutNumber}` : ''}
              {winner.roundLabel ? ` · ${winner.roundLabel}` : ''}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close winner popup"
            className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] rounded-[8px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="text-xs font-semibold text-[#716D65] dark:text-[#A8A298] mt-2 truncate">
          {winner.divisionName}
        </div>

        <div
          className={`mt-4 rounded-[16px] border p-5 text-center ${
            isAka
              ? 'bg-[#C83E35]/6 border-[#C83E35]/30'
              : isAo
                ? 'bg-[#2861CE]/6 border-[#2861CE]/30'
                : 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D]/45'
          }`}
        >
          <div className="flex items-center justify-center gap-2 mb-2.5">
            {isAka && (
              <span className="px-2.5 py-0.5 rounded-[8px] bg-[#C83E35] text-white text-[11px] font-extrabold uppercase tracking-wider font-mono-tabular">
                AKA · Red Winner
              </span>
            )}
            {isAo && (
              <span className="px-2.5 py-0.5 rounded-[8px] bg-[#2861CE] text-white text-[11px] font-extrabold uppercase tracking-wider font-mono-tabular">
                AO · Blue Winner
              </span>
            )}
            {!isAka && !isAo && (
              <span className="px-2.5 py-0.5 rounded-[8px] bg-[#B9954D] text-white text-[11px] font-extrabold uppercase tracking-wider font-mono-tabular">
                1st Place · Gold
              </span>
            )}
          </div>

          <h2
            id="match-winner-modal-title"
            className="text-2xl sm:text-3xl font-black text-[#27251F] dark:text-[#F5F2EB] tracking-tight"
          >
            {winner.winnerName}
          </h2>
          {winner.winnerDojo && (
            <div className="text-sm font-medium text-[#716D65] dark:text-[#A8A298] mt-0.5">
              {winner.winnerDojo}
            </div>
          )}

          <div className="mt-4 pt-3 border-t border-[#E8E2D8] dark:border-[#22201D] flex flex-wrap items-center justify-center gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] text-[#A7833D] dark:text-[#D4AF63] font-bold">
              <Award className="w-3.5 h-3.5" aria-hidden="true" />
              {winner.winReason}
            </span>
            {winner.scoreSummary && (
              <span className="px-3 py-1 rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular font-extrabold">
                {winner.scoreSummary}
              </span>
            )}
          </div>
        </div>

        <div className="mt-4 rounded-[12px] bg-[#32835C]/10 border border-[#32835C]/25 px-4 py-3 flex items-center gap-2.5 text-xs text-[#32835C] dark:text-[#4BC489]">
          <CheckCircle2 className="w-4 h-4 text-[#32835C] dark:text-[#4BC489] shrink-0" aria-hidden="true" />
          <span className="font-semibold">
            {winner.advancedToLabel || 'Brackets & standings automatically updated.'}
          </span>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5">
          {onViewBrackets && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onViewBrackets();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
            >
              <GitBranch className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" aria-hidden="true" />
              View Updated Brackets
            </button>
          )}
          {winner.nextPendingBoutId && onLoadNextBout && (
            <button
              type="button"
              onClick={() => {
                const nextId = winner.nextPendingBoutId!;
                onClose();
                onLoadNextBout(nextId);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-extrabold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              {winner.nextPendingLabel ? `Next: ${winner.nextPendingLabel}` : 'Next Pending Bout'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-bold text-white bg-[#27251F] dark:bg-[#B9954D] dark:text-[#0A0A0A] hover:bg-[#3A372F] dark:hover:bg-[#C9A45A] rounded-[10px] transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
