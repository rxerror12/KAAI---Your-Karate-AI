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
import { TeamMemberPicker } from './TeamMemberPicker';

interface AthletesViewProps {
  athletes: Athlete[];
  state: TournamentState;
  qrCheckInEnabled: boolean;
  qrPassesEnabled: boolean;
  defaultQrMode: 'smart-link' | 'offline-text';
  teamEventsEnabled?: boolean;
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
  teamEventsEnabled = true,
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
  const [entryMode, setEntryMode] = useState<'individual' | 'team'>('individual');
  const [name, setName] = useState('');
  const [dob, setDob] = useState('');
  const [teamAgePreset, setTeamAgePreset] = useState<'senior' | 'junior' | 'cadet' | 'youth'>('senior');
  const [teamMembersText, setTeamMembersText] = useState('');
  const [selectedMemberNames, setSelectedMemberNames] = useState<string[]>([]);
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
  const [disciplineFilter, setDisciplineFilter] = useState<'all' | AthleteDiscipline | 'teams'>('all');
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
    isTeam: boolean;
    selectedMemberNames: string[];
    teamMembersText: string;
  } | null>(null);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);
  const hasCutoffDate = Boolean(state.ageCutoffDate?.trim());

  useEffect(() => {
    if (!teamEventsEnabled) {
      if (entryMode === 'team') setEntryMode('individual');
      if (disciplineFilter === 'teams') setDisciplineFilter('all');
    }
  }, [teamEventsEnabled, entryMode, disciplineFilter]);

  function resolveTeamAnchorDob(preset: 'senior' | 'junior' | 'cadet' | 'youth'): string {
    const cutoffYear = state.ageCutoffDate?.trim()
      ? Number(state.ageCutoffDate.slice(0, 4))
      : new Date().getFullYear();
    const safeYear = Number.isFinite(cutoffYear) && cutoffYear > 1950 ? cutoffYear : new Date().getFullYear();
    const targetAge =
      preset === 'senior' ? 21 : preset === 'junior' ? 16 : preset === 'cadet' ? 14 : 12;
    return `${safeYear - targetAge}-01-01`;
  }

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

    if (entryMode === 'team') {
      const customMembers = teamMembersText
        .split(/[\n,]+/)
        .map((m) => m.trim())
        .filter(Boolean);
      const teamMembers = Array.from(new Set([...selectedMemberNames, ...customMembers]));
      if (!name.trim() || !dojo.trim()) {
        onNotify('Please enter Team Name and Dojo / Club.', 'error');
        return;
      }
      if (teamMembers.length === 0) {
        onNotify('Select or type at least 1 squad member for this Team entry.', 'error');
        return;
      }
      const anchorDob = resolveTeamAnchorDob(teamAgePreset);
      setSubmitting(true);
      try {
        await onAddAthlete({
          name: name.trim(),
          dob: anchorDob,
          gender,
          weight: 0,
          dojo: dojo.trim(),
          discipline,
          isTeam: true,
          teamMembers,
        });
        setName('');
        setDojo('');
        setTeamMembersText('');
        setSelectedMemberNames([]);
        onNotify(`Team "${name.trim()}" (${teamMembers.length} athletes) registered.`, 'success');
      } catch (err) {
        onNotify(err instanceof Error ? err.message : 'Failed to register team.', 'error');
      } finally {
        setSubmitting(false);
      }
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
    const individualNames = new Set(athletes.filter((a) => !a.isTeam).map((a) => a.name));
    const existingMembers = athlete.teamMembers ?? [];
    const pickedFromDb = athlete.isTeam
      ? existingMembers.filter((m) => individualNames.has(m))
      : [];
    const customNames = athlete.isTeam
      ? existingMembers.filter((m) => !individualNames.has(m))
      : [];
    setEditForm({
      name: athlete.name,
      dob: athlete.dob,
      gender: athlete.gender,
      weight: String(athlete.weight),
      dojo: athlete.dojo,
      discipline: athlete.discipline,
      isTeam: Boolean(athlete.isTeam),
      selectedMemberNames: pickedFromDb,
      teamMembersText: customNames.join(', '),
    });
  }

  async function handleEditSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingAthlete || !editForm) return;
    const parsedWeight = editForm.isTeam ? 0 : parseFloat(editForm.weight);
    if (
      !editForm.name.trim() ||
      !editForm.dob ||
      (!editForm.isTeam && Number.isNaN(parsedWeight)) ||
      !editForm.dojo.trim()
    ) {
      onNotify('Please fill all required athlete fields.', 'error');
      return;
    }
    const teamMembers = editForm.isTeam
      ? Array.from(
          new Set([
            ...editForm.selectedMemberNames,
            ...editForm.teamMembersText
              .split(/[\n,]+/)
              .map((m) => m.trim())
              .filter(Boolean),
          ]),
        )
      : undefined;
    try {
      await onUpdateAthlete(editingAthlete.id, {
        name: editForm.name.trim(),
        dob: editForm.dob,
        gender: editForm.gender,
        weight: Number.isNaN(parsedWeight) ? 0 : parsedWeight,
        dojo: editForm.dojo.trim(),
        discipline: editForm.discipline,
        isTeam: editForm.isTeam,
        teamMembers,
      });
      setEditingAthlete(null);
      setEditForm(null);
      onNotify(editForm.isTeam ? 'Team entry updated.' : 'Athlete updated.', 'success');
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
      (a.teamMembers ?? []).some((m) => m.toLowerCase().includes(q)) ||
      passCode.includes(q);
    const matchesDisc =
      disciplineFilter === 'all'
        ? true
        : disciplineFilter === 'teams'
          ? Boolean(a.isTeam)
          : a.discipline === disciplineFilter;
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
          <h1 className="text-[26px] md:text-[30px] font-bold tracking-tight text-[#27251F] dark:text-[#F5F2EB]">
            Athlete Intake &amp; Import
          </h1>
          <p className="text-[13px] md:text-[14px] text-[#716D65] dark:text-[#A8A298] mt-1">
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
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F5F0E5] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] disabled:opacity-50 rounded-[10px] transition-all whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
              {printingIdCards ? 'Generating IDs...' : `Make All IDs (${targetIdCardCount})`}
            </button>
          )}
          {onOpenIdCards && (
            <button
              type="button"
              onClick={onOpenIdCards}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F5F0E5] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-all whitespace-nowrap shrink-0"
            >
              <CreditCard className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
              ID Studio
            </button>
          )}
        </div>
      </div>

      {!hasCutoffDate ? (
        <div className="rounded-[16px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35] px-5 py-4 flex flex-wrap items-center justify-between gap-3 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#C28A35] dark:text-[#E5AC4E] shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-[#9C6C22] dark:text-[#EAB354]">
                Mandatory Age Cut-Off Date Not Set
              </div>
              <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
                Enter the Tournament Age Cut-Off Date inside Divisions first so athletes are placed into the exact age categories.
              </p>
            </div>
          </div>
          {onGoToDivisions && (
            <button
              type="button"
              onClick={onGoToDivisions}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-[#B9954D] hover:bg-[#A7833D] text-white text-xs font-semibold transition-colors shrink-0"
            >
              <Calendar className="w-3.5 h-3.5" />
              Set Cut-Off Date in Divisions
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-[12px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] px-4 py-2.5 flex items-center gap-2 text-xs text-[#716D65] dark:text-[#A8A298]">
          <Calendar className="w-3.5 h-3.5 text-[#32835C] dark:text-[#4BC489] shrink-0" />
          <span>
            Category age calculated against cut-off date:{' '}
            <strong className="font-mono-tabular text-[#32835C] dark:text-[#4BC489]">{state.ageCutoffDate}</strong>
          </span>
        </div>
      )}

      {/* 2-COLUMN BALANCED INTAKE SECTION */}
      <div className="grid lg:grid-cols-2 gap-6 items-stretch">
        {/* MANUAL ENTRY */}
        <section className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 flex flex-col shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <div className="pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-[18px] font-bold text-[#27251F] dark:text-[#F5F2EB]">
                {entryMode === 'team' ? 'Team Entry (Team Kata / Kumite)' : 'Manual Entry'}
              </h2>
              <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-0.5">
                {entryMode === 'team'
                  ? 'Register a 3-to-5 athlete squad for Team Kata or Team Kumite.'
                  : 'Enter competitor details for instant division assignment.'}
              </p>
            </div>

            {teamEventsEnabled && (
              <div className="inline-flex p-1 rounded-[10px] bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D]">
                <button
                  type="button"
                  onClick={() => {
                    setEntryMode('individual');
                    if (gender === 'Mixed') setGender('Male');
                  }}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-[8px] transition-colors ${
                    entryMode === 'individual'
                      ? 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#D4AF37]'
                      : 'text-[#716D65] dark:text-[#A8A298]'
                  }`}
                >
                  Individual
                </button>
                <button
                  type="button"
                  onClick={() => setEntryMode('team')}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-[8px] transition-colors ${
                    entryMode === 'team'
                      ? 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#D4AF37]'
                      : 'text-[#716D65] dark:text-[#A8A298]'
                  }`}
                >
                  Team Squad
                </button>
              </div>
            )}
          </div>

          <form onSubmit={handleManualSubmit} className="space-y-4 mt-4 flex-1 flex flex-col">
            <div>
              <label htmlFor="f-name" className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                {entryMode === 'team' ? 'Team Name' : 'Full Name'}
              </label>
              <input
                id="f-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={entryMode === 'team' ? 'e.g. Shotokan Osaka Squad A' : 'e.g. Hiroshi Tanaka'}
                className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
              />
            </div>

            {entryMode === 'team' ? (
              <>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="f-dojo" className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                      Dojo / Club
                    </label>
                    <input
                      id="f-dojo"
                      type="text"
                      required
                      value={dojo}
                      onChange={(e) => setDojo(e.target.value)}
                      placeholder="e.g. Shotokan Osaka"
                      className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
                    />
                  </div>
                  <div>
                    <label htmlFor="f-gender" className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                      Gender
                    </label>
                    <select
                      id="f-gender"
                      value={gender}
                      onChange={(e) => setGender(e.target.value as Gender)}
                      className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                    >
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                      <option value="Mixed">Mixed</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                      Age Category
                    </label>
                    <select
                      value={teamAgePreset}
                      onChange={(e) =>
                        setTeamAgePreset(e.target.value as 'senior' | 'junior' | 'cadet' | 'youth')
                      }
                      className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                    >
                      <option value="senior">Senior (18+)</option>
                      <option value="junior">Junior (16-17)</option>
                      <option value="cadet">Cadet (14-15)</option>
                      <option value="youth">Youth (10-13)</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="f-discipline" className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                      Team Event
                    </label>
                    <select
                      id="f-discipline"
                      value={discipline}
                      onChange={(e) => setDiscipline(e.target.value as AthleteDiscipline)}
                      className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                    >
                      <option value="Kata">Team Kata</option>
                      <option value="Kumite">Team Kumite</option>
                      <option value="Both">Both (Team Kata + Kumite)</option>
                    </select>
                  </div>
                </div>

                <TeamMemberPicker
                  athletes={athletes}
                  selectedNames={selectedMemberNames}
                  teamDojo={dojo}
                  teamGender={gender}
                  onChangeSelectedNames={setSelectedMemberNames}
                  onAutoFillDojo={(d) => setDojo(d)}
                />

                <div>
                  <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                    Additional / Unregistered Member Names (comma or line separated)
                  </label>
                  <input
                    type="text"
                    value={teamMembersText}
                    onChange={(e) => setTeamMembersText(e.target.value)}
                    placeholder="Optional: e.g. Kenji Sato, Ren Takahashi"
                    className="w-full px-3 py-2 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
                  />
                </div>
              </>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="f-dob" className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                      Date of Birth
                    </label>
                    <input
                      id="f-dob"
                      type="date"
                      required
                      value={dob}
                      onChange={(e) => setDob(e.target.value)}
                      className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular focus:outline-none focus:border-[#B9954D]"
                    />
                  </div>
                  <div>
                    <label htmlFor="f-gender" className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                      Gender
                    </label>
                    <select
                      id="f-gender"
                      value={gender}
                      onChange={(e) => setGender(e.target.value as Gender)}
                      className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                    >
                      <option value="Male">Male</option>
                      <option value="Female">Female</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="f-weight" className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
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
                      className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] font-mono-tabular focus:outline-none focus:border-[#B9954D]"
                    />
                  </div>
                  <div>
                    <label htmlFor="f-dojo" className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                      Dojo / Club
                    </label>
                    <input
                      id="f-dojo"
                      type="text"
                      required
                      value={dojo}
                      onChange={(e) => setDojo(e.target.value)}
                      placeholder="e.g. Shotokan Osaka"
                      className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] focus:outline-none focus:border-[#B9954D]"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="f-discipline" className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                    Discipline
                  </label>
                  <select
                    id="f-discipline"
                    value={discipline}
                    onChange={(e) => setDiscipline(e.target.value as AthleteDiscipline)}
                    className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                  >
                    <option value="Kata">Kata</option>
                    <option value="Kumite">Kumite</option>
                    <option value="Both">Both (Kata + Kumite)</option>
                  </select>
                </div>
              </>
            )}

            <div className="pt-2 mt-auto">
              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white dark:text-[#0C0D10] bg-[#B9954D] dark:bg-[#D4AF37] hover:bg-[#A7833D] dark:hover:bg-[#E0BD4D] disabled:opacity-50 rounded-[10px] transition-colors shadow-[0_1px_2px_rgba(0,0,0,0.2)]"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                {submitting
                  ? entryMode === 'team'
                    ? 'Registering Team...'
                    : 'Adding Athlete...'
                  : entryMode === 'team'
                    ? 'Add Team Squad'
                    : 'Add Athlete'}
              </button>
            </div>
          </form>
        </section>

        {/* EXCEL / CSV BULK IMPORT */}
        <section className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 flex flex-col shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <div className="pb-3 border-b border-[#EEE9E0] dark:border-[#1B1A17] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-[18px] font-bold text-[#27251F] dark:text-[#F5F2EB]">Import from Excel / CSV</h2>
              <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-0.5">
                Supports exact headers or similar names (e.g. Club, Academy, Team, D.O.B., Wt, Sex)
              </p>
            </div>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-[6px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#D8D0C2] dark:border-[#302D28] text-[10px] font-bold text-[#8A692B] dark:text-[#DFBE76] uppercase">
              <Sparkles className="w-3 h-3 text-[#B9954D] dark:text-[#D9B76E]" aria-hidden="true" />
              Smart + AI Column Match
            </span>
          </div>

          {/* EXACT EXCEL FORMAT GUIDE BOX */}
          <div className="mt-3 rounded-[12px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-3">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11px] font-bold text-[#32835C] dark:text-[#4BC489] uppercase tracking-wider flex items-center gap-1.5">
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                Exact Excel Sheet Format
              </span>
              <span className="text-[10px] text-[#716D65] dark:text-[#A8A298] font-mono-tabular">
                Row 1 = Headers · Row 2+ = Athletes
              </span>
            </div>
            <div className="overflow-x-auto rounded-[8px] border border-[#E8E2D8] dark:border-[#22201D] bg-[#FFFFFF] dark:bg-[#161616]">
              <table className="w-full text-[11px] font-mono-tabular text-left border-collapse">
                <thead>
                  <tr className="bg-[#F1EDE4] dark:bg-[#14161B] text-[#27251F] dark:text-[#F5F2EB] border-b border-[#E8E2D8] dark:border-[#262A33]">
                    <th className="px-2 py-1 font-bold border-r border-[#E8E2D8] dark:border-[#22201D]">Name</th>
                    <th className="px-2 py-1 font-bold border-r border-[#E8E2D8] dark:border-[#22201D]">DOB</th>
                    <th className="px-2 py-1 font-bold border-r border-[#E8E2D8] dark:border-[#22201D]">Weight</th>
                    <th className="px-2 py-1 font-bold border-r border-[#E8E2D8] dark:border-[#22201D]">Gender</th>
                    <th className="px-2 py-1 font-bold border-r border-[#E8E2D8] dark:border-[#22201D]">Dojo</th>
                    <th className="px-2 py-1 font-bold">Discipline</th>
                  </tr>
                </thead>
                <tbody className="text-[#716D65] dark:text-[#A8A298] divide-y divide-[#EEE9E0] dark:divide-[#1B1A17]">
                  <tr>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">Hiroshi Tanaka</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">2005-03-15</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">67</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">Male</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">Shotokan Osaka</td>
                    <td className="px-2 py-1 whitespace-nowrap">Both</td>
                  </tr>
                  <tr>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">Yuki Sato</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">2007-08-22</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">53.5</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">Female</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">Kyokushin Tokyo</td>
                    <td className="px-2 py-1 whitespace-nowrap">Kumite</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-[10px] text-[#716D65] dark:text-[#A8A298] mt-1.5 leading-relaxed">
              Accepted aliases auto-detected: <strong className="text-[#27251F] dark:text-[#F5F2EB]">Club / Academy / Team</strong> → Dojo ·{' '}
              <strong className="text-[#27251F] dark:text-[#F5F2EB]">Birthdate / D.O.B</strong> → DOB ·{' '}
              <strong className="text-[#27251F] dark:text-[#F5F2EB]">Wt / Kg</strong> → Weight ·{' '}
              <strong className="text-[#27251F] dark:text-[#F5F2EB]">M / F</strong> → Gender ·{' '}
              <strong className="text-[#27251F] dark:text-[#F5F2EB]">Event / Kata / Kumite / Both</strong> → Discipline.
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
            className={`mt-3 flex-1 min-h-[120px] flex flex-col items-center justify-center border-2 border-dashed rounded-[14px] p-5 text-center cursor-pointer transition-colors ${
              dragActive
                ? 'border-[#B9954D] bg-[#F5F0E5] dark:bg-[#1C1810]'
                : 'border-[#D8D0C2] dark:border-[#302D28] hover:border-[#B9954D] bg-[#FFFFFF] dark:bg-[#161616]'
            }`}
          >
            <Upload className="w-7 h-7 text-[#B9954D] dark:text-[#D9B76E] mb-2" aria-hidden="true" />
            <p className="text-sm text-[#27251F] dark:text-[#F5F2EB] font-medium">
              {analyzingImport
                ? 'Detecting columns & importing athletes...'
                : 'Click to browse or drag and drop spreadsheet'}
            </p>
            <p className="text-xs text-[#A09A90] dark:text-[#787268] mt-1">Supports .xlsx, .xls, and .csv files</p>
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
            <div className="mt-3 rounded-[12px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/60 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-bold text-[#9C6C22] dark:text-[#EAB354]">
                  Match Columns for &ldquo;{pendingImport.fileName}&rdquo; ({pendingImport.rows.length} rows)
                </div>
                <button
                  type="button"
                  onClick={() => setPendingImport(null)}
                  className="text-xs text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {ATHLETE_IMPORT_FIELDS.map((field) => (
                  <div key={field.key}>
                    <label className="block text-[10px] font-bold text-[#716D65] dark:text-[#A8A298] mb-1">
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
                      className="w-full px-2 py-1.5 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[8px] text-[#27251F] dark:text-[#F5F2EB]"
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
                  className="px-3.5 py-1.5 rounded-[10px] bg-[#32835C] hover:bg-[#296E4D] disabled:opacity-40 text-white text-xs font-semibold"
                >
                  Confirm &amp; Import {pendingImport.rows.length} Rows
                </button>
              </div>
            </div>
          )}

          {lastMappedNotes.length > 0 && (
            <div className="mt-3 rounded-[10px] bg-[#32835C]/10 border border-[#32835C]/30 px-3 py-2 text-[11px] text-[#266848] flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-bold text-[#32835C] dark:text-[#4BC489]">Auto-Mapped Columns:</span>
              {lastMappedNotes.map((note) => (
                <span
                  key={note}
                  className="px-1.5 py-0.5 rounded bg-[#FFFFFF] dark:bg-[#161616] border border-[#32835C]/30 font-mono-tabular"
                >
                  {note}
                </span>
              ))}
            </div>
          )}

          {importErrors.length > 0 && (
            <div className="mt-3 bg-[#C83E35]/10 border border-[#C83E35]/35 rounded-[10px] p-3 text-xs text-[#C83E35] dark:text-[#F26B61] space-y-1 max-h-28 overflow-y-auto scrollbar-thin">
              {importErrors.map((err, i) => (
                <div key={i}>{err}</div>
              ))}
            </div>
          )}

          <div className="mt-4 pt-3 border-t border-[#EEE9E0] dark:border-[#1B1A17] flex items-center justify-between gap-4 flex-wrap">
            <span className="text-xs text-[#716D65] dark:text-[#A8A298]">
              Need a ready-to-edit starter file?
            </span>
            <button
              type="button"
              onClick={downloadCSVTemplate}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-[#716D65] dark:text-[#A8A298]" aria-hidden="true" />
              Download CSV Template
            </button>
          </div>
        </section>
      </div>

      {/* REGISTERED ATHLETES DATA GRID */}
      <section className="rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[18px] font-bold text-[#27251F] dark:text-[#F5F2EB]">Registered Athletes</h2>
              {state.ageCutoffDate && (
                <span className="px-2 py-0.5 rounded-[6px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#D8D0C2] dark:border-[#302D28] text-[#8A692B] dark:text-[#DFBE76] text-[11px] font-mono-tabular font-semibold">
                  Cut-Off: {state.ageCutoffDate}
                </span>
              )}
            </div>
            <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-0.5 font-mono-tabular">
              {athletes.length} registered
              {qrCheckInEnabled && athletes.length > 0 && (
                <> · {checkedInCount} checked in</>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Segmented Discipline Filter */}
            <div className="flex items-center gap-1 p-1 bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px]">
              {(teamEventsEnabled
                ? (['all', 'Kata', 'Kumite', 'Both', 'teams'] as const)
                : (['all', 'Kata', 'Kumite', 'Both'] as const)
              ).map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setDisciplineFilter(item)}
                  className={`px-2.5 py-1 text-xs font-semibold rounded-[8px] transition-colors whitespace-nowrap shrink-0 ${
                    disciplineFilter === item
                      ? 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#F5F2EB] shadow-[0_1px_2px_rgba(39,37,31,0.06)]'
                      : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                  }`}
                >
                  {item === 'all' ? 'All' : item === 'teams' ? 'Teams' : item}
                </button>
              ))}
            </div>

            {qrCheckInEnabled && (
              <div className="flex items-center gap-1 p-1 bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] rounded-[10px]">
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
                    className={`px-2.5 py-1 text-xs font-semibold rounded-[8px] transition-colors whitespace-nowrap shrink-0 ${
                      checkInFilter === tab.id
                        ? 'bg-[#32835C] text-white'
                        : 'text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            )}

            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-[#A09A90] dark:text-[#787268] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, code, dojo..."
                className="pl-8 pr-3 py-1.5 text-xs bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] placeholder:text-[#A09A90] dark:placeholder:text-[#6B665E] w-44 focus:outline-none focus:border-[#B9954D]"
              />
            </div>

            {qrCheckInEnabled && athletes.length > 0 && (
              <button
                type="button"
                onClick={onOpenCheckInDesk}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F5F0E5] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
              >
                <QrCode className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
                Check-In Desk
              </button>
            )}

            {athletes.length > 0 && (
              <button
                type="button"
                disabled={printingIdCards}
                onClick={() => void handleExportAllIdCards()}
                title="Generate all athlete ID cards using current ID Studio settings (layout, access zones, QR, and signature blanks)"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F5F0E5] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] disabled:opacity-50 rounded-[10px] transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
                {printingIdCards ? 'Generating IDs...' : `Make All IDs (${targetIdCardCount})`}
              </button>
            )}

            {onOpenIdCards && (
              <button
                type="button"
                onClick={onOpenIdCards}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#27251F] dark:text-[#E5E7EB] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F5F0E5] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
              >
                <CreditCard className="w-3.5 h-3.5 text-[#716D65] dark:text-[#9CA3AF]" aria-hidden="true" />
                ID Studio
              </button>
            )}

            {qrPassesEnabled && athletes.length > 0 && (
              <button
                type="button"
                disabled={printingQrBatch}
                onClick={() => void handleDownloadAllQrPasses(defaultQrMode)}
                title={`Download 6-up QR Passes PDF (${defaultQrMode === 'offline-text' ? 'Zero-Internet Text QR' : 'Live + Offline URL QR'}) — configure default in Settings`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#8A692B] dark:text-[#DFBE76] bg-[#F5F0E5] dark:bg-[#1C1810] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] disabled:opacity-50 border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" aria-hidden="true" />
                {printingQrBatch ? 'Generating...' : 'QR Passes (PDF)'}
              </button>
            )}

            <button
              type="button"
              disabled={loadingSample}
              onClick={() => void handleLoadSampleAthletes()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] disabled:opacity-50 border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
            >
              <Users className="w-3.5 h-3.5 text-[#4776AD] dark:text-[#75ACE8]" aria-hidden="true" />
              {loadingSample ? 'Loading...' : 'Sample 20'}
            </button>

            {athletes.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#C83E35] dark:text-[#F26B61] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#C83E35]/8 border border-[#C83E35]/35 rounded-[10px] transition-colors whitespace-nowrap shrink-0"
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
                <tr className="text-left text-[#27251F] dark:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#14161B] border-b border-[#E8E2D8] dark:border-[#262A33] font-semibold">
                  <th className="py-2.5 px-2.5 text-right w-10 rounded-l-[8px]">#</th>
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
                  <th className="py-2.5 px-2.5 text-right rounded-r-[8px]">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1B1A17]">
                {filteredAthletes.map((a, idx) => {
                  const age = calcAge(a.dob, state.ageCutoffDate);
                  const passCode = getAthletePassCode(a.id);
                  const discColor =
                    a.discipline === 'Kata'
                      ? 'text-[#B9954D] dark:text-[#D9B76E]'
                      : a.discipline === 'Kumite'
                        ? 'text-[#C83E35] dark:text-[#F26B61]'
                        : 'text-[#2861CE] dark:text-[#6CA2FF]';

                  return (
                    <tr key={a.id} className="hover:bg-[#F7F4ED]/80 dark:hover:bg-[#161512] transition-colors">
                      <td className="py-2.5 px-2.5 text-right font-mono-tabular text-[#A09A90] dark:text-[#787268]">
                        {idx + 1}
                      </td>
                      {qrCheckInEnabled && (
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <button
                            type="button"
                            disabled={togglingId === a.id}
                            onClick={() => void handleQuickToggleCheckIn(a)}
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-[8px] text-[11px] font-semibold border transition-colors ${
                              a.checkedIn
                                ? 'bg-[#32835C]/12 border-[#32835C]/40 text-[#32835C] dark:text-[#4BC489] hover:bg-[#32835C]/20'
                                : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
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
                      <td className="py-2.5 pr-3 font-mono-tabular text-[11px] font-bold text-[#8A692B] dark:text-[#DFBE76] whitespace-nowrap">
                        {passCode}
                      </td>
                      <td className="py-2.5 pr-3 font-semibold text-[#27251F] dark:text-[#F5F2EB]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            type="button"
                            onClick={() => onOpenInlineProfile(a.id)}
                            className="hover:text-[#B9954D] transition-colors text-left"
                            title="View Fighter Profile & Stats"
                          >
                            {a.name}
                          </button>
                          {a.isTeam && (
                            <span className="px-1.5 py-0.5 rounded-[5px] text-[9px] font-bold uppercase tracking-wider bg-[#D4AF37]/15 text-[#9C6C22] dark:text-[#D4AF37] border border-[#D4AF37]/40">
                              TEAM{(a.teamMembers?.length ?? 0) > 0 ? ` · ${a.teamMembers?.length}` : ''}
                            </span>
                          )}
                        </div>
                        {a.isTeam && a.teamMembers && a.teamMembers.length > 0 && (
                          <div className="text-[10px] font-normal text-[#716D65] dark:text-[#9CA3AF] truncate max-w-[220px]">
                            {a.teamMembers.join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                        {a.isTeam ? 'Team' : (age ?? '—')}
                      </td>
                      <td className="py-2.5 pr-3 text-[#716D65] dark:text-[#A8A298]">{a.gender}</td>
                      <td className="py-2.5 pr-3 text-right font-mono-tabular text-[#716D65] dark:text-[#A8A298] whitespace-nowrap">
                        {a.isTeam ? 'Open' : `${a.weight} kg`}
                      </td>
                      <td className="py-2.5 pr-3 text-[#27251F] dark:text-[#F5F2EB] whitespace-nowrap">{a.dojo}</td>
                      <td className={`py-2.5 pr-3 font-semibold ${discColor}`}>{a.discipline}</td>
                      <td
                        className={`py-2.5 pr-3 ${
                          a.kataDivision === 'No Division' ? 'text-[#C28A35] dark:text-[#E5AC4E] font-medium' : 'text-[#716D65] dark:text-[#A8A298]'
                        }`}
                      >
                        {a.kataDivision}
                      </td>
                      <td
                        className={`py-2.5 pr-3 ${
                          a.kumiteDivision === 'No Division' ? 'text-[#C28A35] dark:text-[#E5AC4E] font-medium' : 'text-[#716D65] dark:text-[#A8A298]'
                        }`}
                      >
                        {a.kumiteDivision}
                      </td>
                      <td className="py-2.5 px-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => announcePlayerName(a.name, a.dojo)}
                          title={`Call out ${a.name} (Indian Voice)`}
                          aria-label={`Call out ${a.name}`}
                          className="p-1 text-[#B9954D] dark:text-[#D9B76E] hover:text-[#A7833D] transition-colors mr-1"
                        >
                          <Volume2 className="w-3.5 h-3.5" />
                        </button>
                        {qrPassesEnabled && (
                          <button
                            type="button"
                            onClick={() => setQrAthlete(a)}
                            title={`QR Fighter Pass for ${a.name}`}
                            aria-label={`QR Pass for ${a.name}`}
                            className="p-1 text-[#2861CE] dark:text-[#6CA2FF] hover:text-[#1D4ED8] dark:hover:text-[#93B8FF] transition-colors mr-1"
                          >
                            <QrCode className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditAthlete(a)}
                          aria-label={`Edit ${a.name}`}
                          className="p-1 text-[#716D65] dark:text-[#A8A298] hover:text-[#B9954D] transition-colors"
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
                          className="p-1 text-[#716D65] dark:text-[#A8A298] hover:text-[#C83E35] transition-colors ml-1"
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
              <p className="text-sm text-[#716D65] dark:text-[#A8A298]">
                {athletes.length === 0
                  ? 'No athletes registered yet. Add competitors manually, import from Excel/CSV, or load 20 sample athletes.'
                  : 'No athletes match your current search or filter.'}
              </p>
              {athletes.length === 0 && (
                <button
                  type="button"
                  disabled={loadingSample}
                  onClick={() => void handleLoadSampleAthletes()}
                  className="mt-4 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] disabled:opacity-50 rounded-[10px] transition-colors"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#27251F]/40 dark:bg-black/80 backdrop-blur-[2px] p-4"
          onClick={() => {
            setEditingAthlete(null);
            setEditForm(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-athlete-title"
            className="w-full max-w-lg rounded-[18px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] p-6 shadow-[0_24px_60px_rgba(39,37,31,0.16)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-[#EEE9E0] dark:border-[#1B1A17]">
              <h2 id="edit-athlete-title" className="text-lg font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Edit Athlete
              </h2>
              <button
                type="button"
                onClick={() => {
                  setEditingAthlete(null);
                  setEditForm(null);
                }}
                aria-label="Close modal"
                className="p-1 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] rounded-[8px] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="space-y-4 mt-4">
              <div>
                <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                    Date of Birth
                  </label>
                  <input
                    type="date"
                    required
                    value={editForm.dob}
                    onChange={(e) => setEditForm({ ...editForm, dob: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular focus:outline-none focus:border-[#B9954D]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                    Gender
                  </label>
                  <select
                    value={editForm.gender}
                    onChange={(e) =>
                      setEditForm({ ...editForm, gender: e.target.value as Gender })
                    }
                    className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                    {editForm.isTeam && <option value="Mixed">Mixed</option>}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                {!editForm.isTeam && (
                  <div>
                    <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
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
                      className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular focus:outline-none focus:border-[#B9954D]"
                    />
                  </div>
                )}
                <div className={editForm.isTeam ? 'col-span-2' : ''}>
                  <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                    Dojo / Club
                  </label>
                  <input
                    type="text"
                    required
                    value={editForm.dojo}
                    onChange={(e) => setEditForm({ ...editForm, dojo: e.target.value })}
                    className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                  />
                </div>
              </div>

              {editForm.isTeam && (
                <div className="space-y-3">
                  <TeamMemberPicker
                    athletes={athletes}
                    selectedNames={editForm.selectedMemberNames}
                    teamDojo={editForm.dojo}
                    teamGender={editForm.gender}
                    onChangeSelectedNames={(names) =>
                      setEditForm({ ...editForm, selectedMemberNames: names })
                    }
                    onAutoFillDojo={(d) =>
                      setEditForm((prev) => (prev && !prev.dojo.trim() ? { ...prev, dojo: d } : prev))
                    }
                  />
                  <div>
                    <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
                      Additional / Unregistered Members (comma separated)
                    </label>
                    <input
                      type="text"
                      value={editForm.teamMembersText}
                      onChange={(e) =>
                        setEditForm({ ...editForm, teamMembersText: e.target.value })
                      }
                      placeholder="Optional extra names"
                      className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#716D65] dark:text-[#A8A298] mb-1.5">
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
                  className="w-full px-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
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
                  className="px-4 py-2 text-sm font-medium text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-semibold text-white bg-[#B9954D] hover:bg-[#A7833D] rounded-[10px] transition-colors"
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
