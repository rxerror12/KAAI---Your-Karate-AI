import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Calendar, CheckCircle2, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import type { Division, DivisionDiscipline, Gender } from '../types';
import { ConfirmModal } from './ConfirmModal';

interface DivisionsViewProps {
  kataDivisions: Division[];
  kumiteDivisions: Division[];
  ageCutoffDate?: string;
  onSetAgeCutoffDate: (cutoffDate: string) => Promise<void>;
  onSaveDivision: (
    payload: {
      discipline: DivisionDiscipline;
      name: string;
      gender: Gender;
      minAge: number;
      maxAge: number;
      maxWeight: number;
    },
    editingId?: string,
  ) => Promise<void>;
  onDeleteDivision: (id: string) => Promise<void>;
  onLoadWkfDefaults: () => Promise<void>;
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
}

export function DivisionsView({
  kataDivisions,
  kumiteDivisions,
  ageCutoffDate = '',
  onSetAgeCutoffDate,
  onSaveDivision,
  onDeleteDivision,
  onLoadWkfDefaults,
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

  function openAddModal(discipline: DivisionDiscipline) {
    if (!requireCutoffDateOrWarn()) return;
    setFormError(null);
    setModalForm({
      discipline,
      name: '',
      gender: 'Male',
      minAge: '',
      maxAge: '',
      maxWeight: discipline === 'kumite' ? '0' : '0',
    });
  }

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
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!modalForm) return;
    if (!requireCutoffDateOrWarn()) return;
    const minAge = parseInt(modalForm.minAge, 10);
    const maxAge = parseInt(modalForm.maxAge, 10);
    const maxWeight =
      modalForm.discipline === 'kumite' ? parseFloat(modalForm.maxWeight) || 0 : 0;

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
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white">
            Division Configuration
          </h1>
          <p className="text-sm text-slate-400 mt-1">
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
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Load WKF Standard Divisions
          </button>
          <button
            type="button"
            onClick={() => setConfirmAction({ type: 'clearAll' })}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-red-300 bg-red-950/50 hover:bg-red-900/60 border border-red-900/70 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Clear All
          </button>
        </div>
      </div>

      {/* MANDATORY AGE CUT-OFF DATE CARD */}
      <section
        className={`rounded-xl border p-5 transition-colors ${
          hasCutoffDate
            ? 'bg-[#111827] border-emerald-700/60'
            : 'bg-amber-950/25 border-amber-500/80'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div
              className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${
                hasCutoffDate
                  ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                  : 'bg-amber-500/15 border-amber-500/60 text-amber-300'
              }`}
            >
              <Calendar className="w-4 h-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-extrabold text-white">
                  Tournament Age Cut-Off Date
                </h2>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wider border ${
                    hasCutoffDate
                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                      : 'bg-rose-500/20 border-rose-500/60 text-rose-300'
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
              <p className="text-xs text-slate-400 mt-1">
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
              className={`px-3 py-2 text-xs bg-slate-950 border rounded-lg font-mono-tabular font-bold focus:outline-none ${
                hasCutoffDate
                  ? 'border-emerald-700/70 text-emerald-300 focus:border-emerald-400'
                  : 'border-amber-500 text-amber-300 focus:border-amber-400'
              }`}
            />
            <button
              type="submit"
              disabled={savingCutoff || !cutoffInput.trim()}
              className="px-3.5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
            >
              {savingCutoff ? 'Applying...' : hasCutoffDate && cutoffInput.trim() === (ageCutoffDate || '').trim() ? 'Applied' : 'Apply Date'}
            </button>
          </form>
        </div>

        {cutoffError && (
          <div className="mt-3 rounded-lg bg-rose-950/70 border border-rose-700 px-3.5 py-2 text-xs text-rose-200 font-semibold">
            {cutoffError}
          </div>
        )}
      </section>

      {/* KATA DIVISIONS */}
      <section className="rounded-xl bg-[#111827] border border-slate-800 p-6">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <h2 className="text-base font-bold text-violet-300">Kata Divisions</h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
              {kataDivisions.length} active categories
            </p>
          </div>
          <button
            type="button"
            onClick={() => openAddModal('kata')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add Kata Division
          </button>
        </div>

        <div className="overflow-x-auto scrollbar-thin mt-3">
          {kataDivisions.length > 0 ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-medium text-slate-400 border-b border-slate-800">
                  <th className="py-2.5 pr-4">Division Name</th>
                  <th className="py-2.5 pr-4">Gender</th>
                  <th className="py-2.5 pr-4 text-right">Min Age</th>
                  <th className="py-2.5 pr-4 text-right">Max Age</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {kataDivisions.map((div) => (
                  <tr key={div.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-2.5 pr-4 font-semibold text-slate-100">{div.name}</td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`text-xs font-semibold ${
                          div.gender === 'Male' ? 'text-blue-400' : 'text-rose-400'
                        }`}
                      >
                        {div.gender}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono-tabular text-slate-300">
                      {div.minAge}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono-tabular text-slate-300">
                      {div.maxAge >= 999 ? '∞' : div.maxAge}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEditModal(div)}
                        aria-label={`Edit ${div.name}`}
                        className="p-1.5 text-slate-400 hover:text-blue-400 transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({ type: 'delete', id: div.id, name: div.name })
                        }
                        aria-label={`Delete ${div.name}`}
                        className="p-1.5 text-slate-400 hover:text-red-400 transition-colors ml-1"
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
              <p className="text-sm text-slate-400">No Kata divisions configured.</p>
              <button
                type="button"
                onClick={() => openAddModal('kata')}
                className="mt-3 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
              >
                Create First Kata Division
              </button>
            </div>
          )}
        </div>
      </section>

      {/* KUMITE DIVISIONS */}
      <section className="rounded-xl bg-[#111827] border border-slate-800 p-6">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <h2 className="text-base font-bold text-red-300">Kumite Divisions</h2>
            <p className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
              {kumiteDivisions.length} active weight categories
            </p>
          </div>
          <button
            type="button"
            onClick={() => openAddModal('kumite')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add Kumite Division
          </button>
        </div>

        <div className="overflow-x-auto scrollbar-thin mt-3">
          {kumiteDivisions.length > 0 ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-medium text-slate-400 border-b border-slate-800">
                  <th className="py-2.5 pr-4">Division Name</th>
                  <th className="py-2.5 pr-4">Gender</th>
                  <th className="py-2.5 pr-4 text-right">Min Age</th>
                  <th className="py-2.5 pr-4 text-right">Max Age</th>
                  <th className="py-2.5 pr-4 text-right">Weight Limit</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {kumiteDivisions.map((div) => (
                  <tr key={div.id} className="hover:bg-slate-800/40 transition-colors">
                    <td className="py-2.5 pr-4 font-semibold text-slate-100">{div.name}</td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`text-xs font-semibold ${
                          div.gender === 'Male' ? 'text-blue-400' : 'text-rose-400'
                        }`}
                      >
                        {div.gender}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono-tabular text-slate-300">
                      {div.minAge}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono-tabular text-slate-300">
                      {div.maxAge >= 999 ? '∞' : div.maxAge}
                    </td>
                    <td className="py-2.5 pr-4 text-right font-mono-tabular text-slate-300">
                      {div.maxWeight === 0 ? 'Open' : `-${div.maxWeight} kg`}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEditModal(div)}
                        aria-label={`Edit ${div.name}`}
                        className="p-1.5 text-slate-400 hover:text-blue-400 transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmAction({ type: 'delete', id: div.id, name: div.name })
                        }
                        aria-label={`Delete ${div.name}`}
                        className="p-1.5 text-slate-400 hover:text-red-400 transition-colors ml-1"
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
              <p className="text-sm text-slate-400">No Kumite divisions configured.</p>
              <button
                type="button"
                onClick={() => openAddModal('kumite')}
                className="mt-3 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setModalForm(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="division-modal-title"
            className="w-full max-w-lg rounded-xl bg-[#111827] border border-slate-800 p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-slate-800">
              <h2 id="division-modal-title" className="text-lg font-bold text-white">
                {modalForm.editingId ? 'Edit' : 'Add'}{' '}
                {modalForm.discipline === 'kata' ? 'Kata' : 'Kumite'} Division
              </h2>
              <button
                type="button"
                onClick={() => setModalForm(null)}
                aria-label="Close modal"
                className="p-1 text-slate-400 hover:text-white rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 mt-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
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
                  className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Gender
                  </label>
                  <select
                    value={modalForm.gender}
                    onChange={(e) =>
                      setModalForm({ ...modalForm, gender: e.target.value as Gender })
                    }
                    className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Min Age
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    required
                    value={modalForm.minAge}
                    onChange={(e) => setModalForm({ ...modalForm, minAge: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Max Age (999 for Open)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    required
                    value={modalForm.maxAge}
                    onChange={(e) => setModalForm({ ...modalForm, maxAge: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-blue-500"
                  />
                </div>

                {modalForm.discipline === 'kumite' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">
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
                      className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-blue-500"
                    />
                  </div>
                )}
              </div>

              {formError && (
                <div className="text-xs text-red-300 bg-red-950/60 border border-red-800 rounded-lg px-3 py-2">
                  {formError}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setModalForm(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors"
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
