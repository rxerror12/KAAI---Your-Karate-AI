import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Crown,
  Loader2,
  Medal,
  Printer,
  RefreshCw,
  Sparkles,
  Trophy,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import type { TournamentState } from '../types';
import { announcePlayerName } from '../utils/audio';
import {
  buildNormalizedDivisionPodiums,
  fetchFreshWinnersFromFirestore,
  type FreshWinnersPayload,
} from '../utils/winnersLoader';

interface PodiumCeremonyModalProps {
  open: boolean;
  state: TournamentState;
  onClose: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function PodiumCeremonyModal({
  open,
  onClose,
  onNotify,
}: PodiumCeremonyModalProps) {
  const [payload, setPayload] = useState<FreshWinnersPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string>('');
  const [revealStage, setRevealStage] = useState<number>(0);

  const loadPodiums = useCallback(async () => {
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
          : 'Unable to load podium winners from MySQL Cloud.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      setRevealStage(0);
      return;
    }
    void loadPodiums();
  }, [open, loadPodiums]);

  const allPodiums = useMemo(
    () => (payload ? buildNormalizedDivisionPodiums(payload) : []),
    [payload],
  );

  const completedPodiums = useMemo(
    () =>
      allPodiums.filter((p) => p.gold || p.silver || p.bronze1 || p.bronze2),
    [allPodiums],
  );

  useEffect(() => {
    if (!open || completedPodiums.length === 0) return;
    setSelectedId((prev) =>
      completedPodiums.some((p) => p.divisionId === prev)
        ? prev
        : completedPodiums[0].divisionId,
    );
  }, [open, completedPodiums]);

