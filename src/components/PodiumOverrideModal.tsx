import { useEffect, useState } from 'react';
import { Lock, Medal, RotateCcw, ShieldAlert, X } from 'lucide-react';
import type { Athlete, BoutCompetitor, Bracket, PodiumSlots, SecurityStatus } from '../types';
import { computeBracketPodium } from '../utils/tournament';

interface PodiumOverrideModalProps {
  bracket: Bracket | null;
  athletes: Athlete[];
  securityStatus: SecurityStatus;
  onClose: () => void;
  onOpenSecuritySettings: () => void;
  onSavePodium: (
    bracketId: string,
    overrides: PodiumSlots | null,
    tatamiManagerPassword: string,
    officialPassword: string,
  ) => Promise<void>;
}

export function PodiumOverrideModal({
  bracket,
  athletes,
  securityStatus,
  onClose,
  onOpenSecuritySettings,
  onSavePodium,
}: PodiumOverrideModalProps) {
  const [goldId, setGoldId] = useState('');
  const [silverId, setSilverId] = useState('');
  const [bronze1Id, setBronze1Id] = useState('');
  const [bronze2Id, setBronze2Id] = useState('');
  const [fourthId, setFourthId] = useState('');
  const [tmPassword, setTmPassword] = useState('');
  const [offPassword, setOffPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const dualAuthReady =
    securityStatus.tatamiManagerConfigured && securityStatus.officialConfigured;

  useEffect(() => {
    if (!bracket) return;
    const current = computeBracketPodium(bracket);
    setGoldId(current.gold?.id ?? '');
    setSilverId(current.silver?.id ?? '');
    setBronze1Id(current.bronze1?.id ?? '');
    setBronze2Id(current.bronze2?.id ?? '');
    setFourthId(current.fourth?.id ?? '');

    const isUnlocked = sessionStorage.getItem('kaai_bout_lock_unlocked') === 'true';
    if (isUnlocked) {
      setTmPassword(sessionStorage.getItem('kaai_tm_pwd') || '');
      setOffPassword(sessionStorage.getItem('kaai_off_pwd') || '');
    } else {
      setTmPassword('');
      setOffPassword('');
    }

    setError(null);
  }, [bracket]);

  useEffect(() => {
    if (!bracket) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bracket, onClose]);

  if (!bracket) return null;

  const isKata = bracket.discipline === 'kata';
  const poolMap = new Map<string, BoutCompetitor>();
  for (const round of bracket.rounds) {
    for (const b of round) {
      if (b.aka && !b.aka.isBye) poolMap.set(b.aka.id, b.aka);
      if (b.ao && !b.ao.isBye) poolMap.set(b.ao.id, b.ao);
      if (b.winner && !b.winner.isBye) poolMap.set(b.winner.id, b.winner);
    }
  }
  for (const a of athletes) {
    if (!poolMap.has(a.id)) {
      poolMap.set(a.id, { id: a.id, name: a.name, dojo: a.dojo });
    }
  }

  const sameDivisionIds = new Set(
    athletes
      .filter((a) =>
        isKata
          ? a.kataDivision === bracket.divisionName
          : a.kumiteDivision === bracket.divisionName,
      )
      .map((a) => a.id),
  );

  const options = Array.from(poolMap.values()).sort((a, b) => {
    const aSame = sameDivisionIds.has(a.id) ? 0 : 1;
    const bSame = sameDivisionIds.has(b.id) ? 0 : 1;
    return aSame - bSame || a.name.localeCompare(b.name);
  });

  async function submitWithOverrides(overrides: PodiumSlots | null) {
    if (!bracket) return;
    setError(null);
    if (!dualAuthReady) {
      setError('Configure Tatami Manager and Official passwords in Settings first.');
      return;
    }
    if (!tmPassword.trim() || !offPassword.trim()) {
      setError('Enter both Tatami Manager and Official passwords to authorize.');
      return;
    }

    setSaving(true);
    try {
      await onSavePodium(bracket.id, overrides, tmPassword, offPassword);

      sessionStorage.setItem('kaai_bout_lock_unlocked', 'true');
      sessionStorage.setItem('kaai_tm_pwd', tmPassword);
      sessionStorage.setItem('kaai_off_pwd', offPassword);

      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update podium placements.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const overrides: PodiumSlots = {
      gold: goldId ? poolMap.get(goldId) ?? null : null,
      silver: silverId ? poolMap.get(silverId) ?? null : null,
      bronze1: bronze1Id ? poolMap.get(bronze1Id) ?? null : null,
      bronze2: bronze2Id ? poolMap.get(bronze2Id) ?? null : null,
      fourth: fourthId ? poolMap.get(fourthId) ?? null : null,
    };
    await submitWithOverrides(overrides);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="podium-modal-title"
        className="w-full max-w-xl rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_24px_60px_rgba(39,37,31,0.16)] max-h-[92vh] overflow-y-auto scrollbar-thin"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-[10px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#D8D0C2] dark:border-[#302D28] flex items-center justify-center shrink-0">
              <Medal className="w-5 h-5 text-[#B9954D] dark:text-[#D9B76E]" aria-hidden="true" />
            </div>
            <div>
              <h2 id="podium-modal-title" className="text-lg font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Podium &amp; Dual Bronze Mapping
              </h2>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">{bracket.divisionName}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close podium modal"
            className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] rounded-[8px] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-4 mt-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[#A7833D] dark:text-[#D4AF63] mb-1">
                Gold (1st Place)
              </label>
              <select
                value={goldId}
                onChange={(e) => setGoldId(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#B9954D]/60 rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
              >
                <option value="">-- Unassigned --</option>
                {options.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.dojo ? `(${c.dojo})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#716D65] dark:text-[#A8A298] mb-1">
                Silver (2nd Place)
              </label>
              <select
                value={silverId}
                onChange={(e) => setSilverId(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
              >
                <option value="">-- Unassigned --</option>
                {options.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.dojo ? `(${c.dojo})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#C28A35] dark:text-[#E5AC4E] mb-1">
                Bronze 1 (3rd Place)
              </label>
              <select
                value={bronze1Id}
                onChange={(e) => setBronze1Id(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#C28A35]/45 rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#C28A35]"
              >
                <option value="">-- Unassigned --</option>
                {options.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.dojo ? `(${c.dojo})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#C28A35] dark:text-[#E5AC4E] mb-1">
                Bronze 2 (3rd Place)
              </label>
              <select
                value={bronze2Id}
                onChange={(e) => setBronze2Id(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#C28A35]/45 rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#C28A35]"
              >
                <option value="">-- Unassigned --</option>
                {options.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.dojo ? `(${c.dojo})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1">
                4th Place (Optional / Elimination Flow)
              </label>
              <select
                value={fourthId}
                onChange={(e) => setFourthId(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
              >
                <option value="">-- Unassigned --</option>
                {options.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.dojo ? `(${c.dojo})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* DUAL-AUTHORIZATION GATE */}
          <div className="rounded-[16px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#D8D0C2] dark:border-[#302D28] p-4 space-y-3 mt-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#A7833D] dark:text-[#D4AF63]">
                <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                Dual-Authorization Required (Podium Lock)
              </div>
              <button
                type="button"
                onClick={onOpenSecuritySettings}
                className="text-[11px] font-semibold text-[#4776AD] dark:text-[#75ACE8] hover:underline"
              >
                Password Settings
              </button>
            </div>

            {!dualAuthReady ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/35 p-3">
                <div className="flex items-center gap-2 text-xs text-[#27251F] dark:text-[#F5F2EB]">
                  <ShieldAlert className="w-4 h-4 text-[#C28A35] dark:text-[#E5AC4E] shrink-0" aria-hidden="true" />
                  <span>Configure Tatami Manager and Official passwords in Settings first.</span>
                </div>
                <button
                  type="button"
                  onClick={onOpenSecuritySettings}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[8px] transition-colors whitespace-nowrap"
                >
                  Configure Passwords
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="text-[11px] text-[#32835C] dark:text-[#4BC489] font-semibold">
                  Bout lock unlocked for this app session.
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-[#27251F] dark:text-[#F5F2EB] mb-1">
                      Tatami Manager Password
                    </label>
                    <input
                      type="password"
                      required
                      value={tmPassword}
                      onChange={(e) => setTmPassword(e.target.value)}
                      placeholder="Manager approval"
                      className="w-full px-3 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-[#27251F] dark:text-[#F5F2EB] mb-1">
                      Official Password
                    </label>
                    <input
                      type="password"
                      required
                      value={offPassword}
                      onChange={(e) => setOffPassword(e.target.value)}
                      placeholder="Official approval"
                      className="w-full px-3 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {error && (
            <div className="text-xs text-[#C83E35] dark:text-[#F26B61] bg-[#C83E35]/10 border border-[#C83E35]/30 rounded-[10px] px-3 py-2 font-medium">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
            {bracket.podiumOverrides ? (
              <button
                type="button"
                disabled={saving || !dualAuthReady}
                onClick={() => void submitWithOverrides(null)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#A7833D] dark:text-[#D4AF63] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Reset to Auto Mapping
              </button>
            ) : (
              <span className="text-[11px] text-[#A09A90] dark:text-[#787268]">
                Auto-mapped from Final &amp; Semifinals
              </span>
            )}

            <div className="flex items-center gap-3 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || !dualAuthReady}
                className="px-4 py-2 text-sm font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] disabled:opacity-50 rounded-[10px] transition-colors"
              >
                {saving ? 'Saving...' : 'Authorize & Save Podium'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
