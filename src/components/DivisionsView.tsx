import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Calendar, CheckCircle2, Pencil, Plus, RotateCcw, Trash2, Users, X } from 'lucide-react';
import type { Division, DivisionDiscipline, Gender } from '../types';
import { ConfirmModal } from './ConfirmModal';

interface DivisionsViewProps {
  kataDivisions: Division[];
  kumiteDivisions: Division[];
  ageCutoffDate?: string;
  teamEventsEnabled?: boolean;
  onSetAgeCutoffDate: (cutoffDate: string) => Promise<void>;
  onSaveDivision: (
    payload: {
      discipline: DivisionDiscipline;
      name: string;
      gender: Gender;
      minAge: number;
      maxAge: number;
      maxWeight: number;
      isTeam?: boolean;
      teamSize?: number;
    },
    editingId?: string,
  ) => Promise<void>;
  onDeleteDivision: (id: string) => Promise<void>;
  onLoadWkfDefaults: () => Promise<void>;
  onLoadTeamWkfDefaults?: () => Promise<void>;
  onClearAllDivisions: () => Promise<void>;
}

interface DivisionFormState {
  discipline: DivisionDiscipline;
  editingId?: string;
  name: string;
  gender: Gender;
  minAge: string;
  maxAge: string;
  maxWeight: string;
  isTeam: boolean;
  teamSize: number;
}