  useEffect(() => {
    if (!open || loading || completedPodiums.length === 0) {
      setRevealStage(0);
      return;
    }
    setRevealStage(0);
    const t1 = window.setTimeout(() => setRevealStage(1), 150);
    const t2 = window.setTimeout(() => setRevealStage(2), 400);
    const t3 = window.setTimeout(() => setRevealStage(3), 750);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [open, loading, selectedId, completedPodiums.length]);

  if (!open) return null;

  const currentPodium =
    completedPodiums.find((p) => p.divisionId === selectedId) ??
    completedPodiums[0] ??
    null;

  const gold = currentPodium?.gold ?? null;
  const silver = currentPodium?.silver ?? null;
  const bronze1 = currentPodium?.bronze1 ?? null;
  const bronze2 = currentPodium?.bronze2 ?? null;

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/55 dark:bg-black/85 backdrop-blur-sm p-4 md:p-8 overflow-y-auto"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="grand-podium-title"
        className="w-full max-w-6xl rounded-[24px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] p-6 md:p-10 shadow-[0_28px_80px_rgba(39,37,31,0.22)] relative my-auto overflow-hidden transition-all duration-500 transform scale-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* TOP HEADER */}
        <div className="flex flex-wrap items-start justify-between gap-4 pb-6 border-b border-[#EEE9E0] dark:border-[#262A33] relative z-10">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-[16px] bg-gradient-to-br from-[#D4AF37] to-[#A7833D] text-[#0C0D10] flex items-center justify-center shadow-sm border border-[#D4AF37]">
              <Trophy className="w-7 h-7" aria-hidden="true" />
            </div>
            <div>
              <div className="text-[11px] font-black uppercase tracking-[0.22em] text-[#A7833D] dark:text-[#D4AF37] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#D4AF37]" />
                Grand Podium Director · Championship Arena
              </div>
              <h2
                id="grand-podium-title"
                className="text-2xl md:text-3xl font-black text-[#27251F] dark:text-[#F3F4F6] mt-0.5 tracking-tight"
              >
                Medal Presentation Ceremony
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              type="button"
              onClick={() => void loadPodiums()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:border-[#D4AF37] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {gold?.name && !loading && (
              <button
                type="button"
                onClick={handleAnnounceChampion}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-[#0C0D10] bg-[#D4AF37] hover:bg-[#E0BD4D] rounded-[10px] shadow-sm transition-colors"
              >
                <Volume2 className="w-4 h-4" />
                Announce Champion
              </button>
            )}
            <button
              type="button"
              onClick={handlePrintPodium}
              disabled={loading || completedPodiums.length === 0}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#27251F] dark:text-[#F3F4F6] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F7F4ED] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors disabled:opacity-50"
            >
              <Printer className="w-4 h-4 text-[#D4AF37]" />
              Print Podium Report
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="p-2.5 text-[#716D65] dark:text-[#9CA3AF] hover:text-[#27251F] dark:hover:text-[#F3F4F6] rounded-[10px] bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="mt-8 space-y-6 relative z-10">
          {loading ? (
            <div className="rounded-[20px] bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] py-20 flex flex-col items-center justify-center gap-3">
              <Loader2 className="w-9 h-9 text-[#D4AF37] animate-spin" />
              <div className="text-sm font-bold text-[#27251F] dark:text-[#F3F4F6]">
                Loading live podium results from MySQL Cloud...
              </div>
              <p className="text-xs text-[#716D65] dark:text-[#9CA3AF]">
                Reading fresh divisions, athletes, and brackets.
              </p>
            </div>
          ) : error ? (
            <div className="rounded-[16px] bg-[#241010] border border-[#C83E35]/40 p-6 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-[#F88E86] shrink-0 mt-0.5" />
                <div>
                  <div className="text-sm font-bold text-[#F3F4F6]">
                    Failed to load podium data
                  </div>
                  <p className="text-xs text-[#F88E86] mt-0.5">{error}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void loadPodiums()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-[10px] bg-[#D4AF37] text-[#0C0D10] hover:bg-[#E0BD4D]"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            </div>
          ) : completedPodiums.length === 0 ? (
            <div className="rounded-[20px] bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] py-20 px-6 text-center space-y-3">
              <Trophy className="w-11 h-11 text-[#D4AF37]/60 mx-auto" />
              <div className="text-base font-bold text-[#27251F] dark:text-[#F3F4F6]">
                No completed divisions yet — finish scoring a division to see winners here
              </div>
              <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] max-w-md mx-auto">
                Complete a Kata pool, Kumite final, or Repechage bronze bout and save it to MySQL Cloud to unlock the Grand Podium presentation.
              </p>
            </div>
          ) : (
            <>
              {/* DIVISION SELECTOR BAR */}
              <div className="flex flex-wrap items-center justify-between gap-4 bg-[#F7F4ED] dark:bg-[#0C0D10] p-5 rounded-[16px] border border-[#E8E2D8] dark:border-[#262A33]">
                <div className="flex items-center gap-3 flex-wrap">
                  <label className="text-xs font-black uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF]">
                    Select Division:
                  </label>
                  <select
                    value={currentPodium?.divisionId ?? ''}
                    onChange={(e) => setSelectedId(e.target.value)}
                    className="px-4 py-2.5 bg-[#FFFFFF] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F3F4F6] font-bold text-sm focus:outline-none focus:border-[#D4AF37]"
                  >
                    {completedPodiums.map((d) => (
                      <option key={d.divisionId} value={d.divisionId}>
                        {d.divisionName} ({d.discipline.toUpperCase()})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-2 text-[#A7833D] dark:text-[#D4AF37] font-extrabold bg-[#F5F0E5] dark:bg-[#1C1810] px-4 py-2 rounded-[10px] border border-[#D8D0C2] dark:border-[#D4AF37]/30 text-xs">
                  <Zap className="w-4 h-4 text-[#D4AF37]" />
                  <span>
                    {completedPodiums.length} Completed Division{completedPodiums.length === 1 ? '' : 's'}
                  </span>
                </div>
              </div>

              {/* GRAND PODIUM STAGED REVEAL STAGE */}
              <div className="rounded-[20px] bg-gradient-to-b from-[#F7F4ED] dark:from-[#0C0D10] via-[#FFFDF9] dark:via-[#14161B] to-[#F1EDE4] dark:to-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-8 md:p-12 text-center relative overflow-hidden">
                <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-[10px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#D8D0C2] dark:border-[#D4AF37]/30 text-[#A7833D] dark:text-[#D4AF37] text-xs font-black uppercase tracking-widest mb-3">
                  <Crown className="w-4 h-4 text-[#D4AF37]" />
                  Official Medal Presentation · {currentPodium?.divisionName || 'Division'}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-6 md:gap-8 items-end mt-10 max-w-5xl mx-auto">
                  {/* 2ND PLACE (SILVER PODIUM - REVEAL 2) */}
                  <div
                    className={`order-2 md:order-1 bg-[#FFFFFF] dark:bg-[#1C1F26] border-2 border-[#D8D0C2] dark:border-[#262A33] rounded-[20px] p-6 md:p-8 shadow-sm relative transform transition-all duration-700 ease-out ${
                      revealStage >= 2
                        ? 'translate-y-0 opacity-100 scale-100'
                        : 'translate-y-16 opacity-0 scale-90'
                    } md:-translate-y-6 group hover:border-[#9CA3AF]`}
                  >
                    <div className="absolute -top-4 left-1/2 transform -translate-x-1/2 w-12 h-12 rounded-[12px] bg-[#E8E2D8] dark:bg-[#262A33] border border-[#D8D0C2] dark:border-[#374151] text-[#27251F] dark:text-[#F3F4F6] font-black text-lg flex items-center justify-center shadow-sm">
                      2
                    </div>
                    <div className="text-[10px] font-black uppercase tracking-widest text-[#716D65] dark:text-[#9CA3AF] mt-3 mb-2">
                      Silver Medalist
                    </div>
                    <div className="text-xl md:text-2xl font-black text-[#27251F] dark:text-[#F3F4F6] truncate tracking-tight">
                      {silver ? silver.name : 'Awaiting Finalist'}
                    </div>
                    <div className="text-xs font-bold text-[#716D65] dark:text-[#9CA3AF] truncate mt-1">
                      {silver ? `${silver.dojo}${silver.stateName !== 'Unspecified' ? ` · ${silver.stateName}` : ''}` : '—'}
                    </div>
                    <div className="mt-6 pt-4 border-t border-[#EEE9E0] dark:border-[#262A33] flex items-center justify-center gap-2 text-xs font-extrabold text-[#716D65] dark:text-[#D1D5DB]">
                      <Medal className="w-4 h-4 text-[#9CA3AF]" />
                      <span>2nd Place Silver</span>
                    </div>
                  </div>

                  {/* 1ST PLACE (GOLD PODIUM / CHAMPION - REVEAL 3) */}
                  <div
                    className={`order-1 md:order-2 bg-[#FFFDF9] dark:bg-[#14161B] border-2 border-[#D4AF37] rounded-[20px] p-8 md:p-10 shadow-[0_16px_44px_rgba(212,175,55,0.18)] relative transform transition-all duration-1000 ease-out ${
                      revealStage >= 3
                        ? 'translate-y-0 opacity-100 scale-100'
                        : 'translate-y-24 opacity-0 scale-85'
                    } md:-translate-y-12`}
                  >
                    <div className="absolute -top-5 left-1/2 transform -translate-x-1/2 bg-[#D4AF37] text-[#0C0D10] text-xs font-black uppercase tracking-wider px-5 py-1.5 rounded-[10px] shadow-sm flex items-center gap-1.5 whitespace-nowrap">
                      <Crown className="w-4 h-4" />
                      Division Champion
                    </div>
                    <div className="w-16 h-16 rounded-[16px] bg-[#F5F0E5] dark:bg-[#1C1810] border-2 border-[#D4AF37] text-[#A7833D] dark:text-[#D4AF37] font-black text-2xl flex items-center justify-center mx-auto mb-4">
                      1
                    </div>
                    <div className="text-[11px] font-black uppercase tracking-widest text-[#A7833D] dark:text-[#D4AF37] mb-2">
                      Gold Medalist · Champion
                    </div>
                    <div className="text-2xl md:text-4xl font-black text-[#27251F] dark:text-[#F3F4F6] truncate tracking-tight">
                      {gold ? gold.name : 'Awaiting Champion'}
                    </div>
                    <div className="text-sm font-extrabold text-[#716D65] dark:text-[#9CA3AF] truncate mt-1.5">
                      {gold ? `${gold.dojo}${gold.stateName !== 'Unspecified' ? ` · ${gold.stateName}` : ''}` : '—'}
                    </div>
                    <div className="mt-6 pt-4 border-t border-[#E8E2D8] dark:border-[#262A33] flex items-center justify-center gap-2 text-sm font-black text-[#A7833D] dark:text-[#D4AF37]">
                      <Trophy className="w-5 h-5 text-[#D4AF37]" />
                      <span>1st Place Gold Medal</span>
                    </div>
                  </div>

                  {/* 3RD PLACE (BRONZE PODIUM - REVEAL 1) */}
                  <div
                    className={`order-3 md:order-3 bg-[#FFFFFF] dark:bg-[#1C1F26] border-2 border-[#C28A35]/45 rounded-[20px] p-6 md:p-8 shadow-sm relative transform transition-all duration-700 ease-out ${
                      revealStage >= 1
                        ? 'translate-y-0 opacity-100 scale-100'
                        : 'translate-y-16 opacity-0 scale-90'
                    } md:-translate-y-2 group hover:border-[#C28A35]`}
                  >
                    <div className="absolute -top-4 left-1/2 transform -translate-x-1/2 w-12 h-12 rounded-[12px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/50 text-[#C28A35] dark:text-[#E5AC4E] font-black text-lg flex items-center justify-center shadow-sm">
                      3
                    </div>
                    <div className="text-[10px] font-black uppercase tracking-widest text-[#C28A35] dark:text-[#E5AC4E] mt-3 mb-2">
                      {bronze1 && bronze2 ? 'Dual Bronze Medalists' : 'Bronze Medalist'}
                    </div>

                    <div className="space-y-2.5 mt-3">
                      <div className="bg-[#F7F4ED] dark:bg-[#0C0D10] p-3 rounded-[10px] border border-[#E8E2D8] dark:border-[#262A33] text-left">
                        <div className="text-xs font-extrabold text-[#27251F] dark:text-[#F3F4F6] truncate">
                          {bronze1 ? bronze1.name : 'Pending Bronze A'}
                        </div>
                        <div className="text-[10px] text-[#716D65] dark:text-[#9CA3AF] truncate">
                          {bronze1 ? `${bronze1.dojo}${bronze1.stateName !== 'Unspecified' ? ` · ${bronze1.stateName}` : ''}` : '—'}
                        </div>
                      </div>

                      <div className="bg-[#F7F4ED] dark:bg-[#0C0D10] p-3 rounded-[10px] border border-[#E8E2D8] dark:border-[#262A33] text-left">
                        <div className="text-xs font-extrabold text-[#27251F] dark:text-[#F3F4F6] truncate">
                          {bronze2 ? bronze2.name : 'Pending Bronze B'}
                        </div>
                        <div className="text-[10px] text-[#716D65] dark:text-[#9CA3AF] truncate">
                          {bronze2 ? `${bronze2.dojo}${bronze2.stateName !== 'Unspecified' ? ` · ${bronze2.stateName}` : ''}` : '—'}
                        </div>
                      </div>
                    </div>

                    <div className="mt-6 pt-4 border-t border-[#EEE9E0] dark:border-[#262A33] flex items-center justify-center gap-2 text-xs font-extrabold text-[#C28A35] dark:text-[#E5AC4E]">
                      <Award className="w-4 h-4 text-[#C28A35] dark:text-[#E5AC4E]" />
                      <span>3rd Place Bronze</span>
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
