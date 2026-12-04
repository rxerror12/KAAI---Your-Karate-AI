import { useEffect, useState } from 'react';
import {
  Award,
  Crown,
  Medal,
  Printer,
  Sparkles,
  Trophy,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import type { BoutCompetitor, TournamentState } from '../types';
import { announcePlayerName } from '../utils/audio';

interface PodiumCeremonyModalProps {
  open: boolean;
  state: TournamentState;
  onClose: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function PodiumCeremonyModal({
  open,
  state,
  onClose,
  onNotify,
}: PodiumCeremonyModalProps) {
  const [selectedId, setSelectedId] = useState<string>('');
  const [revealStage, setRevealStage] = useState<number>(0);

  const divisionOptions =
    state.brackets.length > 0
      ? state.brackets.map((b) => ({
          id: b.id,
          name: b.divisionName,
          discipline: b.discipline,
          bracket: b,
        }))
      : [
          ...state.kataDivisions.map((d) => ({
            id: d.id,
            name: `${d.name} (Kata)`,
            discipline: d.discipline,
            bracket: undefined,
          })),
          ...state.kumiteDivisions.map((d) => ({
            id: d.id,
            name: `${d.name} (Kumite)`,
            discipline: d.discipline,
            bracket: undefined,
          })),
        ];

  useEffect(() => {
    if (!open) {
      setRevealStage(0);
      return;
    }
    if (divisionOptions.length > 0 && !selectedId) {
      setSelectedId(divisionOptions[0].id);
    }

    // Staggered cinematic reveal sequence
    setRevealStage(0);
    const t1 = window.setTimeout(() => setRevealStage(1), 150);
    const t2 = window.setTimeout(() => setRevealStage(2), 400);
    const t3 = window.setTimeout(() => setRevealStage(3), 750);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [open, divisionOptions, selectedId]);

  if (!open) return null;

  const currentOption = divisionOptions.find((d) => d.id === selectedId) || divisionOptions[0];
  const currentBracket =
    currentOption?.bracket ||
    state.brackets.find((b) => b.id === selectedId || b.divisionName === currentOption?.name);

  let gold: BoutCompetitor | null = currentBracket?.podiumOverrides?.gold || null;
  let silver: BoutCompetitor | null = currentBracket?.podiumOverrides?.silver || null;
  let bronze1: BoutCompetitor | null = currentBracket?.podiumOverrides?.bronze1 || null;
  let bronze2: BoutCompetitor | null = currentBracket?.podiumOverrides?.bronze2 || null;

  if (currentBracket && currentBracket.rounds && currentBracket.rounds.length > 0) {
    const lastRound = currentBracket.rounds[currentBracket.rounds.length - 1];
    const finalBout = lastRound?.find((b) => !b.isThirdPlace) || lastRound?.[0];
    const thirdPlaceBout = lastRound?.find((b) => b.isThirdPlace);

    if (finalBout?.status === 'completed' && finalBout.winner) {
      if (!gold) gold = finalBout.winner;
      if (!silver) {
        silver = finalBout.winner.id === finalBout.aka?.id ? finalBout.ao : finalBout.aka;
      }
    } else if (currentBracket.champion) {
      if (!gold) gold = currentBracket.champion;
    }

    if (thirdPlaceBout?.status === 'completed' && thirdPlaceBout.winner) {
      if (!bronze1) bronze1 = thirdPlaceBout.winner;
      if (!bronze2) {
        bronze2 = thirdPlaceBout.winner.id === thirdPlaceBout.aka?.id ? thirdPlaceBout.ao : thirdPlaceBout.aka;
      }
    } else if (currentBracket.rounds.length >= 2) {
      const semiRound = currentBracket.rounds[currentBracket.rounds.length - 2];
      const semiLosers = (semiRound || [])
        .filter((b) => b.status === 'completed' && b.winner)
        .map((b) => (b.winner?.id === b.aka?.id ? b.ao : b.aka))
        .filter((c): c is BoutCompetitor => Boolean(c && !c.isBye));

      if (!bronze1 && semiLosers[0]) bronze1 = semiLosers[0];
      if (!bronze2 && semiLosers[1]) bronze2 = semiLosers[1];
    }
  }

  function handlePrintPodium() {
    window.print();
    onNotify('Grand podium ceremony sheet sent to printer.', 'success');
  }

  function handleAnnounceChampion() {
    if (gold?.name) {
      announcePlayerName(gold.name);
      onNotify(`Announcing Grand Champion: ${gold.name}!`, 'success');
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/95 p-4 md:p-8 overflow-y-auto"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="grand-podium-title"
        className="w-full max-w-6xl rounded-3xl bg-[#090D16] border-2 border-amber-500/40 p-6 md:p-10 shadow-2xl relative my-auto overflow-hidden transition-all duration-500 transform scale-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* LIGHTING & SPARKLE BACKGROUND FX */}
        <div className="absolute -top-32 left-1/2 transform -translate-x-1/2 w-96 h-96 bg-amber-500/20 rounded-full blur-3xl pointer-events-none animate-pulse" />
        <div className="absolute top-1/3 left-10 w-64 h-64 bg-violet-600/15 rounded-full blur-3xl pointer-events-none" />

        {/* TOP HEADER */}
        <div className="flex items-start justify-between gap-4 pb-6 border-b border-graphite relative z-10">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-400 via-amber-500 to-amber-700 text-slate-950 flex items-center justify-center shadow-2xl border border-amber-300">
              <Trophy className="w-7 h-7" aria-hidden="true" />
            </div>
            <div>
              <div className="text-[11px] font-black uppercase tracking-[0.25em] text-[#C6F36A] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 animate-pulse text-amber-400" />
                Grand Podium Director · Championship Arena
              </div>
              <h2
                id="grand-podium-title"
                className="text-2xl md:text-3xl font-black text-white font-display mt-0.5 tracking-tight"
              >
                Medal Presentation Ceremony
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {gold?.name && (
              <button
                type="button"
                onClick={handleAnnounceChampion}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs btn-primary-lime rounded-xl shadow-lg"
              >
                <Volume2 className="w-4 h-4 text-slate-950" />
                Announce Champion
              </button>
            )}
            <button
              type="button"
              onClick={handlePrintPodium}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs btn-secondary-graphite rounded-xl"
            >
              <Printer className="w-4 h-4 text-amber-400" />
              Print Podium Report
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-2.5 text-secondary-silver hover:text-white rounded-xl bg-elevated-surface border border-graphite transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="mt-8 space-y-8 relative z-10">
          {/* DIVISION SELECTOR BAR */}
          <div className="flex flex-wrap items-center justify-between gap-4 bg-elevated-surface/90 p-5 rounded-2xl border border-graphite shadow-xl">
            <div className="flex items-center gap-3 flex-wrap">
              <label className="text-xs font-black uppercase tracking-wider text-secondary-silver">
                Select Division:
              </label>
              <select
                value={selectedId}
                onChange={(e) => {
                  setSelectedId(e.target.value);
                  setRevealStage(0);
                  window.setTimeout(() => setRevealStage(1), 100);
                  window.setTimeout(() => setRevealStage(2), 300);
                  window.setTimeout(() => setRevealStage(3), 600);
                }}
                className="px-4 py-2.5 bg-graphite-main border border-graphite rounded-xl text-primary-white font-bold text-sm focus:outline-none focus:border-[#C6F36A]"
              >
                {divisionOptions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2 text-amber-300 font-extrabold bg-amber-500/10 px-4 py-2 rounded-xl border border-amber-500/30 text-xs">
              <Zap className="w-4 h-4 text-amber-400 animate-pulse" />
              <span>Cinematic Reveal Mode Active</span>
            </div>
          </div>

          {/* SICK 3D GRAND PODIUM STAGED REVEAL STAGE */}
          <div className="rounded-3xl bg-gradient-to-b from-[#0F1624] via-[#090D16] to-[#04070E] border-2 border-graphite p-8 md:p-12 text-center relative overflow-hidden shadow-2xl">
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-amber-500/25 via-transparent to-transparent pointer-events-none" />

            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-amber-500/20 border border-amber-500/50 text-amber-300 text-xs font-black uppercase tracking-widest mb-3 shadow-lg">
              <Crown className="w-4 h-4 text-amber-400 animate-bounce" />
              Official Medal Presentation · {currentOption?.name || 'Division'}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 md:gap-8 items-end mt-10 max-w-5xl mx-auto">
              {/* 2ND PLACE (SILVER PODIUM - REVEAL 2) */}
              <div
                className={`order-2 md:order-1 bg-gradient-to-b from-slate-800/90 via-slate-900 to-[#0A0E17] border-2 border-slate-600 rounded-3xl p-6 md:p-8 shadow-2xl relative transform transition-all duration-700 ease-out ${
                  revealStage >= 2
                    ? 'translate-y-0 opacity-100 scale-100'
                    : 'translate-y-16 opacity-0 scale-90'
                } md:-translate-y-6 group hover:border-slate-400`}
              >
                <div className="absolute -top-4 left-1/2 transform -translate-x-1/2 w-12 h-12 rounded-2xl bg-slate-300 border border-white text-slate-950 font-black text-lg flex items-center justify-center shadow-xl">
                  2
                </div>
                <div className="text-[10px] font-black uppercase tracking-widest text-slate-300 mt-3 mb-2">
                  Silver Medalist
                </div>
                <div className="text-xl md:text-2xl font-black text-white truncate tracking-tight">
                  {silver ? silver.name : 'Awaiting Finalist'}
                </div>
                <div className="text-xs font-bold text-slate-300 truncate mt-1">
                  {silver ? silver.dojo : '—'}
                </div>
                <div className="mt-6 pt-4 border-t border-slate-800 flex items-center justify-center gap-2 text-xs font-extrabold text-slate-200">
                  <Medal className="w-4 h-4 text-slate-300" />
                  <span>2nd Place Silver</span>
                </div>
              </div>

              {/* 1ST PLACE (GOLD PODIUM / CHAMPION - REVEAL 3) */}
              <div
                className={`order-1 md:order-2 bg-gradient-to-b from-amber-950/90 via-card-surface to-card-surface border-4 border-amber-400 rounded-3xl p-8 md:p-10 shadow-2xl relative transform transition-all duration-1000 ease-out ${
                  revealStage >= 3
                    ? 'translate-y-0 opacity-100 scale-100'
                    : 'translate-y-24 opacity-0 scale-85'
                } md:-translate-y-12 glow-amber`}
              >
                <div className="absolute -top-5 left-1/2 transform -translate-x-1/2 bg-gradient-to-r from-amber-400 via-amber-300 to-yellow-500 text-slate-950 text-xs font-black uppercase tracking-wider px-5 py-1.5 rounded-full shadow-2xl flex items-center gap-1.5 animate-pulse">
                  <Crown className="w-4 h-4 text-slate-950" />
                  World Champion
                </div>
                <div className="w-16 h-16 rounded-3xl bg-amber-500/30 border-2 border-amber-400 text-amber-300 font-black text-2xl flex items-center justify-center mx-auto mb-4 shadow-2xl">
                  1
                </div>
                <div className="text-[11px] font-black uppercase tracking-widest text-amber-400 mb-2">
                  Gold Medalist · Supreme Champion
                </div>
                <div className="text-2xl md:text-4xl font-black text-white truncate tracking-tight">
                  {gold ? gold.name : 'Awaiting Champion'}
                </div>
                <div className="text-sm font-extrabold text-amber-200 truncate mt-1.5">
                  {gold ? gold.dojo : '—'}
                </div>
                <div className="mt-6 pt-4 border-t border-amber-500/40 flex items-center justify-center gap-2 text-sm font-black text-amber-300">
                  <Trophy className="w-5 h-5 text-amber-400 animate-spin" style={{ animationDuration: '6s' }} />
                  <span>1st Place Gold Medal</span>
                </div>
              </div>

              {/* 3RD PLACE (DUAL BRONZE PODIUM - REVEAL 1) */}
              <div
                className={`order-3 md:order-3 bg-gradient-to-b from-amber-950/50 via-slate-900 to-[#0A0E17] border-2 border-amber-800/80 rounded-3xl p-6 md:p-8 shadow-2xl relative transform transition-all duration-700 ease-out ${
                  revealStage >= 1
                    ? 'translate-y-0 opacity-100 scale-100'
                    : 'translate-y-16 opacity-0 scale-90'
                } md:-translate-y-2 group hover:border-amber-600`}
              >
                <div className="absolute -top-4 left-1/2 transform -translate-x-1/2 w-12 h-12 rounded-2xl bg-amber-800 border border-amber-500 text-amber-200 font-black text-lg flex items-center justify-center shadow-xl">
                  3
                </div>
                <div className="text-[10px] font-black uppercase tracking-widest text-amber-400 mt-3 mb-2">
                  Dual Bronze Medalists
                </div>

                <div className="space-y-2.5 mt-3">
                  <div className="bg-graphite-main/90 p-3 rounded-xl border border-graphite text-left">
                    <div className="text-xs font-extrabold text-white truncate">
                      {bronze1 ? bronze1.name : 'Semifinalist A'}
                    </div>
                    <div className="text-[10px] text-secondary-silver truncate">
                      {bronze1 ? bronze1.dojo : '—'}
                    </div>
                  </div>

                  <div className="bg-graphite-main/90 p-3 rounded-xl border border-graphite text-left">
                    <div className="text-xs font-extrabold text-white truncate">
                      {bronze2 ? bronze2.name : 'Semifinalist B'}
                    </div>
                    <div className="text-[10px] text-secondary-silver truncate">
                      {bronze2 ? bronze2.dojo : '—'}
                    </div>
                  </div>
                </div>

                <div className="mt-6 pt-4 border-t border-amber-900/50 flex items-center justify-center gap-2 text-xs font-extrabold text-amber-400">
                  <Award className="w-4 h-4 text-amber-500" />
                  <span>3rd Place Bronze</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
