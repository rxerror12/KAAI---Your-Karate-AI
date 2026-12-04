import { useEffect, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  QrCode,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  Athlete,
  AthleteDiscipline,
  BulkAthleteInput,
  Gender,
  TournamentState,
} from '../types';
import { getAthletePassCode, getStoredQrBaseUrl } from '../utils/athleteStats';
import { announcePlayerName } from '../utils/audio';
import {
  ATHLETE_IMPORT_FIELDS,
  type AthleteImportField,
  type ColumnMappingSource,
  parseDisciplineFlexible,
  parseGenderFlexible,
  parseWeightFlexible,
  smartMapSpreadsheetColumns,
} from '../utils/excelImportMapper';
import { downloadAthleteQrPassesPdf } from '../utils/pdfPassesAndCerts';
import {
  downloadIdCardsPdf,
  loadAthletePhotos,
  loadIdCardSettings,
  loadIdTemplateImage,
} from '../utils/idCardStudio';
import { getSampleAthletes } from '../utils/sampleAthletes';
import { calcAge, parseDateFlexible } from '../utils/tournament';
import { AthleteQrModal } from './AthleteQrModal';
import { ConfirmModal } from './ConfirmModal';

interface AthletesViewProps {
  athletes: Athlete[];
  state: TournamentState;
  qrCheckInEnabled: boolean;
  qrPassesEnabled: boolean;
  defaultQrMode: 'smart-link' | 'offline-text';
  onAddAthlete: (payload: BulkAthleteInput) => Promise<void>;
  onUpdateAthlete: (id: string, payload: BulkAthleteInput) => Promise<void>;
  onBulkAddAthletes: (items: BulkAthleteInput[]) => Promise<number>;
  onDeleteAthlete: (id: string) => Promise<void>;
  onClearAllAthletes: () => Promise<void>;
  onToggleCheckIn: (athleteId: string, checkedIn: boolean) => Promise<void>;
  onOpenInlineProfile: (athleteId: string) => void;
  onOpenCheckInDesk: () => void;
  onOpenIdCards?: () => void;
  onGoToDivisions?: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function AthletesView({
  athletes,
  state,
  qrCheckInEnabled,
  qrPassesEnabled,
  defaultQrMode,
  onAddAthlete,
  onUpdateAthlete,
  onBulkAddAthletes,
  onDeleteAthlete,
  onClearAllAthletes,
  onToggleCheckIn,
  onOpenInlineProfile,
  onOpenCheckInDesk,
  onOpenIdCards,
  onGoToDivisions,
  onNotify,
}: AthletesViewProps) {
  const [name, setName] = useState('');
  const [dob, setDob] = useState('');
  const [gender, setGender] = useState<Gender>('Male');
  const [weight, setWeight] = useState('');
  const [dojo, setDojo] = useState('');
  const [discipline, setDiscipline] = useState<AthleteDiscipline>('Kata');
  const [submitting, setSubmitting] = useState(false);

  const [dragActive, setDragActive] = useState(false);
  const [analyzingImport, setAnalyzingImport] = useState(false);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [lastMappedNotes, setLastMappedNotes] = useState<string[]>([]);
  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    headers: string[];
    rows: Array<Record<string, unknown>>;
    mapping: Record<AthleteImportField, string | null>;
    sources: Partial<Record<AthleteImportField, ColumnMappingSource>>;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [disciplineFilter, setDisciplineFilter] = useState<'all' | AthleteDiscipline>('all');
  const [checkInFilter, setCheckInFilter] = useState<'all' | 'checked-in' | 'pending'>('all');
  const [qrAthlete, setQrAthlete] = useState<Athlete | null>(null);
  const [printingQrBatch, setPrintingQrBatch] = useState(false);
  const [printingIdCards, setPrintingIdCards] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [editingAthlete, setEditingAthlete] = useState<Athlete | null>(null);
  const [editForm, setEditForm] = useState<{
    name: string;
    dob: string;
    gender: Gender;
    weight: string;
    dojo: string;
    discipline: AthleteDiscipline;
  } | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const hasCutoffDate = Boolean(state.ageCutoffDate?.trim());

  async function handleLoadSampleAthletes() {
    if (!hasCutoffDate) {
      onNotify('Set the mandatory Age Cut-Off Date in Divisions before loading athletes.', 'error');
      return;
    }
    setLoadingSample(true);
    try {
      const existingKeys = new Set(
        athletes.map((a) => `${a.name.trim().toLowerCase()}|${a.dob}`),
      );
      const candidates = getSampleAthletes().filter(
        (s) => !existingKeys.has(`${s.name.trim().toLowerCase()}|${s.dob}`),
      );
      if (candidates.length === 0) {
        onNotify('All 20 sample athletes are already registered.', 'info');
        return;
      }
      const addedCount = await onBulkAddAthletes(candidates);
      onNotify(`Loaded ${addedCount} sample athletes across Cadet, Junior, and Senior divisions.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load sample athletes.', 'error');
    } finally {
      setLoadingSample(false);
    }
  }

  useEffect(() => {
    if (!editingAthlete) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEditingAthlete(null);
        setEditForm(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editingAthlete]);

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!hasCutoffDate) {
      onNotify('Set the mandatory Age Cut-Off Date in Divisions before registering athletes.', 'error');
      return;
    }
    const parsedWeight = parseFloat(weight);
    if (!name.trim() || !dob || Number.isNaN(parsedWeight) || !dojo.trim()) {
      onNotify('Please fill all required athlete fields.', 'error');
      return;
    }
    const age = calcAge(dob);
    if (age === null || age < 0) {
      onNotify('Please enter a valid date of birth.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      await onAddAthlete({
        name: name.trim(),
        dob,
        gender,
        weight: parsedWeight,
        dojo: dojo.trim(),
        discipline,
      });
      setName('');
      setDob('');
      setWeight('');
      setDojo('');
      onNotify(`${name.trim()} added (Age ${age}).`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to add athlete.', 'error');
    } finally {
      setSubmitting(false);
    }
  }

  async function runMappedImport(
    rows: Array<Record<string, unknown>>,
    mapping: Record<AthleteImportField, string | null>,
    sources: Partial<Record<AthleteImportField, ColumnMappingSource>>,
  ) {
    const validRows: BulkAthleteInput[] = [];
    const errors: string[] = [];

    rows.forEach((row, idx) => {
      const rowName = mapping.name ? String(row[mapping.name] ?? '').trim() : '';
      const dobRaw = mapping.dob ? row[mapping.dob] : '';
      const weightRaw = mapping.weight ? row[mapping.weight] : '';
      const genderRaw = mapping.gender ? row[mapping.gender] : '';
      const rowDojo = mapping.dojo ? String(row[mapping.dojo] ?? '').trim() : '';
      const discRaw = mapping.discipline ? row[mapping.discipline] : '';

      if (!rowName) {
        errors.push(`Row ${idx + 2}: Missing name.`);
        return;
      }
      const parsedDob = parseDateFlexible(dobRaw);
      if (!parsedDob) {
        errors.push(`Row ${idx + 2} (${rowName}): Invalid date of birth "${String(dobRaw)}".`);
        return;
      }
      const parsedWeight = parseWeightFlexible(weightRaw);
      if (parsedWeight === null) {
        errors.push(`Row ${idx + 2} (${rowName}): Invalid or missing weight "${String(weightRaw)}".`);
        return;
      }
      if (!rowDojo) {
        errors.push(`Row ${idx + 2} (${rowName}): Missing dojo/club.`);
        return;
      }

      const parsedGender = parseGenderFlexible(genderRaw);
      if (!parsedGender) {
        errors.push(`Row ${idx + 2} (${rowName}): Invalid gender "${String(genderRaw)}".`);
        return;
      }

      const parsedDiscipline = parseDisciplineFlexible(discRaw);
      if (!parsedDiscipline) {
        errors.push(`Row ${idx + 2} (${rowName}): Invalid discipline "${String(discRaw)}".`);
        return;
      }

      validRows.push({
        name: rowName,
        dob: parsedDob,
        gender: parsedGender,
        weight: parsedWeight,
        dojo: rowDojo,
        discipline: parsedDiscipline,
      });
    });

    const mappedNotes: string[] = [];
    for (const f of ATHLETE_IMPORT_FIELDS) {
      const col = mapping[f.key];
      const src = sources[f.key];
      if (col && src && src !== 'exact') {
        const tag = src === 'ai' ? 'AI' : src === 'manual' ? 'Manual' : 'Smart';
        mappedNotes.push(`${col} → ${f.label} (${tag})`);
      }
    }
    setLastMappedNotes(mappedNotes);
    setImportErrors(errors);
    setPendingImport(null);

    if (validRows.length > 0) {
      const addedCount = await onBulkAddAthletes(validRows);
      const mapSuffix =
        mappedNotes.length > 0 ? ` · Auto-mapped ${mappedNotes.length} flexible column(s)` : '';
      if (errors.length > 0) {
        onNotify(
          `Imported ${addedCount} athletes (${errors.length} rows skipped)${mapSuffix}.`,
          'info',
        );
      } else {
        onNotify(`Successfully imported ${addedCount} athletes${mapSuffix}.`, 'success');
      }
    } else if (errors.length > 0) {
      onNotify(`${errors.length} rows had errors during import.`, 'error');
    } else {
      onNotify('No athlete rows found in spreadsheet.', 'info');
    }
  }

  function processSpreadsheetFile(file: File) {
    if (!hasCutoffDate) {
      onNotify('Set the mandatory Age Cut-Off Date in Divisions before importing athletes.', 'error');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }
    setAnalyzingImport(true);
    setImportErrors([]);
    setLastMappedNotes([]);
    const reader = new FileReader();
    reader.onload = async (ev) => {
      try {
        const buffer = ev.target?.result;
        if (!(buffer instanceof ArrayBuffer)) return;
        const data = new Uint8Array(buffer);
        const workbook = XLSX.read(data, { type: 'array', cellDates: true });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

        if (rows.length === 0) {
          onNotify('No athlete rows found in spreadsheet.', 'info');
          return;
        }

        const headerSet = new Set<string>();
        for (const r of rows.slice(0, 10)) {
          for (const k of Object.keys(r)) {
            if (k && !k.startsWith('__EMPTY')) headerSet.add(k);
          }
        }
        const headers = Array.from(headerSet);

        const initial = smartMapSpreadsheetColumns(headers, rows);
        const mergedMapping = { ...initial.mapping };
        const mergedSources = { ...initial.sources };

        const missingFields = ATHLETE_IMPORT_FIELDS.filter((f) => !mergedMapping[f.key]);
        if (missingFields.length > 0 && headers.length > 0) {
          const aiMap = await api.aiMapSpreadsheetColumns(headers, rows);
          if (aiMap) {
            const alreadyUsed = new Set(
              Object.values(mergedMapping).filter((v): v is string => Boolean(v)),
            );
            for (const f of missingFields) {
              const candidate = aiMap[f.key];
              if (candidate && headers.includes(candidate) && !alreadyUsed.has(candidate)) {
                mergedMapping[f.key] = candidate;
                mergedSources[f.key] = 'ai';
                alreadyUsed.add(candidate);
              }
            }
          }
        }

        const stillMissing = ATHLETE_IMPORT_FIELDS.some((f) => !mergedMapping[f.key]);
        if (stillMissing) {
          setPendingImport({
            fileName: file.name,
            headers,
            rows,
            mapping: mergedMapping,
            sources: mergedSources,
          });
          onNotify(
            'Some columns have custom headers. Confirm the column mapping below to finish import.',
            'info',
          );
          return;
        }

        await runMappedImport(rows, mergedMapping, mergedSources);
      } catch (err) {
        console.error(err);
        onNotify('Could not parse file. Ensure it is a valid .xlsx, .xls, or .csv file.', 'error');
      } finally {
        setAnalyzingImport(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function downloadCSVTemplate() {
    const csv =
      'Name,DOB,Weight,Gender,Dojo,Discipline\n' +
      'Hiroshi Tanaka,2005-03-15,67,Male,Shotokan Osaka,Both\n' +
      'Yuki Sato,2007-08-22,53,Female,Kyokushin Tokyo,Kumite\n';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'athlete_template.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  function openEditAthlete(athlete: Athlete) {
    setEditingAthlete(athlete);
    setEditForm({
      name: athlete.name,
      dob: athlete.dob,
      gender: athlete.gender,
      weight: String(athlete.weight),
      dojo: athlete.dojo,
      discipline: athlete.discipline,
    });
  }

  async function handleEditSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingAthlete || !editForm) return;
    const parsedWeight = parseFloat(editForm.weight);
    if (!editForm.name.trim() || !editForm.dob || Number.isNaN(parsedWeight) || !editForm.dojo.trim()) {
      onNotify('Please fill all required athlete fields.', 'error');
      return;
    }
    try {
      await onUpdateAthlete(editingAthlete.id, {
        name: editForm.name.trim(),
        dob: editForm.dob,
        gender: editForm.gender,
        weight: parsedWeight,
        dojo: editForm.dojo.trim(),
        discipline: editForm.discipline,
      });
      setEditingAthlete(null);
      setEditForm(null);
      onNotify('Athlete updated.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update athlete.', 'error');
    }
  }

  const filteredAthletes = athletes.filter((a) => {
    const q = searchQuery.trim().toLowerCase();
    const passCode = getAthletePassCode(a.id).toLowerCase();
    const matchesSearch =
      !q ||
      a.name.toLowerCase().includes(q) ||
      a.dojo.toLowerCase().includes(q) ||
      a.kataDivision.toLowerCase().includes(q) ||
      a.kumiteDivision.toLowerCase().includes(q) ||
      passCode.includes(q);
    const matchesDisc = disciplineFilter === 'all' || a.discipline === disciplineFilter;
    const matchesCheckIn = !qrCheckInEnabled
      ? true
      : checkInFilter === 'all'
        ? true
        : checkInFilter === 'checked-in'
          ? Boolean(a.checkedIn)
          : !a.checkedIn;
    return matchesSearch && matchesDisc && matchesCheckIn;
  });

  const checkedInCount = athletes.filter((a) => Boolean(a.checkedIn)).length;

  async function handleQuickToggleCheckIn(athlete: Athlete) {
    setTogglingId(athlete.id);
    try {
      await onToggleCheckIn(athlete.id, !athlete.checkedIn);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to update check-in status.',
        'error',
      );
    } finally {
      setTogglingId(null);
    }
  }

  async function handleDownloadAllQrPasses(qrMode: 'smart-link' | 'offline-text') {
    const list = filteredAthletes.length > 0 ? filteredAthletes : athletes;
    if (list.length === 0) return;
    setPrintingQrBatch(true);
    try {
      await downloadAthleteQrPassesPdf(list, state, {
        qrMode,
        baseUrl: getStoredQrBaseUrl(),
      });
      onNotify(`Downloaded ${list.length} Athlete QR Passes (PDF).`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to generate QR Passes PDF.',
        'error',
      );
    } finally {
      setPrintingQrBatch(false);
    }
  }

  async function handleExportAllIdCards() {
    const list = filteredAthletes.length > 0 ? filteredAthletes : athletes;
    if (list.length === 0) return;
    setPrintingIdCards(true);
    try {
      const idSettings = loadIdCardSettings();
      const photos = loadAthletePhotos();
      const hasCustomTemplate = Boolean(loadIdTemplateImage());
      const effectiveSettings =
        idSettings.mode === 'template' && !hasCustomTemplate
          ? { ...idSettings, mode: 'designed' as const }
          : idSettings;

      if (idSettings.mode === 'template' && !hasCustomTemplate) {
        onNotify(
          'No custom template image attached in ID Studio — exporting using Built-In Accreditation layout.',
          'info',
        );
      }

      await downloadIdCardsPdf(list, state, effectiveSettings, photos);
      onNotify(
        `Exported ${list.length} ID Card(s) using your ID Studio settings (${
          effectiveSettings.mode === 'template' ? 'Custom Template' : 'Built-In Pass'
        } · ${effectiveSettings.orientation}).`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Failed to generate ID Cards PDF.',
        'error',
      );
    } finally {
      setPrintingIdCards(false);
    }
  }

  const targetIdCardCount = (filteredAthletes.length > 0 ? filteredAthletes : athletes).length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-white">
            Athlete Intake &amp; Import
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Register competitors manually or bulk-import from Excel/CSV. Each athlete is automatically placed into Kata and Kumite divisions.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {athletes.length > 0 && (
            <button
              type="button"
              disabled={printingIdCards}
              onClick={() => void handleExportAllIdCards()}
              title="Generate print-ready A4 PDF of all athlete ID cards using your saved ID Studio layout, access zones, QR, and signature blanks"
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-extrabold text-[#0B0D12] bg-[#C6F36A] hover:bg-[#d5f88d] disabled:opacity-50 rounded-xl transition-all shadow-sm whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              {printingIdCards ? 'Generating IDs...' : `Make All IDs (${targetIdCardCount})`}
            </button>
          )}
          {onOpenIdCards && (
            <button
              type="button"
              onClick={onOpenIdCards}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-bold text-blue-200 bg-blue-950/60 hover:bg-blue-900/70 border border-blue-700/60 rounded-xl transition-all shadow-sm whitespace-nowrap shrink-0"
            >
              <CreditCard className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
              ID Studio
            </button>
          )}
        </div>
      </div>

      {!hasCutoffDate ? (
        <div className="rounded-xl bg-amber-950/35 border border-amber-500/80 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-extrabold uppercase tracking-wider text-amber-300">
                Mandatory Age Cut-Off Date Not Set
              </div>
              <p className="text-xs text-slate-300 mt-0.5">
                Enter the Tournament Age Cut-Off Date inside Divisions first so athletes are placed into the exact age categories.
              </p>
            </div>
          </div>
          {onGoToDivisions && (
            <button
              type="button"
              onClick={onGoToDivisions}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold transition-colors shrink-0"
            >
              <Calendar className="w-3.5 h-3.5" />
              Set Cut-Off Date in Divisions
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-xl bg-[#111827] border border-slate-800 px-4 py-2.5 flex items-center gap-2 text-xs text-slate-300">
          <Calendar className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>
            Category age calculated against cut-off date:{' '}
            <strong className="font-mono-tabular text-emerald-300">{state.ageCutoffDate}</strong>
          </span>
        </div>
      )}

      {/* 2-COLUMN BALANCED INTAKE SECTION */}
      <div className="grid lg:grid-cols-2 gap-6 items-stretch">
        {/* MANUAL ENTRY */}
        <section className="rounded-xl bg-[#111827] border border-slate-800 p-6 flex flex-col">
          <div className="pb-4 border-b border-slate-800">
            <h2 className="text-base font-bold text-white">Manual Entry</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Enter competitor details for instant division assignment.
            </p>
          </div>

          <form onSubmit={handleManualSubmit} className="space-y-4 mt-4 flex-1 flex flex-col">
            <div>
              <label htmlFor="f-name" className="block text-xs font-medium text-slate-300 mb-1.5">
                Full Name
              </label>
              <input
                id="f-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Hiroshi Tanaka"
                className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="f-dob" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Date of Birth
                </label>
                <input
                  id="f-dob"
                  type="date"
                  required
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label htmlFor="f-gender" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Gender
                </label>
                <select
                  id="f-gender"
                  value={gender}
                  onChange={(e) => setGender(e.target.value as Gender)}
                  className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label htmlFor="f-weight" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Weight (kg)
                </label>
                <input
                  id="f-weight"
                  type="number"
                  step="0.1"
                  min={15}
                  max={250}
                  required
                  value={weight}
                  onChange={(e) => setWeight(e.target.value)}
                  placeholder="e.g. 67.5"
                  className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label htmlFor="f-dojo" className="block text-xs font-medium text-slate-300 mb-1.5">
                  Dojo / Club
                </label>
                <input
                  id="f-dojo"
                  type="text"
                  required
                  value={dojo}
                  onChange={(e) => setDojo(e.target.value)}
                  placeholder="e.g. Shotokan Osaka"
                  className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div>
              <label htmlFor="f-discipline" className="block text-xs font-medium text-slate-300 mb-1.5">
                Discipline
              </label>
              <select
                id="f-discipline"
                value={discipline}
                onChange={(e) => setDiscipline(e.target.value as AthleteDiscipline)}
                className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="Kata">Kata</option>
                <option value="Kumite">Kumite</option>
                <option value="Both">Both (Kata + Kumite)</option>
              </select>
            </div>

            <div className="pt-2 mt-auto">
              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 rounded-lg transition-colors"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                {submitting ? 'Adding Athlete...' : 'Add Athlete'}
              </button>
            </div>
          </form>
        </section>

        {/* EXCEL / CSV BULK IMPORT */}
        <section className="rounded-xl bg-[#111827] border border-slate-800 p-6 flex flex-col">
          <div className="pb-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-white">Import from Excel / CSV</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Supports exact headers or similar names (e.g. Club, Academy, Team, D.O.B., Wt, Sex)
              </p>
            </div>
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-violet-950/60 border border-violet-700/60 text-[10px] font-bold text-violet-200 uppercase">
              <Sparkles className="w-3 h-3 text-violet-400" aria-hidden="true" />
              Smart + AI Column Match
            </span>
          </div>

          {/* EXACT EXCEL FORMAT GUIDE BOX */}
          <div className="mt-3 rounded-lg bg-slate-950/90 border border-slate-800 p-3">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11px] font-bold text-emerald-300 uppercase tracking-wider flex items-center gap-1.5">
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                Exact Excel Sheet Format
              </span>
              <span className="text-[10px] text-slate-400 font-mono-tabular">
                Row 1 = Headers · Row 2+ = Athletes
              </span>
            </div>
            <div className="overflow-x-auto rounded border border-slate-800/90">
              <table className="w-full text-[11px] font-mono-tabular text-left border-collapse">
                <thead>
                  <tr className="bg-slate-900 text-slate-200 border-b border-slate-800">
                    <th className="px-2 py-1 font-bold border-r border-slate-800">Name</th>
                    <th className="px-2 py-1 font-bold border-r border-slate-800">DOB</th>
                    <th className="px-2 py-1 font-bold border-r border-slate-800">Weight</th>
                    <th className="px-2 py-1 font-bold border-r border-slate-800">Gender</th>
                    <th className="px-2 py-1 font-bold border-r border-slate-800">Dojo</th>
                    <th className="px-2 py-1 font-bold">Discipline</th>
                  </tr>
                </thead>
                <tbody className="text-slate-300 divide-y divide-slate-800/70">
                  <tr>
                    <td className="px-2 py-1 border-r border-slate-800 whitespace-nowrap">Hiroshi Tanaka</td>
                    <td className="px-2 py-1 border-r border-slate-800 whitespace-nowrap">2005-03-15</td>
                    <td className="px-2 py-1 border-r border-slate-800 whitespace-nowrap">67</td>
                    <td className="px-2 py-1 border-r border-slate-800 whitespace-nowrap">Male</td>
                    <td className="px-2 py-1 border-r border-slate-800 whitespace-nowrap">Shotokan Osaka</td>
                    <td className="px-2 py-1 whitespace-nowrap">Both</td>
                  </tr>
                  <tr>
                    <td className="px-2 py-1 border-r border-slate-800 whitespace-nowrap">Yuki Sato</td>
                    <td className="px-2 py-1 border-r border-slate-800 whitespace-nowrap">2007-08-22</td>
                    <td className="px-2 py-1 border-r border-slate-800 whitespace-nowrap">53.5</td>
                    <td className="px-2 py-1 border-r border-slate-800 whitespace-nowrap">Female</td>
                    <td className="px-2 py-1 border-r border-slate-800 whitespace-nowrap">Kyokushin Tokyo</td>
                    <td className="px-2 py-1 whitespace-nowrap">Kumite</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-[10px] text-slate-400 mt-1.5 leading-relaxed">
              Accepted aliases auto-detected: <strong className="text-slate-300">Club / Academy / Team</strong> → Dojo ·{' '}
              <strong className="text-slate-300">Birthdate / D.O.B</strong> → DOB ·{' '}
              <strong className="text-slate-300">Wt / Kg</strong> → Weight ·{' '}
              <strong className="text-slate-300">M / F</strong> → Gender ·{' '}
              <strong className="text-slate-300">Event / Kata / Kumite / Both</strong> → Discipline.
            </p>
          </div>

          <div
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const file = e.dataTransfer.files?.[0];
              if (file) processSpreadsheetFile(file);
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`mt-3 flex-1 min-h-[120px] flex flex-col items-center justify-center border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition-colors ${
              dragActive
                ? 'border-blue-500 bg-blue-950/20'
                : 'border-slate-700 hover:border-blue-500/80 bg-slate-950/40'
            }`}
          >
            <Upload className="w-7 h-7 text-slate-400 mb-2" aria-hidden="true" />
            <p className="text-sm text-slate-300 font-medium">
              {analyzingImport
                ? 'Detecting columns & importing athletes...'
                : 'Click to browse or drag and drop spreadsheet'}
            </p>
            <p className="text-xs text-slate-500 mt-1">Supports .xlsx, .xls, and .csv files</p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) processSpreadsheetFile(file);
              }}
            />
          </div>

          {/* INTERACTIVE COLUMN MAPPING RESCUE (IF UNKNOWN HEADERS) */}
          {pendingImport && (
            <div className="mt-3 rounded-lg bg-amber-950/35 border border-amber-600/60 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-amber-200">
                  Match Columns for &ldquo;{pendingImport.fileName}&rdquo; ({pendingImport.rows.length} rows)
                </div>
                <button
                  type="button"
                  onClick={() => setPendingImport(null)}
                  className="text-xs text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {ATHLETE_IMPORT_FIELDS.map((field) => (
                  <div key={field.key}>
                    <label className="block text-[10px] font-bold text-slate-300 mb-1">
                      {field.label}
                    </label>
                    <select
                      value={pendingImport.mapping[field.key] ?? ''}
                      onChange={(e) => {
                        const val = e.target.value || null;
                        setPendingImport((prev) =>
                          prev
                            ? {
                                ...prev,
                                mapping: { ...prev.mapping, [field.key]: val },
                                sources: { ...prev.sources, [field.key]: 'manual' },
                              }
                            : null,
                        );
                      }}
                      className="w-full px-2 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded text-white"
                    >
                      <option value="">-- Select Column --</option>
                      {pendingImport.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={ATHLETE_IMPORT_FIELDS.some((f) => !pendingImport.mapping[f.key])}
                  onClick={() =>
                    void runMappedImport(
                      pendingImport.rows,
                      pendingImport.mapping,
                      pendingImport.sources,
                    )
                  }
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold"
                >
                  Confirm &amp; Import {pendingImport.rows.length} Rows
                </button>
              </div>
            </div>
          )}

          {lastMappedNotes.length > 0 && (
            <div className="mt-3 rounded-lg bg-emerald-950/40 border border-emerald-700/60 px-3 py-2 text-[11px] text-emerald-200 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-bold text-emerald-300">Auto-Mapped Columns:</span>
              {lastMappedNotes.map((note) => (
                <span
                  key={note}
                  className="px-1.5 py-0.5 rounded bg-emerald-900/60 border border-emerald-700/50 font-mono-tabular"
                >
                  {note}
                </span>
              ))}
            </div>
          )}

          {importErrors.length > 0 && (
            <div className="mt-3 bg-red-950/60 border border-red-800/80 rounded-lg p-3 text-xs text-red-200 space-y-1 max-h-28 overflow-y-auto scrollbar-thin">
              {importErrors.map((err, i) => (
                <div key={i}>{err}</div>
              ))}
            </div>
          )}

          <div className="mt-4 pt-3 border-t border-slate-800 flex items-center justify-between gap-4 flex-wrap">
            <span className="text-xs text-slate-400">
              Need a ready-to-edit starter file?
            </span>
            <button
              type="button"
              onClick={downloadCSVTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Download CSV Template
            </button>
          </div>
        </section>
      </div>

      {/* REGISTERED ATHLETES DATA GRID */}
      <section className="rounded-xl bg-[#0F1624] border border-slate-800/90 p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-bold text-white">Registered Athletes</h2>
              {state.ageCutoffDate && (
                <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[11px] font-mono-tabular font-semibold">
                  Cut-Off: {state.ageCutoffDate}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-0.5 font-mono-tabular">
              {athletes.length} registered
              {qrCheckInEnabled && athletes.length > 0 && (
                <> · {checkedInCount} checked in</>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Segmented Discipline Filter */}
            <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
              {(['all', 'Kata', 'Kumite', 'Both'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setDisciplineFilter(item)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    disciplineFilter === item
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {item === 'all' ? 'All' : item}
                </button>
              ))}
            </div>

            {qrCheckInEnabled && (
              <div className="flex items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'checked-in', label: 'In' },
                    { id: 'pending', label: 'Pending' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCheckInFilter(tab.id)}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      checkInFilter === tab.id
                        ? 'bg-emerald-700 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}

            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, code, dojo..."
                className="pl-8 pr-3 py-1.5 text-xs bg-slate-950 border border-slate-700 rounded-lg text-slate-100 w-44 focus:outline-none focus:border-blue-500"
              />
            </div>

            {qrCheckInEnabled && athletes.length > 0 && (
              <button
                type="button"
                onClick={onOpenCheckInDesk}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <QrCode className="w-3.5 h-3.5" aria-hidden="true" />
                Check-In Desk
              </button>
            )}

            {athletes.length > 0 && (
              <button
                type="button"
                disabled={printingIdCards}
                onClick={() => void handleExportAllIdCards()}
                title="Generate all athlete ID cards using current ID Studio settings (layout, access zones, QR, and signature blanks)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-extrabold text-[#0B0D12] bg-[#C6F36A] hover:bg-[#d5f88d] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                {printingIdCards ? 'Generating IDs...' : `Make All IDs (${targetIdCardCount})`}
              </button>
            )}

            {onOpenIdCards && (
              <button
                type="button"
                onClick={onOpenIdCards}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-blue-200 bg-blue-950/60 hover:bg-blue-900/70 border border-blue-700/60 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <CreditCard className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
                ID Studio
              </button>
            )}

            {qrPassesEnabled && athletes.length > 0 && (
              <button
                type="button"
                disabled={printingQrBatch}
                onClick={() => void handleDownloadAllQrPasses(defaultQrMode)}
                title={`Download 6-up QR Passes PDF (${defaultQrMode === 'offline-text' ? 'Zero-Internet Text QR' : 'Live + Offline URL QR'}) — configure default in Settings`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-200 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                {printingQrBatch ? 'Generating...' : 'QR Passes (PDF)'}
              </button>
            )}

            <button
              type="button"
              disabled={loadingSample}
              onClick={() => void handleLoadSampleAthletes()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-200 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 border border-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Users className="w-3.5 h-3.5 text-blue-400" aria-hidden="true" />
              {loadingSample ? 'Loading...' : 'Sample 20'}
            </button>

            {athletes.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-red-300 bg-red-950/50 hover:bg-red-900/60 border border-red-900/70 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Clear
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto scrollbar-thin mt-3">
          {filteredAthletes.length > 0 ? (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-400 border-b border-slate-800 font-medium">
                  <th className="py-2.5 pr-3 text-right w-10">#</th>
                  {qrCheckInEnabled && <th className="py-2.5 pr-3">Check-In</th>}
                  <th className="py-2.5 pr-3">Pass</th>
                  <th className="py-2.5 pr-3">Name</th>
                  <th className="py-2.5 pr-3 text-right">Age</th>
                  <th className="py-2.5 pr-3">Gender</th>
                  <th className="py-2.5 pr-3 text-right">Weight</th>
                  <th className="py-2.5 pr-3">Dojo</th>
                  <th className="py-2.5 pr-3">Discipline</th>
                  <th className="py-2.5 pr-3">Kata Division</th>
                  <th className="py-2.5 pr-3">Kumite Division</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredAthletes.map((a, idx) => {
                  const age = calcAge(a.dob, state.ageCutoffDate);
                  const passCode = getAthletePassCode(a.id);
                  const discColor =
                    a.discipline === 'Kata'
                      ? 'text-violet-400'
                      : a.discipline === 'Kumite'
                        ? 'text-red-400'
                        : 'text-amber-400';

                  return (
                    <tr key={a.id} className="hover:bg-slate-800/40 transition-colors">
                      <td className="py-2.5 pr-3 text-right font-mono-tabular text-slate-500">
                        {idx + 1}
                      </td>
                      {qrCheckInEnabled && (
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <button
                            type="button"
                            disabled={togglingId === a.id}
                            onClick={() => void handleQuickToggleCheckIn(a)}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-bold border transition-colors ${
                              a.checkedIn
                                ? 'bg-emerald-950/70 border-emerald-600/60 text-emerald-300 hover:bg-emerald-900/60'
                                : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                            }`}
                          >
                            {a.checkedIn ? (
                              <>
                                <CheckCircle2 className="w-3 h-3" />
                                In
                              </>
                            ) : (
                              <>
                                <Clock className="w-3 h-3" />
                                Wait
                              </>
                            )}
                          </button>
                        </td>
                      )}
                      <td className="py-2.5 pr-3 font-mono-tabular text-[11px] font-bold text-amber-300/90 whitespace-nowrap">
                        {passCode}
                      </td>
                      <td className="py-2.5 pr-3 font-semibold text-slate-100 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onOpenInlineProfile(a.id)}
                          className="hover:text-amber-300 transition-colors text-left"
                          title="View Fighter Profile & Stats"
                        >
                          {a.name}
                        </button>
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono-tabular text-slate-300">
                        {age ?? '—'}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-400">{a.gender}</td>
                      <td className="py-2.5 pr-3 text-right font-mono-tabular text-slate-300 whitespace-nowrap">
                        {a.weight} kg
                      </td>
                      <td className="py-2.5 pr-3 text-slate-300 whitespace-nowrap">{a.dojo}</td>
                      <td className={`py-2.5 pr-3 font-semibold ${discColor}`}>{a.discipline}</td>
                      <td
                        className={`py-2.5 pr-3 ${
                          a.kataDivision === 'No Division' ? 'text-amber-400' : 'text-slate-400'
                        }`}
                      >
                        {a.kataDivision}
                      </td>
                      <td
                        className={`py-2.5 pr-3 ${
                          a.kumiteDivision === 'No Division' ? 'text-amber-400' : 'text-slate-400'
                        }`}
                      >
                        {a.kumiteDivision}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => announcePlayerName(a.name, a.dojo)}
                          title={`Call out ${a.name} (Indian Voice)`}
                          aria-label={`Call out ${a.name}`}
                          className="p-1 text-amber-300 hover:text-amber-200 transition-colors mr-1"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                        {qrPassesEnabled && (
                          <button
                            type="button"
                            onClick={() => setQrAthlete(a)}
                            title={`QR Fighter Pass for ${a.name}`}
                            aria-label={`QR Pass for ${a.name}`}
                            className="p-1 text-blue-300 hover:text-blue-200 transition-colors mr-1"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditAthlete(a)}
                          aria-label={`Edit ${a.name}`}
                          className="p-1 text-slate-400 hover:text-blue-400 transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void onDeleteAthlete(a.id).catch((err) => {
                              onNotify(
                                err instanceof Error ? err.message : 'Failed to remove athlete.',
                                'error',
                              );
                            });
                          }}
                          aria-label={`Delete ${a.name}`}
                          className="p-1 text-slate-400 hover:text-red-400 transition-colors ml-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="py-12 text-center">
              <p className="text-sm text-slate-400">
                {athletes.length === 0
                  ? 'No athletes registered yet. Add competitors manually, import from Excel/CSV, or load 20 sample athletes.'
                  : 'No athletes match your current search or filter.'}
              </p>
              {athletes.length === 0 && (
                <button
                  type="button"
                  disabled={loadingSample}
                  onClick={() => void handleLoadSampleAthletes()}
                  className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-50 rounded-lg transition-colors"
                >
                  <Users className="w-3.5 h-3.5" aria-hidden="true" />
                  {loadingSample ? 'Loading Sample Athletes...' : 'Load 20 Sample Athletes'}
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {/* EDIT ATHLETE MODAL */}
      {editingAthlete && editForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => {
            setEditingAthlete(null);
            setEditForm(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-athlete-title"
            className="w-full max-w-lg rounded-xl bg-[#111827] border border-slate-800 p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-slate-800">
              <h2 id="edit-athlete-title" className="text-lg font-bold text-white">
                Edit Athlete
              </h2>
              <button
                type="button"
                onClick={() => {
                  setEditingAthlete(null);
                  setEditForm(null);
                }}
                aria-label="Close modal"
                className="p-1 text-slate-400 hover:text-white rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="space-y-4 mt-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Date of Birth
                  </label>
                  <input
                    type="date"
                    required
                    value={editForm.dob}
                    onChange={(e) => setEditForm({ ...editForm, dob: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Gender
                  </label>
                  <select
                    value={editForm.gender}
                    onChange={(e) =>
                      setEditForm({ ...editForm, gender: e.target.value as Gender })
                    }
                    className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Weight (kg)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min={15}
                    max={250}
                    required
                    value={editForm.weight}
                    onChange={(e) => setEditForm({ ...editForm, weight: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 font-mono-tabular focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Dojo / Club
                  </label>
                  <input
                    type="text"
                    required
                    value={editForm.dojo}
                    onChange={(e) => setEditForm({ ...editForm, dojo: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Discipline
                </label>
                <select
                  value={editForm.discipline}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      discipline: e.target.value as AthleteDiscipline,
                    })
                  }
                  className="w-full px-3 py-2 text-sm bg-slate-950 border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  <option value="Kata">Kata</option>
                  <option value="Kumite">Kumite</option>
                  <option value="Both">Both (Kata + Kumite)</option>
                </select>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingAthlete(null);
                    setEditForm(null);
                  }}
                  className="px-4 py-2 text-sm font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* QR FIGHTER PASS MODAL */}
      <AthleteQrModal
        athlete={qrAthlete ? athletes.find((a) => a.id === qrAthlete.id) ?? qrAthlete : null}
        state={state}
        onClose={() => setQrAthlete(null)}
        onToggleCheckIn={onToggleCheckIn}
        onOpenInlineProfile={onOpenInlineProfile}
        onNotify={onNotify}
      />

      {/* CLEAR ALL CONFIRMATION */}
      <ConfirmModal
        open={confirmClearAll}
        title="Clear All Athletes"
        message="Remove all registered athletes? This will also clear all generated brackets and bout results."
        confirmLabel="Clear All"
        danger
        onCancel={() => setConfirmClearAll(false)}
        onConfirm={async () => {
          setConfirmClearAll(false);
          await onClearAllAthletes();
        }}
      />
    </div>
  );
}