export function DivisionsView({
  kataDivisions,
  kumiteDivisions,
  ageCutoffDate = '',
  teamEventsEnabled = true,
  onSetAgeCutoffDate,
  onSaveDivision,
  onDeleteDivision,
  onLoadWkfDefaults,
  onLoadTeamWkfDefaults,
  onClearAllDivisions,
}: DivisionsViewProps) {
  const [modalForm, setModalForm] = useState<DivisionFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingCutoff, setSavingCutoff] = useState(false);
  const [cutoffInput, setCutoffInput] = useState(ageCutoffDate);
  const [cutoffError, setCutoffError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<
    | { type: 'delete'; id: string; name: string }
    | { type: 'clearAll' }
    | { type: 'loadWkf' }
    | null
  >(null);
  const cutoffInputRef = useRef<HTMLInputElement>(null);

  const lastSavedCutoffRef = useRef(ageCutoffDate || '');

  useEffect(() => {
    lastSavedCutoffRef.current = ageCutoffDate || '';
    setCutoffInput(ageCutoffDate || '');
    if (ageCutoffDate?.trim()) {
      setCutoffError(null);
    }
  }, [ageCutoffDate]);

  useEffect(() => {
    if (!modalForm) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setModalForm(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modalForm]);

  function isValidCutoffDateString(val: string): boolean {
    const clean = val.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false;
    const year = Number(clean.slice(0, 4));
    return year >= 1900 && year <= 2100;
  }

  const hasCutoffDate = Boolean(ageCutoffDate?.trim());

  async function handleSaveCutoffDate(val: string) {
    const clean = val.trim();
    if (!clean) {
      setCutoffError('Age Cut-Off Date is mandatory and cannot be empty.');
      return;
    }
    if (!isValidCutoffDateString(clean)) {
      setCutoffError('Please enter a complete valid date (YYYY-MM-DD).');
      return;
    }
    if (clean === lastSavedCutoffRef.current) {
      setCutoffError(null);
      return;
    }
    lastSavedCutoffRef.current = clean;
    setSavingCutoff(true);
    setCutoffError(null);
    try {
      await onSetAgeCutoffDate(clean);
    } catch (err) {
      lastSavedCutoffRef.current = ageCutoffDate || '';
      setCutoffError(err instanceof Error ? err.message : 'Failed to save age cut-off date.');
    } finally {
      setSavingCutoff(false);
    }
  }

  function requireCutoffDateOrWarn(): boolean {
    if (hasCutoffDate) {
      setCutoffError(null);
      return true;
    }
    if (isValidCutoffDateString(cutoffInput)) {
      void handleSaveCutoffDate(cutoffInput);
      return true;
    }
    setCutoffError(
      'Tournament Age Cut-Off Date is mandatory. Please select the cut-off date before configuring divisions.',
    );
    cutoffInputRef.current?.focus();
    return false;
  }

  function openAddModal(discipline: DivisionDiscipline, presetTeam = false) {
    if (!requireCutoffDateOrWarn()) return;
    setFormError(null);
    setModalForm({
      discipline,
      name: '',
      gender: 'Male',
      minAge: presetTeam ? '18' : '',
      maxAge: presetTeam ? '999' : '',
      maxWeight: '0',
      isTeam: presetTeam,
      teamSize: 3,
    });
  }

  const soloKataDivisions = kataDivisions.filter((d) => !d.isTeam);
  const soloKumiteDivisions = kumiteDivisions.filter((d) => !d.isTeam);
  const teamKataDivisions = kataDivisions.filter((d) => Boolean(d.isTeam));
  const teamKumiteDivisions = kumiteDivisions.filter((d) => Boolean(d.isTeam));
  const allTeamDivisions = [...teamKataDivisions, ...teamKumiteDivisions];

  function openEditModal(div: Division) {
    setFormError(null);
    setModalForm({
      discipline: div.discipline,
      editingId: div.id,
      name: div.name,
      gender: div.gender,
      minAge: String(div.minAge),
      maxAge: String(div.maxAge),
      maxWeight: String(div.maxWeight),
      isTeam: Boolean(div.isTeam),
      teamSize: div.teamSize ?? 3,
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!modalForm) return;
    if (!requireCutoffDateOrWarn()) return;
    const minAge = parseInt(modalForm.minAge, 10);
    const maxAge = parseInt(modalForm.maxAge, 10);
    const maxWeight =
      modalForm.discipline === 'kumite' && !modalForm.isTeam
        ? parseFloat(modalForm.maxWeight) || 0
        : 0;

    if (!modalForm.name.trim() || Number.isNaN(minAge) || Number.isNaN(maxAge)) {
      setFormError('Please fill in division name, minimum age, and maximum age.');
      return;
    }
    if (minAge < 0 || maxAge < minAge) {
      setFormError('Maximum age must be greater than or equal to minimum age.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await onSaveDivision(
        {
          discipline: modalForm.discipline,
          name: modalForm.name.trim(),
          gender: modalForm.gender,
          minAge,
          maxAge,
          maxWeight,
          isTeam: modalForm.isTeam,
          teamSize: modalForm.isTeam ? modalForm.teamSize : undefined,
        },
        modalForm.editingId,
      );
      setModalForm(null);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save division.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] md:text-[30px] font-bold tracking-tight text-[#27251F] dark:text-[#F5F2EB]">
            Division Configuration
          </h1>
          <p className="text-[13px] md:text-[14px] text-[#716D65] dark:text-[#A8A298] mt-1">
            Set the mandatory age cut-off date and manage Kata/Kumite categories. Athletes are automatically allocated based on cut-off age, gender, and weight.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => {
              if (!requireCutoffDateOrWarn()) return;
              setConfirmAction({ type: 'loadWkf' });
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors whitespace-nowrap shrink-0 shadow-[0_1px_2px_rgba(39,37,31,0.04)]"
          >
            <RotateCcw className="w-3.5 h-3.5 text-[#716D65] dark:text-[#A8A298]" aria-hidden="true" />
            Load WKF Standard Divisions
          </button>
          <button
            type="button"
            onClick={() => setConfirmAction({ type: 'clearAll' })}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#C83E35] dark:text-[#F26B61] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#C83E35]/8 border border-[#C83E35]/35 rounded-[10px] transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Clear All
          </button>
        </div>
      </div>

      {/* MANDATORY AGE CUT-OFF DATE CARD */}
      <section
        className={`rounded-[16px] border p-5 transition-colors shadow-[0_1px_3px_rgba(39,37,31,0.04)] ${
          hasCutoffDate
            ? 'bg-[#FFFDF9] dark:bg-[#111111] border-[#32835C]/40'
            : 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#C28A35]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`w-9 h-9 rounded-[10px] border flex items-center justify-center shrink-0 ${
                hasCutoffDate
                  ? 'bg-[#32835C]/10 border-[#32835C]/30 text-[#32835C] dark:text-[#4BC489]'
                  : 'bg-[#C28A35]/15 border-[#C28A35]/45 text-[#9C6C22] dark:text-[#EAB354]'
              }`}
            >
              <Calendar className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-[15px] font-bold text-[#27251F] dark:text-[#F5F2EB]">
                  Tournament Age Cut-Off Date
                </h2>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] text-[10px] font-bold uppercase tracking-wider border ${
                    hasCutoffDate
                      ? 'bg-[#32835C]/10 border-[#32835C]/35 text-[#32835C] dark:text-[#4BC489]'
                      : 'bg-[#C83E35]/10 border-[#C83E35]/35 text-[#C83E35] dark:text-[#F26B61]'
                  }`}
                >
                  {hasCutoffDate ? (
                    <>
                      <CheckCircle2 className="w-3 h-3" />
                      Mandatory Set ({ageCutoffDate})
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="w-3 h-3" />
                      Mandatory · Required
                    </>
                  )}
                </span>
              </div>
              <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-1">
                Required before adding divisions, registering athletes, or generating brackets. Every athlete&apos;s age &amp; category is calculated as of this date.
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveCutoffDate(cutoffInput);
            }}
            className="flex items-center gap-2"
          >
            <input
              ref={cutoffInputRef}
              type="date"
              required
              aria-label="Mandatory Tournament Age Cut-Off Date"
              value={cutoffInput}
              onChange={(e) => {
                const nextVal = e.target.value;
                setCutoffInput(nextVal);
                if (isValidCutoffDateString(nextVal)) {
                  void handleSaveCutoffDate(nextVal);
                }
              }}
              onBlur={() => {
                if (isValidCutoffDateString(cutoffInput) && cutoffInput.trim() !== (ageCutoffDate || '').trim()) {
                  void handleSaveCutoffDate(cutoffInput);
                }
              }}
              className={`px-3 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border rounded-[10px] font-mono-tabular font-bold focus:outline-none ${
                hasCutoffDate
                  ? 'border-[#32835C]/50 text-[#32835C] dark:text-[#4BC489] focus:border-[#32835C]'
                  : 'border-[#C28A35] text-[#27251F] dark:text-[#F5F2EB] focus:border-[#B9954D]'
              }`}
            />
            <button
              type="submit"
              disabled={savingCutoff || !cutoffInput.trim()}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] disabled:opacity-40 rounded-[10px] transition-colors whitespace-nowrap"
            >
              {savingCutoff ? 'Applying...' : hasCutoffDate && cutoffInput.trim() === (ageCutoffDate || '').trim() ? 'Applied' : 'Apply Date'}
            </button>
          </form>
        </div>

        {cutoffError && (
          <div className="mt-3 rounded-[10px] bg-[#C83E35]/10 border border-[#C83E35]/35 px-3.5 py-2 text-xs text-[#C83E35] dark:text-[#F26B61] font-semibold">
            {cutoffError}
          </div>
        )}
      </section>

      {/* TEAM EVENTS (TEAM KATA & TEAM KUMITE) */}
      {teamEventsEnabled && (
        <section className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#14161B] border border-[#B9954D]/55 dark:border-[#D4AF37]/45 p-6 shadow-[0_2px_10px_rgba(185,149,77,0.08)]">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#EEE9E0] dark:border-[#262A33]">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-[10px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#B9954D]/45 dark:border-[#D4AF37]/40 flex items-center justify-center shrink-0 mt-0.5">
                <Users className="w-4 h-4 text-[#8A692B] dark:text-[#D4AF37]" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-[18px] font-bold text-[#27251F] dark:text-[#F5F2EB]">
                  Team Events (Team Kata &amp; Team Kumite)
                </h2>
                <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-0.5 font-mono-tabular">
                  {teamKataDivisions.length} Team Kata · {teamKumiteDivisions.length} Team Kumite active · Manage toggle in Settings
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onLoadTeamWkfDefaults && (
                <button
                  type="button"
                  onClick={() => {
                    if (!requireCutoffDateOrWarn()) return;
                    void onLoadTeamWkfDefaults();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#8A692B] dark:text-[#DFBE76] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#B9954D]/45 rounded-[10px] transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  Load Team Divisions
                </button>
              )}
              <button
                type="button"
                onClick={() => openAddModal('kata', true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add Team Kata
              </button>
              <button
                type="button"
                onClick={() => openAddModal('kumite', true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#2861CE] hover:bg-[#1F50B0] rounded-[10px] transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                Add Team Kumite
              </button>
            </div>
          </div>

          <div className="overflow-x-auto scrollbar-thin mt-3">
            {allTeamDivisions.length > 0 ? (
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-left text-[12px] font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#0C0D10] border-b border-[#E8E2D8] dark:border-[#262A33]">
                    <th className="py-2.5 px-3 rounded-l-[8px]">Team Event Name</th>
                    <th className="py-2.5 pr-4">Type</th>
                    <th className="py-2.5 pr-4">Gender</th>
                    <th className="py-2.5 pr-4 text-right">Squad Size</th>
                    <th className="py-2.5 pr-4 text-right">Age Range</th>
                    <th className="py-2.5 px-3 text-right rounded-r-[8px]">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1B1A17]">
                  {allTeamDivisions.map((div) => (
                    <tr key={div.id} className="h-12 hover:bg-[#F7F4ED]/80 dark:hover:bg-[#1C1F26] transition-colors">
                      <td className="py-2.5 px-3 font-semibold text-[#27251F] dark:text-[#F3F4F6]">
                        {div.name}
                      </td>
                      <td className="py-2.5 pr-4 text-xs font-bold uppercase tracking-wide whitespace-nowrap">
                        <span
                          className={
                            div.discipline === 'kata'
                              ? 'text-[#8A692B] dark:text-[#D4AF37]'
                              : 'text-[#2861CE] dark:text-[#6CA2FF]'
                          }
                        >
                          {div.discipline === 'kata' ? 'Team Kata' : 'Team Kumite'}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4">
                        <span className="text-xs font-semibold text-[#4B463F] dark:text-[#E5E7EB]">
                          {div.gender}
                        </span>
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono-tabular text-[#716D65] dark:text-[#A8A298] whitespace-nowrap">
                        {div.discipline === 'kata' ? `${div.teamSize ?? 3} Athletes` : `${div.teamSize ?? 3}v${div.teamSize ?? 3}`}
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono-tabular text-[#716D65] dark:text-[#A8A298] whitespace-nowrap">
                        {div.minAge}–{div.maxAge >= 999 ? '∞' : div.maxAge}
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditModal(div)}
                          aria-label={`Edit ${div.name}`}
                          className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#B9954D] rounded-[8px] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({ type: 'delete', id: div.id, name: div.name })
                          }
                          aria-label={`Delete ${div.name}`}
                          className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#C83E35] rounded-[8px] hover:bg-[#C83E35]/10 transition-colors ml-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <div className="py-7 text-center space-y-2.5">
                <p className="text-sm text-[#716D65] dark:text-[#A8A298]">
                  No Team Kata or Team Kumite divisions added yet.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {onLoadTeamWkfDefaults && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!requireCutoffDateOrWarn()) return;
                        void onLoadTeamWkfDefaults();
                      }}
                      className="px-4 py-2 text-xs font-bold text-white dark:text-[#0C0D10] bg-[#B9954D] dark:bg-[#D4AF37] hover:bg-[#A7833D] dark:hover:bg-[#E0BD4D] rounded-[10px] transition-colors"
                    >
                      Load 8 WKF Team Divisions
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openAddModal('kata', true)}
                    className="px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px]"
                  >
                    + Custom Team Kata
                  </button>
                  <button
                    type="button"
                    onClick={() => openAddModal('kumite', true)}
                    className="px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px]"
                  >
                    + Custom Team Kumite
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* KATA DIVISIONS */}
      <section className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
          <div>
            <h2 className="text-[18px] font-bold text-[#27251F] dark:text-[#F5F2EB]">
              Individual Kata Divisions
            </h2>
            <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-0.5 font-mono-tabular">
              {soloKataDivisions.length} active categories
            </p>
          </div>
          <button
            type="button"
            onClick={() => openAddModal('kata', false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add Kata Division
          </button>
        </div>

        <div className="overflow-x-auto scrollbar-thin mt-3">
          {soloKataDivisions.length > 0 ? (
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[12px] font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#14161B] border-b border-[#E8E2D8] dark:border-[#262A33]">
                  <th className="py-2.5 px-3 rounded-l-[8px]">Division Name</th>
                  <th className="py-2.5 pr-4">Gender</th>
                  <th className="py-2.5 pr-4 text-right">Min Age</th>
                  <th className="py-2.5 pr-4 text-right">Max Age</th>
                  <th className="py-2.5 px-3 text-right rounded-r-[8px]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1B1A17]">
                {soloKataDivisions.map((div) => (
                  <tr key={div.id} className="h-12 hover:bg-[#F7F4ED]/80 dark:hover:bg-[#1C1F26] transition-colors">
                    <td className="py-2.5 px-3 font-semibold text-[#27251F] dark:text-[#F3F4F6]">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span>{div.name}</span>
                        {div.isTeam && (
                          <span className="px-1.5 py-0.5 rounded-[5px] text-[10px] font-bold uppercase tracking-wider bg-[#D4AF37]/15 text-[#9C6C22] dark:text-[#D4AF37] border border-[#D4AF37]/40">
                            TEAM · {div.teamSize ?? 3}P
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 pr-4">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-[6px] text-[11px] font-semibold bg-[#EFECE6] text-[#4B463F] dark:bg-[#22262E] dark:text-[#E5E7EB]">
                        {div.gender}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                      {div.minAge}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                      {div.maxAge >= 999 ? '∞' : div.maxAge}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEditModal(div)}
                        aria-label={`Edit ${div.name}`}
                        className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#B9954D] rounded-[8px] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({ type: 'delete', id: div.id, name: div.name })
                        }
                        aria-label={`Delete ${div.name}`}
                        className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#C83E35] rounded-[8px] hover:bg-[#C83E35]/10 transition-colors ml-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="py-8 text-center">
              <p className="text-sm text-[#716D65] dark:text-[#A8A298]">No Kata divisions configured.</p>
              <button
                type="button"
                onClick={() => openAddModal('kata')}
                className="mt-3 px-4 py-2 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors"
              >
                Create First Kata Division
              </button>
            </div>
          )}
        </div>
      </section>

      {/* KUMITE DIVISIONS */}
      <section className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
          <div>
            <h2 className="text-[18px] font-bold text-[#27251F] dark:text-[#F5F2EB]">
              Individual Kumite Divisions
            </h2>
            <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-0.5 font-mono-tabular">
              {soloKumiteDivisions.length} active weight categories
            </p>
          </div>
          <button
            type="button"
            onClick={() => openAddModal('kumite', false)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add Kumite Division
          </button>
        </div>

        <div className="overflow-x-auto scrollbar-thin mt-3">
          {soloKumiteDivisions.length > 0 ? (
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[12px] font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#14161B] border-b border-[#E8E2D8] dark:border-[#262A33]">
                  <th className="py-2.5 px-3 rounded-l-[8px]">Division Name</th>
                  <th className="py-2.5 pr-4">Gender</th>
                  <th className="py-2.5 pr-4 text-right">Min Age</th>
                  <th className="py-2.5 pr-4 text-right">Max Age</th>
                  <th className="py-2.5 pr-4 text-right">Weight Limit</th>
                  <th className="py-2.5 px-3 text-right rounded-r-[8px]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1B1A17]">
                {soloKumiteDivisions.map((div) => (
                  <tr key={div.id} className="h-12 hover:bg-[#F7F4ED]/80 dark:hover:bg-[#1C1F26] transition-colors">
                    <td className="py-2.5 px-3 font-semibold text-[#27251F] dark:text-[#F3F4F6]">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span>{div.name}</span>
                        {div.isTeam && (
                          <span className="px-1.5 py-0.5 rounded-[5px] text-[10px] font-bold uppercase tracking-wider bg-[#D4AF37]/15 text-[#9C6C22] dark:text-[#D4AF37] border border-[#D4AF37]/40">
                            TEAM · {div.teamSize ?? 3}v{div.teamSize ?? 3}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 pr-4">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-[6px] text-[11px] font-semibold bg-[#EFECE6] text-[#4B463F] dark:bg-[#22262E] dark:text-[#E5E7EB]">
                        {div.gender}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                      {div.minAge}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                      {div.maxAge >= 999 ? '∞' : div.maxAge}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                      {div.maxWeight === 0 ? 'Open' : `-${div.maxWeight} kg`}
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEditModal(div)}
                        aria-label={`Edit ${div.name}`}
                        className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#B9954D] rounded-[8px] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({ type: 'delete', id: div.id, name: div.name })
                        }
                        aria-label={`Delete ${div.name}`}
                        className="p-1.5 text-[#716D65] dark:text-[#A8A298] hover:text-[#C83E35] rounded-[8px] hover:bg-[#C83E35]/10 transition-colors ml-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="py-8 text-center">
              <p className="text-sm text-[#716D65] dark:text-[#A8A298]">No Kumite divisions configured.</p>
              <button
                type="button"
                onClick={() => openAddModal('kumite')}
                className="mt-3 px-4 py-2 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors"
              >
                Create First Kumite Division
              </button>
            </div>
          )}
        </div>
      </section>

      {/* ADD / EDIT DIVISION MODAL */}
      {modalForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4"
          onClick={() => setModalForm(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="division-modal-title"
            className="w-full max-w-lg rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_24px_60px_rgba(39,37,31,0.16)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
              <h2 id="division-modal-title" className="text-lg font-bold text-[#27251F] dark:text-[#F5F2EB]">
                {modalForm.editingId ? 'Edit' : 'Add'}{' '}
                {modalForm.discipline === 'kata' ? 'Kata' : 'Kumite'} Division
              </h2>
              <button
                type="button"
                onClick={() => setModalForm(null)}
                aria-label="Close modal"
                className="p-1 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] rounded-[8px] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 mt-4">
              <div>
                <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                  Division Name
                </label>
                <input
                  type="text"
                  required
                  value={modalForm.name}
                  onChange={(e) => setModalForm({ ...modalForm, name: e.target.value })}
                  placeholder={
                    modalForm.discipline === 'kata'
                      ? 'e.g. Cadet Male Kata (14-15)'
                      : 'e.g. Cadet Male Kumite -57kg'
                  }
                  className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                    Gender
                  </label>
                  <select
                    value={modalForm.gender}
                    onChange={(e) =>
                      setModalForm({ ...modalForm, gender: e.target.value as Gender })
                    }
                    className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    {modalForm.isTeam && <option value="Mixed">Mixed</option>}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                    Min Age
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    required
                    value={modalForm.minAge}
                    onChange={(e) => setModalForm({ ...modalForm, minAge: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular focus:outline-none focus:border-[#B9954D]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                    Max Age (999 for Open)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    required
                    value={modalForm.maxAge}
                    onChange={(e) => setModalForm({ ...modalForm, maxAge: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular focus:outline-none focus:border-[#B9954D]"
                  />
                </div>

                {modalForm.discipline === 'kumite' && !modalForm.isTeam && (
                  <div>
                    <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                      Max Weight in kg (0 = Open)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={modalForm.maxWeight}
                      onChange={(e) =>
                        setModalForm({ ...modalForm, maxWeight: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular focus:outline-none focus:border-[#B9954D]"
                    />
                  </div>
                )}
              </div>

              {(teamEventsEnabled || modalForm.isTeam) && (
                <div className="rounded-[12px] bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3 flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                    <input
                      type="checkbox"
                      checked={modalForm.isTeam}
                      onChange={(e) =>
                        setModalForm({
                          ...modalForm,
                          isTeam: e.target.checked,
                          gender: e.target.checked ? modalForm.gender : modalForm.gender === 'Mixed' ? 'Male' : modalForm.gender,
                        })
                      }
                      className="rounded border-[#D8D0C2] accent-[#D4AF37]"
                    />
                    Team Event ({modalForm.discipline === 'kata' ? 'Team Kata' : 'Team Kumite'})
                  </label>

                  {modalForm.isTeam && (
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-[#716D65] dark:text-[#9CA3AF]">Squad Size</span>
                      <select
                        value={modalForm.teamSize}
                        onChange={(e) =>
                          setModalForm({ ...modalForm, teamSize: Number(e.target.value) })
                        }
                        className="px-2.5 py-1 text-xs rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB]"
                      >
                        <option value={3}>3 Athletes</option>
                        <option value={5}>5 Athletes</option>
                      </select>
                    </div>
                  )}
                </div>
              )}

              {formError && (
                <div className="text-xs text-[#C83E35] dark:text-[#F26B61] bg-[#C83E35]/10 border border-[#C83E35]/35 rounded-[10px] px-3 py-2">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setModalForm(null)}
                  className="px-4 py-2 text-sm font-medium text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] disabled:opacity-50 rounded-[10px] transition-colors"
                >
                  {saving ? 'Saving...' : 'Save Division'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CONFIRMATION MODAL */}
      <ConfirmModal
        open={confirmAction !== null}
        title={
          confirmAction?.type === 'delete'
            ? 'Delete Division'
            : confirmAction?.type === 'clearAll'
              ? 'Clear All Divisions'
              : 'Load WKF Standard Divisions'
        }
        message={
          confirmAction?.type === 'delete'
            ? `Delete "${confirmAction.name}"? All registered athletes will have their assigned divisions recalculated.`
            : confirmAction?.type === 'clearAll'
              ? 'Remove all Kata and Kumite divisions? Athletes will remain registered and can be reassigned once new divisions are added.'
              : 'Add missing WKF standard Kata and Kumite divisions to your configuration and recalculate athlete placements?'
        }
        confirmLabel={
          confirmAction?.type === 'delete'
            ? 'Delete'
            : confirmAction?.type === 'clearAll'
              ? 'Clear All'
              : 'Load Presets'
        }
        danger={confirmAction?.type === 'delete' || confirmAction?.type === 'clearAll'}
        onCancel={() => setConfirmAction(null)}
        onConfirm={async () => {
          const action = confirmAction;
          setConfirmAction(null);
          if (!action) return;
          if (action.type === 'delete') await onDeleteDivision(action.id);
          else if (action.type === 'clearAll') await onClearAllDivisions();
          else if (action.type === 'loadWkf') await onLoadWkfDefaults();
        }}
      />
    </div>
  );
}
