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
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="match-winner-modal-title"
        className={`w-full max-w-lg rounded-2xl border-2 bg-[#0E1525] p-6 shadow-2xl transition-all ${
          isAka
            ? 'border-red-500/80'
            : isAo
              ? 'border-blue-500/80'
              : 'border-amber-400/85'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-extrabold uppercase tracking-wider ${
                winner.isChampionshipFinal
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-emerald-500/20 border border-emerald-400/60 text-emerald-300'
              }`}
            >
              <Trophy className="w-3.5 h-3.5" aria-hidden="true" />
              {winner.isChampionshipFinal ? 'Division Champion' : 'Match Complete'}
            </span>
            <span className="text-xs font-mono-tabular text-slate-400">
              {winner.discipline === 'kumite' ? 'Kumite' : 'Kata'}
              {winner.boutNumber ? ` · Bout #${winner.boutNumber}` : ''}
              {winner.roundLabel ? ` · ${winner.roundLabel}` : ''}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close winner popup"
            className="p-1.5 text-slate-400 hover:text-white rounded-lg bg-slate-900 border border-slate-700 transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="text-xs font-semibold text-slate-300 mt-2 truncate">
          {winner.divisionName}
        </div>

        <div
          className={`mt-4 rounded-2xl border p-5 text-center ${
            isAka
              ? 'bg-gradient-to-b from-red-900/70 to-red-950/90 border-red-500/70'
              : isAo
                ? 'bg-gradient-to-b from-blue-900/70 to-blue-950/90 border-blue-500/70'
                : 'bg-gradient-to-b from-amber-900/45 to-slate-950/90 border-amber-400/70'
          }`}
        >
          <div className="flex items-center justify-center gap-2 mb-2">
            {isAka && (
              <span className="px-2.5 py-0.5 rounded bg-red-600 text-white text-[11px] font-extrabold uppercase tracking-wider font-mono-tabular">
                AKA · Red Winner
              </span>
            )}
            {isAo && (
              <span className="px-2.5 py-0.5 rounded bg-blue-600 text-white text-[11px] font-extrabold uppercase tracking-wider font-mono-tabular">
                AO · Blue Winner
              </span>
            )}
            {!isAka && !isAo && (
              <span className="px-2.5 py-0.5 rounded bg-amber-400 text-slate-950 text-[11px] font-extrabold uppercase tracking-wider font-mono-tabular">
                1st Place · Gold
              </span>
            )}
          </div>

          <h2
            id="match-winner-modal-title"
            className="text-2xl sm:text-3xl font-black text-white tracking-tight"
          >
            {winner.winnerName}
          </h2>
          {winner.winnerDojo && (
            <div className="text-sm font-medium text-slate-200/80 mt-0.5">
              {winner.winnerDojo}
            </div>
          )}

          <div className="mt-4 pt-3 border-t border-white/10 flex flex-wrap items-center justify-center gap-3 text-xs">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-slate-950/75 border border-white/15 text-amber-300 font-bold">
              <Award className="w-3.5 h-3.5" aria-hidden="true" />
              {winner.winReason}
            </span>
            {winner.scoreSummary && (
              <span className="px-3 py-1 rounded-lg bg-slate-950/75 border border-white/15 text-white font-mono-tabular font-extrabold">
                {winner.scoreSummary}
              </span>
            )}
          </div>
        </div>

        <div className="mt-4 rounded-xl bg-emerald-950/45 border border-emerald-500/50 px-4 py-3 flex items-center gap-2.5 text-xs text-emerald-200">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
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
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors"
            >
              <GitBranch className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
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
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-extrabold text-slate-950 bg-[#C6F36A] hover:bg-[#d5f88d] rounded-lg transition-colors"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              {winner.nextPendingLabel ? `Next: ${winner.nextPendingLabel}` : 'Next Pending Bout'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
