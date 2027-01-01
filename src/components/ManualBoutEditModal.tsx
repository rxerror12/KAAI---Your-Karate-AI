import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  GitBranch,
  Link2,
  Lock,
  ShieldAlert,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import type {
  Athlete,
  Bout,
  BoutCompetitor,
  BoutSide,
  Bracket,
  ManualBoutEditPayload,
  SecurityStatus,
} from '../types';
import { calcKataTotal } from '../utils/tournament';

interface ManualBoutEditModalProps {
  target: { bout: Bout; bracket: Bracket } | null;
  athletes: Athlete[];
  securityStatus: SecurityStatus;
  onClose: () => void;
  onOpenSecuritySettings: () => void;
  onSubmit: (boutId: string, payload: ManualBoutEditPayload) => Promise<void>;
}

const PENALTY_OPTIONS = [
  { value: 0, label: 'None (0)' },
  { value: 1, label: 'C1' },
  { value: 2, label: 'C2' },
  { value: 3, label: 'C3' },
  { value: 4, label: 'HC' },
  { value: 5, label: 'H (Hansoku)' },
];

export function ManualBoutEditModal({
  target,
  athletes,
  securityStatus,
  onClose,
  onOpenSecuritySettings,
  onSubmit,
}: ManualBoutEditModalProps) {
  const [akaId, setAkaId] = useState('');
  const [aoId, setAoId] = useState('');
  const [winnerSide, setWinnerSide] = useState<BoutSide | 'none'>('none');
  const [winReason, setWinReason] = useState('Manual Official Edit');
  const [akaScore, setAkaScore] = useState('0');
  const [aoScore, setAoScore] = useState('0');
  const [akaPenalties, setAkaPenalties] = useState(0);
  const [aoPenalties, setAoPenalties] = useState(0);
  const [akaSenshu, setAkaSenshu] = useState(false);
  const [aoSenshu, setAoSenshu] = useState(false);
  const [akaKataInputs, setAkaKataInputs] = useState<string[]>(Array(5).fill(''));
  const [aoKataInputs, setAoKataInputs] = useState<string[]>(Array(5).fill(''));

  // Optional flowchart link: connect a competitor from this bout straight into another bout node
  const [forwardSourceSide, setForwardSourceSide] = useState<'winner' | 'aka' | 'ao'>('winner');
  const [forwardTargetBoutId, setForwardTargetBoutId] = useState('');
  const [forwardTargetSide, setForwardTargetSide] = useState<BoutSide>('aka');

  const [tmPassword, setTmPassword] = useState('');
  const [offPassword, setOffPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const dualAuthReady =
    securityStatus.tatamiManagerConfigured && securityStatus.officialConfigured;

  useEffect(() => {
    if (!target) return;
    const { bout } = target;
    setAkaId(bout.aka && !bout.aka.isBye ? bout.aka.id : '');
    setAoId(bout.ao && !bout.ao.isBye ? bout.ao.id : '');

    if (bout.winner && bout.aka && bout.winner.id === bout.aka.id) {
      setWinnerSide('aka');
    } else if (bout.winner && bout.ao && bout.winner.id === bout.ao.id) {
      setWinnerSide('ao');
    } else {
      setWinnerSide('none');
    }

    setWinReason(bout.isBye ? 'Manual Official Edit' : bout.winReason || 'Manual Official Edit');
    setAkaScore(String(bout.akaScore ?? 0));
    setAoScore(String(bout.aoScore ?? 0));
    setAkaPenalties(bout.akaPenalties ?? 0);
    setAoPenalties(bout.aoPenalties ?? 0);
    setAkaSenshu(Boolean(bout.akaSenshu));
    setAoSenshu(Boolean(bout.aoSenshu));

    setAkaKataInputs(
      Array.from({ length: 5 }, (_, i) => {
        const v = bout.kataScores?.aka.judgeScores[i];
        return v !== null && v !== undefined ? String(v) : '';
      }),
    );
    setAoKataInputs(
      Array.from({ length: 5 }, (_, i) => {
        const v = bout.kataScores?.ao.judgeScores[i];
        return v !== null && v !== undefined ? String(v) : '';
      }),
    );

    setForwardSourceSide('winner');
    setForwardTargetBoutId('');
    setForwardTargetSide('aka');

    const isUnlocked = sessionStorage.getItem('kaai_bout_lock_unlocked') === 'true';
    if (isUnlocked) {
      setTmPassword(sessionStorage.getItem('kaai_tm_pwd') || '');
      setOffPassword(sessionStorage.getItem('kaai_off_pwd') || '');
    } else {
      setTmPassword('');
      setOffPassword('');
    }

    setError(null);
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  const bracketMeta = useMemo(() => {
    if (!target) {
      return {
        poolMap: new Map<string, BoutCompetitor>(),
        unplacedDivision: [] as BoutCompetitor[],
        placedDivision: [] as BoutCompetitor[],
        otherAthletes: [] as BoutCompetitor[],
        feederLinks: [] as Array<{ key: string; label: string; competitor: BoutCompetitor }>,
        targetBouts: [] as Array<{ id: string; label: string; bout: Bout }>,
      };
    }

    const { bout, bracket } = target;
    const isKata = bracket.discipline === 'kata';
    const poolMap = new Map<string, BoutCompetitor>();
    const placedInBracketIds = new Set<string>();

    for (const r of bracket.rounds) {
      for (const b of r) {
        if (b.aka && !b.aka.isBye) {
          poolMap.set(b.aka.id, b.aka);
          placedInBracketIds.add(b.aka.id);
        }
        if (b.ao && !b.ao.isBye) {
          poolMap.set(b.ao.id, b.ao);
          placedInBracketIds.add(b.ao.id);
        }
        if (b.winner && !b.winner.isBye) {
          poolMap.set(b.winner.id, b.winner);
          placedInBracketIds.add(b.winner.id);
        }
      }
    }

    for (const a of athletes) {
      poolMap.set(a.id, { id: a.id, name: a.name, dojo: a.dojo });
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

    const allCompetitors = Array.from(poolMap.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    const unplacedDivision = allCompetitors.filter(
      (c) => sameDivisionIds.has(c.id) && !placedInBracketIds.has(c.id),
    );
    const placedDivision = allCompetitors.filter(
      (c) => sameDivisionIds.has(c.id) && placedInBracketIds.has(c.id),
    );
    const otherAthletes = allCompetitors.filter((c) => !sameDivisionIds.has(c.id));

    const feederLinks: Array<{ key: string; label: string; competitor: BoutCompetitor }> = [];
    const targetBouts: Array<{ id: string; label: string; bout: Bout }> = [];

    bracket.rounds.forEach((round, rIdx) => {
      const roundTag =
        rIdx === bracket.rounds.length - 1
          ? 'Final'
          : `R${rIdx + 1}`;
      for (const b of round) {
        if (b.id === bout.id) continue;
        const posLabel = b.isThirdPlace ? '3rd/4th' : roundTag;
        targetBouts.push({
          id: b.id,
          label: `Bout #${b.number} (${posLabel}) · ${b.aka?.name ?? 'TBD'} vs ${b.isBye ? 'BYE' : b.ao?.name ?? 'TBD'}`,
          bout: b,
        });

        if (b.winner && !b.winner.isBye) {
          feederLinks.push({
            key: `win-${b.id}`,
            label: `Bout #${b.number} Winner — ${b.winner.name}`,
            competitor: b.winner,
          });
          if (b.aka && b.ao && !b.ao.isBye) {
            const loser = b.winner.id === b.aka.id ? b.ao : b.aka;
            feederLinks.push({
              key: `lose-${b.id}`,
              label: `Bout #${b.number} Loser — ${loser.name}`,
              competitor: loser,
            });
          }
        } else {
          if (b.aka && !b.aka.isBye) {
            feederLinks.push({
              key: `aka-${b.id}`,
              label: `Bout #${b.number} AKA — ${b.aka.name}`,
              competitor: b.aka,
            });
          }
          if (b.ao && !b.ao.isBye) {
            feederLinks.push({
              key: `ao-${b.id}`,
              label: `Bout #${b.number} AO — ${b.ao.name}`,
              competitor: b.ao,
            });
          }
        }
      }
    });

    return {
      poolMap,
      unplacedDivision,
      placedDivision,
      otherAthletes,
      feederLinks,
      targetBouts,
    };
  }, [target, athletes]);

  if (!target) return null;

  const { bout, bracket } = target;
  const isKata = bracket.discipline === 'kata';

  const parseKataList = (list: string[]): Array<number | null> =>
    list.map((s) => {
      const n = parseFloat(s);
      if (s.trim() === '' || Number.isNaN(n)) return null;
      return Math.max(0, Math.min(10, n));
    });

  const akaKataNums = parseKataList(akaKataInputs);
  const aoKataNums = parseKataList(aoKataInputs);
  const akaKataTotal = calcKataTotal(akaKataNums);
  const aoKataTotal = calcKataTotal(aoKataNums);

  function handleSwapSides() {
    const prevAka = akaId;
    const prevAo = aoId;
    setAkaId(prevAo);
    setAoId(prevAka);
    if (winnerSide === 'aka') setWinnerSide('ao');
    else if (winnerSide === 'ao') setWinnerSide('aka');
  }

  function handleAutoFillEmpty() {
    const currentAssigned = new Set([akaId, aoId].filter(Boolean));
    // Prefer truly unplaced spot-registered division athletes first, then any unassigned division athlete
    const queue = [
      ...bracketMeta.unplacedDivision,
      ...bracketMeta.placedDivision,
    ].filter((c) => !currentAssigned.has(c.id));

    if (queue.length === 0) {
      setError('No unassigned athletes left in this division.');
      return;
    }

    let changed = false;
    if (!akaId && queue[0]) {
      setAkaId(queue[0].id);
      queue.shift();
      changed = true;
    }
    if (!aoId && queue[0]) {
      setAoId(queue[0].id);
      changed = true;
    }

    if (changed && bout.isBye && winnerSide === 'aka') {
      // Converting BYE into an active bout resets winner to Pending unless user picks a winner
      setWinnerSide('none');
    }

    setError(null);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!dualAuthReady) {
      setError('Configure Tatami Manager and Official passwords in Settings first.');
      return;
    }

    if (!tmPassword.trim() || !offPassword.trim()) {
      setError('Enter both Tatami Manager and Official passwords to authorize this edit.');
      return;
    }

    const akaComp = akaId ? bracketMeta.poolMap.get(akaId) ?? null : null;
    const aoComp = aoId ? bracketMeta.poolMap.get(aoId) ?? null : null;

    if (akaComp && aoComp && akaComp.id === aoComp.id) {
      setError('AKA and AO cannot be the same athlete.');
      return;
    }

    if (winnerSide === 'aka' && !akaComp) {
      setError('Select an athlete for AKA before marking AKA as winner.');
      return;
    }
    if (winnerSide === 'ao' && !aoComp) {
      setError('Select an athlete for AO before marking AO as winner.');
      return;
    }

    // If connecting forward into another bout in the flowchart, determine which competitor to place
    let forwardComp: BoutCompetitor | null = null;
    if (forwardTargetBoutId) {
      if (forwardSourceSide === 'aka') {
        forwardComp = akaComp;
      } else if (forwardSourceSide === 'ao') {
        forwardComp = aoComp;
      } else {
        forwardComp = winnerSide === 'aka' ? akaComp : winnerSide === 'ao' ? aoComp : null;
      }
      if (!forwardComp) {
        setError(
          forwardSourceSide === 'winner'
            ? 'Select a bout winner (or switch source to AKA / AO) before connecting to another flowchart bout.'
            : `Select an athlete for ${forwardSourceSide.toUpperCase()} before connecting to another flowchart bout.`,
        );
        return;
      }
    }

    setSaving(true);
    try {
      await onSubmit(bout.id, {
        aka: akaComp,
        ao: aoComp,
        winnerSide,
        winReason: winReason.trim() || 'Manual Official Edit',
        akaScore: Math.max(0, parseInt(akaScore, 10) || 0),
        aoScore: Math.max(0, parseInt(aoScore, 10) || 0),
        akaPenalties,
        aoPenalties,
        akaSenshu,
        aoSenshu,
        akaKataScores: isKata ? akaKataNums : undefined,
        aoKataScores: isKata ? aoKataNums : undefined,
        tatamiManagerPassword: tmPassword,
        officialPassword: offPassword,
      });

      if (forwardTargetBoutId && forwardComp) {
        const targetEntry = bracketMeta.targetBouts.find((t) => t.id === forwardTargetBoutId);
        if (targetEntry) {
          const tb = targetEntry.bout;
          const nextAka = forwardTargetSide === 'aka' ? forwardComp : tb.aka && !tb.aka.isBye ? tb.aka : null;
          const nextAo = forwardTargetSide === 'ao' ? forwardComp : tb.ao && !tb.ao.isBye ? tb.ao : null;
          const keepWinnerSide: BoutSide | 'none' =
            tb.winner && nextAka && tb.winner.id === nextAka.id
              ? 'aka'
              : tb.winner && nextAo && tb.winner.id === nextAo.id
                ? 'ao'
                : 'none';

          await onSubmit(tb.id, {
            aka: nextAka,
            ao: nextAo,
            winnerSide: keepWinnerSide,
            winReason: tb.winReason || 'Flowchart Connect',
            akaScore: tb.akaScore ?? 0,
            aoScore: tb.aoScore ?? 0,
            akaPenalties: tb.akaPenalties ?? 0,
            aoPenalties: tb.aoPenalties ?? 0,
            akaSenshu: Boolean(tb.akaSenshu),
            aoSenshu: Boolean(tb.aoSenshu),
            tatamiManagerPassword: tmPassword,
            officialPassword: offPassword,
          });
        }
      }

      sessionStorage.setItem('kaai_bout_lock_unlocked', 'true');
      sessionStorage.setItem('kaai_tm_pwd', tmPassword);
      sessionStorage.setItem('kaai_off_pwd', offPassword);

      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply manual bout edit.');
    } finally {
      setSaving(false);
    }
  }

  function renderCompetitorOptions() {
    return (
      <>
        <option value="">-- Unassigned / TBD --</option>
        {bracketMeta.unplacedDivision.length > 0 && (
          <optgroup label="Spot / Unplaced in This Division">
            {bracketMeta.unplacedDivision.map((c) => (
              <option key={`unp-${c.id}`} value={c.id}>
                [Spot] {c.name} {c.dojo ? `(${c.dojo})` : ''}
              </option>
            ))}
          </optgroup>
        )}
        {bracketMeta.placedDivision.length > 0 && (
          <optgroup label="Division Competitors">
            {bracketMeta.placedDivision.map((c) => (
              <option key={`div-${c.id}`} value={c.id}>
                {c.name} {c.dojo ? `(${c.dojo})` : ''}
              </option>
            ))}
          </optgroup>
        )}
        {bracketMeta.otherAthletes.length > 0 && (
          <optgroup label="Other Registered Athletes">
            {bracketMeta.otherAthletes.map((c) => (
              <option key={`oth-${c.id}`} value={c.id}>
                {c.name} {c.dojo ? `(${c.dojo})` : ''}
              </option>
            ))}
          </optgroup>
        )}
      </>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-bout-edit-title"
        className="w-full max-w-2xl rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_24px_60px_rgba(39,37,31,0.16)] max-h-[92vh] overflow-y-auto scrollbar-thin"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 id="manual-bout-edit-title" className="text-lg font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Manual Bout Edit · Bout #{bout.number}
              </h2>
              <span className="text-[11px] font-semibold text-[#4776AD] dark:text-[#75ACE8] font-mono-tabular">
                {bout.isBye ? 'Convert BYE / Spot Registration' : 'Spot Registration & Flowchart Link'}
              </span>
            </div>
            <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
              {bracket.divisionName} · {bout.isThirdPlace ? '3rd / 4th Place' : `Round ${bout.round}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] rounded-[8px] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="space-y-5 mt-4">
          {bout.isBye && (
            <div className="p-3 rounded-[10px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/35 text-xs text-[#27251F] dark:text-[#F5F2EB]">
              This slot is currently a Round 1 BYE. Assign an opponent for AO (or click Auto-Fill Empty Slot) and set Outcome to Pending to turn it into a live match.
            </div>
          )}

          {/* SPOT REGISTRATION & AUTO-FILL GAPS HELPER */}
          <div className="p-3 rounded-[12px] bg-[#4776AD]/8 border border-[#4776AD]/25 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="text-[#716D65] dark:text-[#A8A298]">
              <span className="font-bold text-[#4776AD] dark:text-[#75ACE8]">Auto-Fill &amp; Spot Helper: </span>
              {bracketMeta.unplacedDivision.length > 0
                ? `${bracketMeta.unplacedDivision.length} unplaced athlete(s) ready in this division.`
                : 'Fill open slots or link competitors from another bout in the flowchart.'}
            </div>
            <button
              type="button"
              onClick={handleAutoFillEmpty}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#4776AD] hover:bg-[#3A6394] text-white font-semibold rounded-[10px] transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5" />
              Auto-Assign Empty Slot
            </button>
          </div>

          {/* COMPETITOR ASSIGNMENT + FEEDER FLOWCHART PICKER */}
          <div className="grid sm:grid-cols-2 gap-4 items-start">
            {/* AKA */}
            <div className="rounded-[16px] bg-[#C83E35]/6 border border-[#C83E35]/25 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#C83E35] dark:text-[#F26B61]">AKA (Red Corner)</span>
                <span className="text-[10px] text-[#716D65] dark:text-[#A8A298]">Competitor 1</span>
              </div>
              <select
                value={akaId}
                onChange={(e) => {
                  setAkaId(e.target.value);
                  if (bout.isBye && e.target.value && aoId) setWinnerSide('none');
                }}
                className="w-full px-3 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#C83E35]/35 rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#C83E35]"
              >
                {renderCompetitorOptions()}
              </select>
              {bracketMeta.feederLinks.length > 0 && (
                <select
                  value=""
                  onChange={(e) => {
                    const link = bracketMeta.feederLinks.find((l) => l.key === e.target.value);
                    if (link) {
                      setAkaId(link.competitor.id);
                      if (bout.isBye && aoId) setWinnerSide('none');
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-[11px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#716D65] dark:text-[#A8A298] focus:outline-none focus:border-[#B9954D]"
                >
                  <option value="">Connect from flowchart bout...</option>
                  {bracketMeta.feederLinks.map((l) => (
                    <option key={l.key} value={l.key}>
                      {l.label}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* AO */}
            <div className="rounded-[16px] bg-[#2861CE]/6 border border-[#2861CE]/25 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[#2861CE] dark:text-[#6CA2FF]">AO (Blue Corner)</span>
                <span className="text-[10px] text-[#716D65] dark:text-[#A8A298]">Competitor 2</span>
              </div>
              <select
                value={aoId}
                onChange={(e) => {
                  setAoId(e.target.value);
                  if (bout.isBye && e.target.value && winnerSide === 'aka') {
                    setWinnerSide('none');
                  }
                }}
                className="w-full px-3 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#2861CE]/35 rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#2861CE]"
              >
                {renderCompetitorOptions()}
              </select>
              {bracketMeta.feederLinks.length > 0 && (
                <select
                  value=""
                  onChange={(e) => {
                    const link = bracketMeta.feederLinks.find((l) => l.key === e.target.value);
                    if (link) {
                      setAoId(link.competitor.id);
                      if (bout.isBye && winnerSide === 'aka') {
                        setWinnerSide('none');
                      }
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-[11px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#716D65] dark:text-[#A8A298] focus:outline-none focus:border-[#B9954D]"
                >
                  <option value="">Connect from flowchart bout...</option>
                  {bracketMeta.feederLinks.map((l) => (
                    <option key={l.key} value={l.key}>
                      {l.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="flex justify-center">
            <button
              type="button"
              onClick={handleSwapSides}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              Swap AKA &amp; AO Sides
            </button>
          </div>

          {/* CONNECT PLAYER TO ANOTHER BOUT IN THE FLOWCHART */}
          {bracketMeta.targetBouts.length > 0 && (
            <div className="rounded-[16px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-bold text-[#27251F] dark:text-[#F5F2EB]">
                  <GitBranch className="w-3.5 h-3.5 text-[#4776AD] dark:text-[#75ACE8]" aria-hidden="true" />
                  Connect Player to Another Flowchart Bout (Optional)
                </div>
                <span className="text-[11px] text-[#716D65] dark:text-[#A8A298]">
                  Place directly into a downstream or target match
                </span>
              </div>

              <div className="grid sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-3">
                  <label className="block text-[11px] text-[#716D65] dark:text-[#A8A298] mb-1">Player</label>
                  <select
                    value={forwardSourceSide}
                    onChange={(e) =>
                      setForwardSourceSide(e.target.value as 'winner' | 'aka' | 'ao')
                    }
                    className="w-full px-2.5 py-1.5 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                  >
                    <option value="winner">Bout Winner</option>
                    <option value="aka">AKA Competitor</option>
                    <option value="ao">AO Competitor</option>
                  </select>
                </div>

                <div className="sm:col-span-6">
                  <label className="block text-[11px] text-[#716D65] dark:text-[#A8A298] mb-1">
                    Destination Bout in Flowchart
                  </label>
                  <select
                    value={forwardTargetBoutId}
                    onChange={(e) => setForwardTargetBoutId(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                  >
                    <option value="">None (only update this bout)</option>
                    {bracketMeta.targetBouts.map((tb) => (
                      <option key={tb.id} value={tb.id}>
                        {tb.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-[11px] text-[#716D65] dark:text-[#A8A298] mb-1">Target Slot</label>
                  <select
                    value={forwardTargetSide}
                    disabled={!forwardTargetBoutId}
                    onChange={(e) => setForwardTargetSide(e.target.value as BoutSide)}
                    className="w-full px-2.5 py-1.5 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#27251F] dark:text-[#F5F2EB] disabled:opacity-40 focus:outline-none focus:border-[#B9954D]"
                  >
                    <option value="aka">AKA (Red)</option>
                    <option value="ao">AO (Blue)</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* DISCIPLINE SPECIFIC SCORE INPUTS */}
          {isKata ? (
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="rounded-[16px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-3 space-y-2">
                <div className="text-xs font-bold text-[#C83E35] dark:text-[#F26B61]">AKA Judge Scores (0.0 - 10.0)</div>
                <div className="grid grid-cols-5 gap-1.5">
                  {akaKataInputs.map((val, idx) => (
                    <input
                      key={idx}
                      type="number"
                      step="0.1"
                      min="0"
                      max="10"
                      value={val}
                      onChange={(e) => {
                        const next = [...akaKataInputs];
                        next[idx] = e.target.value;
                        setAkaKataInputs(next);
                      }}
                      placeholder="J"
                      className="w-full px-1.5 py-1 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-center text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular"
                    />
                  ))}
                </div>
                <div className="text-right text-xs font-bold text-[#716D65] dark:text-[#A8A298]">
                  Trimmed Total: <span className="text-[#27251F] dark:text-[#F5F2EB]">{akaKataTotal.toFixed(1)}</span>
                </div>
              </div>

              <div className="rounded-[16px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-3 space-y-2">
                <div className="text-xs font-bold text-[#2861CE] dark:text-[#6CA2FF]">AO Judge Scores (0.0 - 10.0)</div>
                <div className="grid grid-cols-5 gap-1.5">
                  {aoKataInputs.map((val, idx) => (
                    <input
                      key={idx}
                      type="number"
                      step="0.1"
                      min="0"
                      max="10"
                      value={val}
                      onChange={(e) => {
                        const next = [...aoKataInputs];
                        next[idx] = e.target.value;
                        setAoKataInputs(next);
                      }}
                      placeholder="J"
                      className="w-full px-1.5 py-1 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-center text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular"
                    />
                  ))}
                </div>
                <div className="text-right text-xs font-bold text-[#716D65] dark:text-[#A8A298]">
                  Trimmed Total: <span className="text-[#27251F] dark:text-[#F5F2EB]">{aoKataTotal.toFixed(1)}</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="rounded-[16px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-3 space-y-3">
                <div className="text-xs font-bold text-[#C83E35] dark:text-[#F26B61]">AKA Kumite Stats</div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-[#716D65] dark:text-[#A8A298] mb-1">Score Points</label>
                    <input
                      type="number"
                      min="0"
                      value={akaScore}
                      onChange={(e) => setAkaScore(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#716D65] dark:text-[#A8A298] mb-1">Penalties</label>
                    <select
                      value={akaPenalties}
                      onChange={(e) => setAkaPenalties(Number(e.target.value))}
                      className="w-full px-2 py-1.5 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#27251F] dark:text-[#F5F2EB]"
                    >
                      {PENALTY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs text-[#27251F] dark:text-[#F5F2EB] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={akaSenshu}
                    onChange={(e) => setAkaSenshu(e.target.checked)}
                    className="rounded border-[#D8D0C2] dark:border-[#302D28] bg-[#FFFFFF] dark:bg-[#161616] text-[#B9954D] dark:text-[#D9B76E] focus:ring-0"
                  />
                  Award Senshu (First Advantage)
                </label>
              </div>

              <div className="rounded-[16px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-3 space-y-3">
                <div className="text-xs font-bold text-[#2861CE] dark:text-[#6CA2FF]">AO Kumite Stats</div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] text-[#716D65] dark:text-[#A8A298] mb-1">Score Points</label>
                    <input
                      type="number"
                      min="0"
                      value={aoScore}
                      onChange={(e) => setAoScore(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#716D65] dark:text-[#A8A298] mb-1">Penalties</label>
                    <select
                      value={aoPenalties}
                      onChange={(e) => setAoPenalties(Number(e.target.value))}
                      className="w-full px-2 py-1.5 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#27251F] dark:text-[#F5F2EB]"
                    >
                      {PENALTY_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-xs text-[#27251F] dark:text-[#F5F2EB] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={aoSenshu}
                    onChange={(e) => setAoSenshu(e.target.checked)}
                    className="rounded border-[#D8D0C2] dark:border-[#302D28] bg-[#FFFFFF] dark:bg-[#161616] text-[#B9954D] dark:text-[#D9B76E] focus:ring-0"
                  />
                  Award Senshu (First Advantage)
                </label>
              </div>
            </div>
          )}

          {/* WINNER & REASON */}
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#27251F] dark:text-[#F5F2EB] mb-1.5">
                Match Outcome / Winner
              </label>
              <select
                value={winnerSide}
                onChange={(e) => setWinnerSide(e.target.value as BoutSide | 'none')}
                className="w-full px-3 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
              >
                <option value="none">Pending (No Winner Yet)</option>
                <option value="aka">AKA Wins</option>
                <option value="ao">AO Wins</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#27251F] dark:text-[#F5F2EB] mb-1.5">
                Decision Reason
              </label>
              <input
                type="text"
                value={winReason}
                disabled={winnerSide === 'none'}
                onChange={(e) => setWinReason(e.target.value)}
                placeholder="e.g. Points, Senshu, Hantei, Kiken"
                className="w-full px-3 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] disabled:opacity-40 focus:outline-none focus:border-[#B9954D]"
              />
            </div>
          </div>

          {/* DUAL-AUTHORIZATION GATE WITH SESSION PERSISTENCE */}
          <div className="rounded-[16px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#D8D0C2] dark:border-[#302D28] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-[#A7833D] dark:text-[#D4AF63]">
                <Lock className="w-4 h-4 shrink-0" aria-hidden="true" />
                Dual-Authorization Required (Anti-Match-Fixing)
              </div>
              <button
                type="button"
                onClick={onOpenSecuritySettings}
                className="text-[11px] font-semibold text-[#4776AD] dark:text-[#75ACE8] hover:underline"
              >
                Password Settings / Forgot TM?
              </button>
            </div>

            {!dualAuthReady ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/35 p-3">
                <div className="flex items-center gap-2 text-xs text-[#27251F] dark:text-[#F5F2EB]">
                  <ShieldAlert className="w-4 h-4 text-[#C28A35] dark:text-[#E5AC4E] shrink-0" aria-hidden="true" />
                  <span>
                    Set both the Tatami Manager and Official passwords before manual edits can be saved.
                  </span>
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
                <div className="text-[11px] text-[#32835C] dark:text-[#4BC489] font-semibold flex items-center gap-1.5">
                  <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    Bout lock remembers passwords for this app session until closed.
                  </span>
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

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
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
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] disabled:opacity-50 rounded-[10px] transition-colors"
            >
              {forwardTargetBoutId && <Link2 className="w-3.5 h-3.5" aria-hidden="true" />}
              {saving
                ? 'Verifying & Saving...'
                : forwardTargetBoutId
                  ? 'Save & Connect in Flowchart'
                  : 'Authorize & Save Bout'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
