import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Check,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Download,
  ImagePlus,
  Move,
  Palette,
  PenTool,
  Plus,
  QrCode,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import type { TournamentState } from '../types';
import { getAthletePassCode } from '../utils/athleteStats';
import {
  downloadIdCardsPdf,
  generateAthleteQrDataUrl,
  getDefaultIdCardSettings,
  getDefaultIdTemplateFields,
  ID_SIGNATORY_PRESETS,
  isAccessAreaActiveForAthlete,
  loadAthletePhotos,
  loadIdCardSettings,
  loadIdTemplateImage,
  processAthletePhotoFile,
  saveAthletePhotos,
  saveIdCardSettings,
  saveIdTemplateImage,
  type IdAccessArea,
  type IdCardSettings,
  type IdCardSignatory,
  type IdCardTheme,
  type IdTemplateTextFieldKey,
} from '../utils/idCardStudio';
import { processCertificateTemplateFile } from '../utils/pdfPassesAndCerts';
import { calcAge } from '../utils/tournament';
import { StaffIdStudioPanel } from './StaffIdStudioPanel';

interface IdStudioViewProps {
  state: TournamentState;
  onOpenStaffImport?: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

type DragTarget =
  | IdTemplateTextFieldKey
  | 'photoBox'
  | 'qrCode'
  | 'accessZones'
  | 'signatures';

const TEMPLATE_TEXT_FIELDS: Array<{
  key: IdTemplateTextFieldKey;
  label: string;
}> = [
  { key: 'tournamentTitle', label: 'Tournament Title' },
  { key: 'subtitle', label: 'Subtitle' },
  { key: 'roleBadge', label: 'Role Badge' },
  { key: 'athleteName', label: 'Athlete Name' },
  { key: 'dojo', label: 'Dojo / Club' },
  { key: 'divisionName', label: 'Division' },
  { key: 'ageWeight', label: 'Age / Weight' },
  { key: 'passCode', label: 'Pass Code' },
];

const THEME_OPTIONS: Array<{
  id: IdCardTheme;
  label: string;
  dot: string;
  headerBg: string;
  accentText: string;
  roleBadge: string;
}> = [
  {
    id: 'navy',
    label: 'Royal Navy',
    dot: 'border-blue-400 bg-blue-900',
    headerBg: 'bg-gradient-to-r from-[#0F172A] via-[#1E3A8A] to-[#0F172A]',
    accentText: 'text-blue-700',
    roleBadge: 'bg-[#C6F36A] text-[#0B0D12]',
  },
  {
    id: 'crimson',
    label: 'Crimson Kumite',
    dot: 'border-red-400 bg-red-900',
    headerBg: 'bg-gradient-to-r from-[#450A0A] via-[#991B1B] to-[#450A0A]',
    accentText: 'text-red-700',
    roleBadge: 'bg-amber-400 text-[#0B0D12]',
  },
  {
    id: 'gold',
    label: 'Championship Gold',
    dot: 'border-amber-300 bg-amber-700',
    headerBg: 'bg-gradient-to-r from-[#451A03] via-[#92400E] to-[#451A03]',
    accentText: 'text-amber-700',
    roleBadge: 'bg-amber-200 text-[#0B0D12]',
  },
  {
    id: 'obsidian',
    label: 'KAAI Obsidian Lime',
    dot: 'border-[#C6F36A] bg-[#111318]',
    headerBg: 'bg-gradient-to-r from-[#0B0D12] via-[#191D25] to-[#0B0D12]',
    accentText: 'text-emerald-700',
    roleBadge: 'bg-[#C6F36A] text-[#0B0D12]',
  },
];

export function IdStudioView({ state, onOpenStaffImport, onNotify }: IdStudioViewProps) {
  const [idCategory, setIdCategory] = useState<'athletes' | 'referees' | 'volunteers'>('athletes');
  const [settings, setSettings] = useState<IdCardSettings>(() => loadIdCardSettings());
  const [athletePhotos, setAthletePhotos] = useState<Record<string, string>>(() =>
    loadAthletePhotos(),
  );
  const [templatePreviewUrl, setTemplatePreviewUrl] = useState<string | null>(() =>
    loadIdTemplateImage(),
  );

  const refereeStaff = (state.staff ?? []).filter((s) => s.role === 'referee');
  const volunteerStaff = (state.staff ?? []).filter((s) => s.role === 'volunteer');

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [exporting, setExporting] = useState<'single' | 'all' | null>(null);
  const [uploadingTemplate, setUploadingTemplate] = useState(false);

  // Access area creator state
  const [newZoneCode, setNewZoneCode] = useState('');
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneColor, setNewZoneColor] = useState('#2563EB');

  // Template drag state
  const [selectedField, setSelectedField] = useState<DragTarget>('athleteName');
  const [draggingTarget, setDraggingTarget] = useState<DragTarget | null>(null);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const templateInputRef = useRef<HTMLInputElement>(null);
  const canvasBoxRef = useRef<HTMLDivElement>(null);

  function updateSettings(next: IdCardSettings) {
    setSettings(next);
    saveIdCardSettings(next);
  }

  function updateField<K extends keyof IdCardSettings>(
    key: K,
    value: IdCardSettings[K],
  ) {
    updateSettings({ ...settings, [key]: value });
  }

  function updateTemplateTextField(
    key: IdTemplateTextFieldKey,
    patch: Partial<IdCardSettings['templateFields'][IdTemplateTextFieldKey]>,
  ) {
    updateSettings({
      ...settings,
      templateFields: {
        ...settings.templateFields,
        [key]: {
          ...settings.templateFields[key],
          ...patch,
        },
      },
    });
  }

  const filteredAthletes = state.athletes.filter((a) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      a.name.toLowerCase().includes(q) ||
      a.dojo.toLowerCase().includes(q) ||
      a.kataDivision.toLowerCase().includes(q) ||
      a.kumiteDivision.toLowerCase().includes(q) ||
      getAthletePassCode(a.id).toLowerCase().includes(q)
    );
  });

  const safeIndex =
    filteredAthletes.length > 0
      ? Math.min(selectedIndex, filteredAthletes.length - 1)
      : 0;
  const currentAthlete = filteredAthletes[safeIndex] ?? null;

  useEffect(() => {
    if (!currentAthlete) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    void generateAthleteQrDataUrl(currentAthlete, state, settings.qrMode).then((url) => {
      if (!cancelled) setQrDataUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [currentAthlete, state, settings.qrMode]);

  async function handlePhotoUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !currentAthlete) return;
    try {
      const processedUrl = await processAthletePhotoFile(file);
      const nextPhotos = { ...athletePhotos, [currentAthlete.id]: processedUrl };
      const saved = saveAthletePhotos(nextPhotos);
      if (!saved) {
        onNotify('Browser photo storage is full. Clear unused photos first.', 'error');
        return;
      }
      setAthletePhotos(nextPhotos);
      onNotify(`Attached photo for ${currentAthlete.name}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load photo.', 'error');
    } finally {
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  }

  async function handleStaffPhotoUpload(staffId: string, file: File) {
    try {
      const processedUrl = await processAthletePhotoFile(file);
      const nextPhotos = { ...athletePhotos, [staffId]: processedUrl };
      const saved = saveAthletePhotos(nextPhotos);
      if (!saved) {
        onNotify('Browser photo storage is full. Clear unused photos first.', 'error');
        return;
      }
      setAthletePhotos(nextPhotos);
      onNotify('Attached ID photo.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load photo.', 'error');
    }
  }

  function handleClearStaffPhoto(staffId: string, staffName: string) {
    const copy = { ...athletePhotos };
    delete copy[staffId];
    saveAthletePhotos(copy);
    setAthletePhotos(copy);
    onNotify(`Cleared photo for ${staffName}.`, 'info');
  }

  function handleClearCurrentPhoto() {
    if (!currentAthlete) return;
    const copy = { ...athletePhotos };
    delete copy[currentAthlete.id];
    saveAthletePhotos(copy);
    setAthletePhotos(copy);
    onNotify(`Cleared photo for ${currentAthlete.name}.`, 'info');
  }

  async function handleTemplateUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingTemplate(true);
    try {
      const processed = await processCertificateTemplateFile(file);
      const savedOk = saveIdTemplateImage(processed.dataUrl);
      if (!savedOk) {
        onNotify('Template image exceeds browser storage limit. Try under 2MB.', 'error');
        return;
      }
      setTemplatePreviewUrl(processed.dataUrl);
      updateSettings({
        ...settings,
        mode: 'template',
        templateFileName: processed.fileName,
      });
      onNotify(
        `Attached ID template "${processed.fileName}". Drag Photo Box, QR Code, Signatures & text fields to position them.`,
        'success',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not attach template image.', 'error');
    } finally {
      setUploadingTemplate(false);
      if (templateInputRef.current) templateInputRef.current.value = '';
    }
  }

  function handleClearTemplate() {
    saveIdTemplateImage(null);
    setTemplatePreviewUrl(null);
    updateSettings({
      ...settings,
      mode: 'designed',
      templateFileName: null,
    });
    onNotify('Removed custom ID template image.', 'info');
  }

  function handleAddAccessArea() {
    const code = newZoneCode.trim().toUpperCase();
    const name = newZoneName.trim();
    if (!code || !name) {
      onNotify('Enter both a short zone code (e.g. "1" or "FOP") and a name.', 'error');
      return;
    }
    const nextZone: IdAccessArea = {
      id: `zone-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      code,
      name,
      color: newZoneColor,
      enabled: true,
    };
    updateField('accessAreas', [...settings.accessAreas, nextZone]);
    setNewZoneCode('');
    setNewZoneName('');
  }

  function handleToggleZoneForCurrentAthlete(zoneId: string) {
    if (!currentAthlete) return;
    updateField(
      'accessAreas',
      settings.accessAreas.map((z) => {
        if (z.id !== zoneId) return z;
        const excluded = z.excludedAthleteIds ?? [];
        const isExcluded = excluded.includes(currentAthlete.id);
        return {
          ...z,
          excludedAthleteIds: isExcluded
            ? excluded.filter((id) => id !== currentAthlete.id)
            : [...excluded, currentAthlete.id],
        };
      }),
    );
  }

  function handleAddSignatory(roleTitle: string) {
    if (settings.signatories.length >= 3) {
      onNotify('Maximum 3 signature blanks fit cleanly on an accreditation ID card.', 'info');
      return;
    }
    const nextSig: IdCardSignatory = {
      id: `id-sig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      roleTitle,
      printedName: '',
    };
    updateField('signatories', [...settings.signatories, nextSig]);
  }

  function handleUpdateSignatory(id: string, patch: Partial<IdCardSignatory>) {
    updateField(
      'signatories',
      settings.signatories.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    );
  }

  function handleMoveSignatory(idx: number, dir: -1 | 1) {
    const target = idx + dir;
    if (target < 0 || target >= settings.signatories.length) return;
    const copy = [...settings.signatories];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    updateField('signatories', copy);
  }

  function handleRemoveSignatory(id: string) {
    updateField(
      'signatories',
      settings.signatories.filter((s) => s.id !== id),
    );
  }

  function handleCanvasPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!draggingTarget || !canvasBoxRef.current) return;
    const rect = canvasBoxRef.current.getBoundingClientRect();
    const rawX = ((e.clientX - rect.left) / rect.width) * 100;
    const rawY = ((e.clientY - rect.top) / rect.height) * 100;
    const xPct = Math.max(4, Math.min(96, Math.round(rawX * 10) / 10));
    const yPct = Math.max(4, Math.min(96, Math.round(rawY * 10) / 10));

    if (draggingTarget === 'signatures') {
      updateSettings({
        ...settings,
        templateFields: {
          ...settings.templateFields,
          signatures: { ...settings.templateFields.signatures, yPct },
        },
      });
    } else if (draggingTarget === 'photoBox') {
      updateSettings({
        ...settings,
        templateFields: {
          ...settings.templateFields,
          photoBox: { ...settings.templateFields.photoBox, xPct, yPct },
        },
      });
    } else if (draggingTarget === 'qrCode') {
      updateSettings({
        ...settings,
        templateFields: {
          ...settings.templateFields,
          qrCode: { ...settings.templateFields.qrCode, xPct, yPct },
        },
      });
    } else if (draggingTarget === 'accessZones') {
      updateSettings({
        ...settings,
        templateFields: {
          ...settings.templateFields,
          accessZones: { ...settings.templateFields.accessZones, xPct, yPct },
        },
      });
    } else {
      updateTemplateTextField(draggingTarget, { xPct, yPct });
    }
  }

  async function handleDownloadSinglePdf() {
    if (!currentAthlete) {
      onNotify('Select or register an athlete first.', 'info');
      return;
    }
    setExporting('single');
    try {
      await downloadIdCardsPdf(
        [currentAthlete],
        state,
        settings,
        athletePhotos,
        currentAthlete.name,
      );
      onNotify(`Downloaded ID Card PDF for ${currentAthlete.name}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to export ID Card PDF.', 'error');
    } finally {
      setExporting(null);
    }
  }

  async function handleDownloadAllPdf() {
    const list = filteredAthletes.length > 0 ? filteredAthletes : state.athletes;
    if (list.length === 0) {
      onNotify('Register athletes first before exporting IDs.', 'info');
      return;
    }
    setExporting('all');
    try {
      await downloadIdCardsPdf(list, state, settings, athletePhotos, `batch-${list.length}`);
      onNotify(`Exported ${list.length} Accreditation ID Cards (PDF).`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to export ID Cards PDF.', 'error');
    } finally {
      setExporting(null);
    }
  }

  const activeTheme = THEME_OPTIONS.find((t) => t.id === settings.theme) ?? THEME_OPTIONS[0];
  const attachedPhotoCount = Object.keys(athletePhotos).length;
  const currentPhotoUrl = currentAthlete ? athletePhotos[currentAthlete.id] : undefined;
  const currentAge = currentAthlete ? calcAge(currentAthlete.dob, state.ageCutoffDate) : null;
  const currentPassCode = currentAthlete ? getAthletePassCode(currentAthlete.id) : 'KA-0000';
  const currentDivisionText = currentAthlete
    ? currentAthlete.discipline === 'Kata'
      ? currentAthlete.kataDivision
      : currentAthlete.discipline === 'Kumite'
        ? currentAthlete.kumiteDivision
        : `${currentAthlete.kataDivision} / ${currentAthlete.kumiteDivision}`
    : 'Division';
  const currentActiveZones = currentAthlete
    ? settings.accessAreas.filter((z) => isAccessAreaActiveForAthlete(z, currentAthlete.id))
    : [];

  const isPortrait = settings.orientation === 'portrait';
  const activeTextCfg =
    selectedField !== 'photoBox' &&
    selectedField !== 'qrCode' &&
    selectedField !== 'accessZones' &&
    selectedField !== 'signatures'
      ? settings.templateFields[selectedField]
      : null;

  return (
    <div className="space-y-6">
      {/* TOP BAR */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-2.5 font-display">
            <CreditCard className="w-7 h-7 text-[#8A692B] dark:text-[#DFBE76]" />
            ID Studio
          </h1>
          <p className="text-sm text-[#716D65] dark:text-[#A8A298] mt-1">
            Design official tournament ID cards or upload your own template. Includes athlete photo space, live scannable check-in QR, manual access areas, and manual signature blanks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const defaults = getDefaultIdCardSettings();
              updateSettings({
                ...defaults,
                templateFileName: settings.templateFileName,
              });
              onNotify('Reset ID card layout, QR, access areas & signature defaults.', 'info');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] text-xs font-bold text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Defaults
          </button>

          {idCategory === 'athletes' && (
            <>
              <button
                type="button"
                disabled={!currentAthlete || exporting !== null}
                onClick={() => void handleDownloadSinglePdf()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F5F0E5] dark:hover:bg-[#221D13] border border-[#D8D0C2] dark:border-[#302D28] text-xs font-bold text-[#27251F] dark:text-[#F5F2EB] disabled:opacity-40 transition-colors"
              >
                <Download className="w-3.5 h-3.5 text-[#2861CE] dark:text-[#6CA2FF]" />
                {exporting === 'single' ? 'Generating...' : 'Download Current ID'}
              </button>

              <button
                type="button"
                disabled={state.athletes.length === 0 || exporting !== null}
                onClick={() => void handleDownloadAllPdf()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#B9954D] hover:bg-[#A7833D] text-white text-xs font-bold disabled:opacity-40 transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                {exporting === 'all'
                  ? 'Exporting...'
                  : `Export All IDs (${filteredAthletes.length || state.athletes.length})`}
              </button>
            </>
          )}
        </div>
      </div>

      {/* PASS CATEGORY SWITCHER: ATHLETES / REFEREES / VOLUNTEERS */}
      <div className="inline-flex flex-wrap p-1 rounded-[12px] bg-[#F1EDE4] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33]">
        {(
          [
            { id: 'athletes', label: `Athletes (${state.athletes.length})` },
            { id: 'referees', label: `Referees (${refereeStaff.length})` },
            { id: 'volunteers', label: `Volunteers (${volunteerStaff.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setIdCategory(tab.id)}
            className={`px-4 py-1.5 text-xs font-bold rounded-[9px] transition-colors ${
              idCategory === tab.id
                ? 'bg-[#FFFFFF] dark:bg-[#1C1F26] text-[#27251F] dark:text-[#D4AF37] shadow-2xs'
                : 'text-[#716D65] dark:text-[#9CA3AF] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {idCategory !== 'athletes' ? (
        <StaffIdStudioPanel
          role={idCategory === 'referees' ? 'referee' : 'volunteer'}
          staffList={idCategory === 'referees' ? refereeStaff : volunteerStaff}
          settings={settings}
          photos={athletePhotos}
          onUpdateSettings={updateSettings}
          onUploadPhoto={handleStaffPhotoUpload}
          onClearPhoto={handleClearStaffPhoto}
          onOpenStaffImport={onOpenStaffImport}
          onNotify={onNotify}
        />
      ) : (
        <>
      {/* MODE CARDS (MIRRORS CERTIFICATE STUDIO) */}
      <div className="grid md:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => updateField('mode', 'designed')}
          className={`text-left rounded-2xl border p-4 transition-all ${
            settings.mode === 'designed'
              ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] shadow-[0_1px_3px_rgba(39,37,31,0.06)]'
              : 'bg-[#FFFDF9] dark:bg-[#111111] border-[#E8E2D8] dark:border-[#22201D] hover:border-[#D8D0C2]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[#8A692B] dark:text-[#DFBE76] flex items-center gap-1.5">
              <UserCheck className="w-4 h-4" />
              Built-In Accreditation Pass
            </span>
            {settings.mode === 'designed' && (
              <span className="px-2 py-0.5 rounded bg-[#B9954D] text-white text-[10px] font-extrabold">
                ACTIVE
              </span>
            )}
          </div>
          <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-1.5">
            Clean lanyard/pass layout with photo box, live athlete check-in QR code, manual access zones, and manual signature space.
          </p>
        </button>

        <button
          type="button"
          onClick={() => updateField('mode', 'template')}
          className={`text-left rounded-2xl border p-4 transition-all ${
            settings.mode === 'template'
              ? 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border-[#4776AD] shadow-[0_1px_3px_rgba(39,37,31,0.06)]'
              : 'bg-[#FFFDF9] dark:bg-[#111111] border-[#E8E2D8] dark:border-[#22201D] hover:border-[#D8D0C2]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[#2861CE] dark:text-[#6CA2FF] flex items-center gap-1.5">
              <ImagePlus className="w-4 h-4" />
              Attach Your Own ID Template (Auto-Fill)
            </span>
            {settings.mode === 'template' && (
              <span className="px-2 py-0.5 rounded bg-[#2861CE] text-white text-[10px] font-extrabold">
                ACTIVE
              </span>
            )}
          </div>
          <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-1.5">
            Upload your custom ID card artwork (PNG/JPG/SVG) and drag Photo Box, Check-In QR Code, Manual Access Areas, Signature Space &amp; Text onto it.
          </p>
        </button>
      </div>

      {/* MAIN STUDIO SPLIT: LEFT SETTINGS + RIGHT LIVE PREVIEW */}
      <div className="grid xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: OPTIONS */}
        <div className="xl:col-span-5 space-y-5">
          {/* 1. ATHLETE PHOTO & PASS SELECTION */}
          <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-3 text-xs shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
            <div className="flex items-center justify-between gap-2">
              <div className="font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-[#8A692B] dark:text-[#DFBE76]" />
                Athlete Photo &amp; Pass Selection
              </div>
              <span className="text-[11px] font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                {attachedPhotoCount} photo(s) attached
              </span>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#A09A90] dark:text-[#787268] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  setSelectedIndex(0);
                }}
                placeholder="Search athlete by name, dojo, or division..."
                className="w-full pl-9 pr-3 py-2 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
              />
            </div>

            <div className="max-h-40 overflow-y-auto space-y-1.5 scrollbar-thin pr-1">
              {filteredAthletes.map((athlete, idx) => {
                const isSelected = currentAthlete?.id === athlete.id;
                const hasPic = Boolean(athletePhotos[athlete.id]);
                return (
                  <button
                    key={athlete.id}
                    type="button"
                    onClick={() => setSelectedIndex(idx)}
                    className={`w-full text-left px-3 py-2 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                      isSelected
                        ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] text-[#27251F] dark:text-[#F5F2EB]'
                        : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#27251F] dark:text-[#F5F2EB] hover:border-[#D8D0C2]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-bold truncate">{athlete.name}</div>
                      <div className="text-[10px] text-[#716D65] dark:text-[#A8A298] truncate font-mono-tabular">
                        {athlete.dojo} · {getAthletePassCode(athlete.id)}
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-mono-tabular shrink-0 px-1.5 py-0.5 rounded ${
                        hasPic
                          ? 'bg-[#EBF5F0] dark:bg-[#0E2118] text-[#296D4C] dark:text-[#5AD197] border border-[#32835C]/40'
                          : 'text-[#A09A90] dark:text-[#787268]'
                      }`}
                    >
                      {hasPic ? 'Photo Ready' : 'Blank Frame'}
                    </span>
                  </button>
                );
              })}
              {filteredAthletes.length === 0 && (
                <div className="py-5 text-center text-[#716D65] dark:text-[#A8A298]">
                  No athletes match your search.
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!currentAthlete}
                  onClick={() => photoInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-[#2861CE] hover:bg-[#2050AE] disabled:opacity-40 text-white font-bold transition-colors"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {currentPhotoUrl ? 'Replace Pic' : 'Upload Athlete Pic'}
                </button>
                {currentPhotoUrl && (
                  <button
                    type="button"
                    onClick={handleClearCurrentPhoto}
                    title="Remove photo"
                    className="p-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#FCEEEC] border border-[#D8D0C2] dark:border-[#302D28] text-[#716D65] dark:text-[#A8A298] hover:text-[#C83E35] transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => void handlePhotoUpload(e)}
                />
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[#716D65] dark:text-[#A8A298] font-semibold">Card Role:</span>
                <select
                  value={settings.defaultRole}
                  onChange={(e) => updateField('defaultRole', e.target.value)}
                  className="px-2.5 py-1.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] font-bold uppercase focus:outline-none focus:border-[#B9954D]"
                >
                  <option value="ATHLETE">ATHLETE</option>
                  <option value="COACH">COACH</option>
                  <option value="OFFICIAL">OFFICIAL</option>
                  <option value="VIP">VIP</option>
                  <option value="MEDICAL">MEDICAL</option>
                  <option value="PRESS">PRESS</option>
                </select>
              </div>
            </div>
          </div>

          {/* 2. MANUAL ACCESS AREAS */}
          <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-3 text-xs shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#32835C] dark:text-[#4BC489]" />
                  Manual Access Areas
                </div>
                <p className="text-[11px] text-[#716D65] dark:text-[#A8A298] mt-0.5">
                  Enter tournament access areas manually (e.g. code &ldquo;1&rdquo;, &ldquo;FOP&rdquo;, &ldquo;VIP&rdquo;). Toggle which appear on passes.
                </p>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[#27251F] dark:text-[#F5F2EB] font-semibold cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={settings.showAccessZones}
                  onChange={(e) => updateField('showAccessZones', e.target.checked)}
                  className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#B9954D]"
                />
                Show
              </label>
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newZoneCode}
                onChange={(e) => setNewZoneCode(e.target.value)}
                placeholder="CODE"
                className="w-20 px-2.5 py-1.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular uppercase focus:outline-none focus:border-[#B9954D]"
              />
              <input
                type="text"
                value={newZoneName}
                onChange={(e) => setNewZoneName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddAccessArea();
                  }
                }}
                placeholder="Access area name (e.g. Tatami FOP)"
                className="flex-1 px-2.5 py-1.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
              />
              <input
                type="color"
                value={newZoneColor}
                onChange={(e) => setNewZoneColor(e.target.value)}
                className="w-8 h-8 p-0.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-lg cursor-pointer shrink-0"
              />
              <button
                type="button"
                onClick={handleAddAccessArea}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[10px] bg-[#32835C] hover:bg-[#296D4C] text-white font-bold shrink-0 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>

            <div className="space-y-1.5">
              {settings.accessAreas.map((zone) => {
                const activeForThisId = currentAthlete
                  ? isAccessAreaActiveForAthlete(zone, currentAthlete.id)
                  : zone.enabled;
                return (
                  <div
                    key={zone.id}
                    className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D]"
                  >
                    <input
                      type="checkbox"
                      checked={zone.enabled}
                      onChange={(e) =>
                        updateField(
                          'accessAreas',
                          settings.accessAreas.map((z) =>
                            z.id === zone.id ? { ...z, enabled: e.target.checked } : z,
                          ),
                        )
                      }
                      title="Include on passes"
                      className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#32835C]"
                    />
                    <span
                      className="w-3 h-3 rounded-sm shrink-0"
                      style={{ backgroundColor: zone.color }}
                    />
                    <span className="px-1.5 py-0.5 rounded bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] font-mono-tabular font-bold text-[#27251F] dark:text-[#F5F2EB]">
                      {zone.code}
                    </span>
                    <span className="flex-1 text-[#27251F] dark:text-[#F5F2EB] truncate">{zone.name}</span>
                    {currentAthlete && zone.enabled && (
                      <button
                        type="button"
                        onClick={() => handleToggleZoneForCurrentAthlete(zone.id)}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${
                          activeForThisId
                            ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D]/60 text-[#8A692B] dark:text-[#DFBE76]'
                            : 'bg-[#F7F4ED] dark:bg-[#000000] border-[#E8E2D8] dark:border-[#22201D] text-[#A09A90] dark:text-[#787268]'
                        }`}
                        title="Toggle this access zone for the currently previewed athlete"
                      >
                        This ID
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        updateField(
                          'accessAreas',
                          settings.accessAreas.filter((z) => z.id !== zone.id),
                        )
                      }
                      className="p-1 text-[#A09A90] dark:text-[#787268] hover:text-[#C83E35]"
                      title="Delete access zone"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. SIGNATURE BLANKS (EXACT CERTIFICATE STUDIO DESIGN) */}
          <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-3 text-xs shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-1.5">
                  <PenTool className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" />
                  Signature Blanks ({settings.signatories.length}/3)
                </div>
                <p className="text-[11px] text-[#716D65] dark:text-[#A8A298] mt-0.5">
                  Clean blanks are reserved above each line for hand signatures or federation stamps.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <label className="inline-flex items-center gap-1 text-[#27251F] dark:text-[#F5F2EB] font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.showSignatureBox}
                    onChange={(e) => updateField('showSignatureBox', e.target.checked)}
                    className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#B9954D]"
                  />
                  Show
                </label>
                <button
                  type="button"
                  disabled={settings.signatories.length >= 3}
                  onClick={() => handleAddSignatory('Authorized Signature')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[10px] bg-[#32835C] hover:bg-[#296D4C] disabled:opacity-40 text-white font-bold transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Blank
                </button>
              </div>
            </div>

            {settings.showSignatureBox && (
              <>
                <div className="flex flex-wrap gap-1.5">
                  {ID_SIGNATORY_PRESETS.map((preset) => {
                    const alreadyAdded = settings.signatories.some(
                      (s) => s.roleTitle.toLowerCase() === preset.toLowerCase(),
                    );
                    return (
                      <button
                        key={preset}
                        type="button"
                        disabled={alreadyAdded || settings.signatories.length >= 3}
                        onClick={() => handleAddSignatory(preset)}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold transition-colors ${
                          alreadyAdded
                            ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D]/60 text-[#8A692B] dark:text-[#DFBE76]'
                            : 'bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F7F4ED] dark:hover:bg-[#1A1916] border-[#E8E2D8] dark:border-[#22201D] text-[#27251F] dark:text-[#F5F2EB] disabled:opacity-40'
                        }`}
                      >
                        {alreadyAdded ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                        {preset}
                      </button>
                    );
                  })}
                </div>

                {settings.signatories.length === 0 ? (
                  <div className="py-3 text-center text-[#716D65] dark:text-[#A8A298] border border-dashed border-[#D8D0C2] dark:border-[#302D28] rounded-lg">
                    No signature blanks selected. Click a preset above or &quot;Add Blank&quot;.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {settings.signatories.map((sig, idx) => (
                      <div
                        key={sig.id}
                        className="rounded-lg bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-2.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-extrabold uppercase text-[#8A692B] dark:text-[#DFBE76]">
                            Signature Blank #{idx + 1}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => handleMoveSignatory(idx, -1)}
                              title="Move Left"
                              className="p-1 rounded bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] disabled:opacity-30 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]"
                            >
                              <ArrowLeft className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === settings.signatories.length - 1}
                              onClick={() => handleMoveSignatory(idx, 1)}
                              title="Move Right"
                              className="p-1 rounded bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] disabled:opacity-30 text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]"
                            >
                              <ArrowRight className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveSignatory(sig.id)}
                              title="Remove Signature Blank"
                              className="p-1 rounded bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] hover:bg-[#FCEEEC] text-[#716D65] dark:text-[#A8A298] hover:text-[#C83E35]"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] text-[#716D65] dark:text-[#A8A298] mb-0.5">
                              Role / Title (Required)
                            </label>
                            <input
                              type="text"
                              value={sig.roleTitle}
                              onChange={(e) =>
                                handleUpdateSignatory(sig.id, { roleTitle: e.target.value })
                              }
                              placeholder="e.g. Tournament Director"
                              className="w-full px-2.5 py-1.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-lg text-[#27251F] dark:text-[#F5F2EB] text-xs focus:outline-none focus:border-[#B9954D]"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-[#716D65] dark:text-[#A8A298] mb-0.5">
                              Printed Name (Optional)
                            </label>
                            <input
                              type="text"
                              value={sig.printedName}
                              onChange={(e) =>
                                handleUpdateSignatory(sig.id, { printedName: e.target.value })
                              }
                              placeholder="Blank for hand signature"
                              className="w-full px-2.5 py-1.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-lg text-[#27251F] dark:text-[#F5F2EB] text-xs focus:outline-none focus:border-[#B9954D]"
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>

          {/* 4. CARD LAYOUT, QR & BRANDING */}
          <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-4 space-y-3 text-xs shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
            <div className="font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5 text-[#B9954D] dark:text-[#D9B76E]" />
              Card Layout, Check-In QR &amp; Branding
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => updateField('orientation', 'portrait')}
                className={`py-2 px-3 rounded-[10px] border text-left font-bold transition-colors ${
                  settings.orientation === 'portrait'
                    ? 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border-[#2861CE] text-[#2861CE] dark:text-[#6CA2FF]'
                    : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                }`}
              >
                Portrait Lanyard (90&times;128mm)
              </button>
              <button
                type="button"
                onClick={() => updateField('orientation', 'landscape')}
                className={`py-2 px-3 rounded-[10px] border text-left font-bold transition-colors ${
                  settings.orientation === 'landscape'
                    ? 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border-[#2861CE] text-[#2861CE] dark:text-[#6CA2FF]'
                    : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                }`}
              >
                Landscape Pass (92&times;62mm)
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[#716D65] dark:text-[#A8A298] font-semibold mb-1">
                  Athlete Check-In QR Payload
                </label>
                <select
                  value={settings.qrMode}
                  onChange={(e) =>
                    updateField('qrMode', e.target.value as 'smart-link' | 'offline-text')
                  }
                  className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                >
                  <option value="smart-link">Live + Offline Profile URL</option>
                  <option value="offline-text">Zero-Internet Text QR Pass</option>
                </select>
              </div>
              <div className="flex flex-col justify-end pb-1.5">
                <label className="inline-flex items-center gap-2 text-[#27251F] dark:text-[#F5F2EB] font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.showQrCode}
                    onChange={(e) => updateField('showQrCode', e.target.checked)}
                    className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#B9954D]"
                  />
                  Include Athlete Check-In QR
                </label>
              </div>
            </div>

            <div className="flex flex-wrap gap-4 pt-1">
              <label className="inline-flex items-center gap-1.5 text-[#27251F] dark:text-[#F5F2EB] cursor-pointer">
                <input
                  type="radio"
                  name="photoMode"
                  checked={settings.photoMode === 'blank-frame'}
                  onChange={() => updateField('photoMode', 'blank-frame')}
                  className="accent-[#B9954D]"
                />
                Blank Photo Frame (Print &amp; Paste)
              </label>
              <label className="inline-flex items-center gap-1.5 text-[#27251F] dark:text-[#F5F2EB] cursor-pointer">
                <input
                  type="radio"
                  name="photoMode"
                  checked={settings.photoMode === 'initials'}
                  onChange={() => updateField('photoMode', 'initials')}
                  className="accent-[#B9954D]"
                />
                Monogram Initials Fallback
              </label>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 pt-1">
              <div className="sm:col-span-2">
                <label className="block text-[#716D65] dark:text-[#A8A298] font-semibold mb-1">
                  Tournament Title
                </label>
                <input
                  type="text"
                  value={settings.tournamentTitle}
                  onChange={(e) => updateField('tournamentTitle', e.target.value)}
                  className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                />
              </div>
              <div>
                <label className="block text-[#716D65] dark:text-[#A8A298] font-semibold mb-1">
                  Subtitle
                </label>
                <input
                  type="text"
                  value={settings.subtitle}
                  onChange={(e) => updateField('subtitle', e.target.value)}
                  className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                />
              </div>
              <div>
                <label className="block text-[#716D65] dark:text-[#A8A298] font-semibold mb-1">
                  Venue / Dates
                </label>
                <input
                  type="text"
                  value={settings.venueDates}
                  onChange={(e) => updateField('venueDates', e.target.value)}
                  className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#B9954D]"
                />
              </div>
            </div>

            {settings.mode === 'designed' && (
              <div className="pt-2 border-t border-[#EEE9E0] dark:border-[#1B1A17] space-y-2.5">
                <div className="text-[#27251F] dark:text-[#F5F2EB] font-semibold">Card Color Theme</div>
                <div className="grid grid-cols-2 gap-2">
                  {THEME_OPTIONS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => updateField('theme', t.id)}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-[10px] border text-left transition-colors ${
                        settings.theme === t.id
                          ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] text-[#27251F] dark:text-[#F5F2EB] font-bold'
                          : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#716D65] dark:text-[#A8A298] hover:border-[#D8D0C2] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                      }`}
                    >
                      <span className={`w-3.5 h-3.5 rounded-full border shrink-0 ${t.dot}`} />
                      <span className="truncate">{t.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-4 pt-1 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
              {[
                { label: 'Dojo', checked: settings.showDojo, key: 'showDojo' as const },
                { label: 'Division', checked: settings.showDivision, key: 'showDivision' as const },
                { label: 'Age/Weight', checked: settings.showAgeWeight, key: 'showAgeWeight' as const },
                { label: 'Pass Code', checked: settings.showPassCode, key: 'showPassCode' as const },
              ].map((item) => (
                <label
                  key={item.key}
                  className="inline-flex items-center gap-1.5 text-[#27251F] dark:text-[#F5F2EB] cursor-pointer pt-1"
                >
                  <input
                    type="checkbox"
                    checked={item.checked}
                    onChange={(e) => updateField(item.key, e.target.checked)}
                    className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#B9954D]"
                  />
                  {item.label}
                </label>
              ))}
            </div>
          </div>

          {/* 5. CUSTOM TEMPLATE UPLOAD & AUTO-FILL CONTROLS */}
          {settings.mode === 'template' && (
            <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#111111] border border-[#2861CE]/30 p-4 space-y-4 text-xs shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-extrabold uppercase tracking-wider text-[#2861CE] dark:text-[#6CA2FF]">
                    Attached ID Card Template
                  </div>
                  <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] truncate max-w-[230px]">
                    {settings.templateFileName
                      ? `Loaded: ${settings.templateFileName}`
                      : 'No template image attached yet'}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={uploadingTemplate}
                    onClick={() => templateInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-[#2861CE] hover:bg-[#2050AE] text-white font-bold transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {templatePreviewUrl ? 'Replace File' : 'Attach Template'}
                  </button>
                  {templatePreviewUrl && (
                    <button
                      type="button"
                      onClick={handleClearTemplate}
                      className="p-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#FCEEEC] border border-[#E8E2D8] dark:border-[#22201D] text-[#716D65] dark:text-[#A8A298] hover:text-[#C83E35] transition-colors"
                      title="Remove attached template"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <input
                    ref={templateInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    className="hidden"
                    onChange={(e) => void handleTemplateUpload(e)}
                  />
                </div>
              </div>

              <div className="space-y-2 pt-2 border-t border-[#EEE9E0] dark:border-[#1B1A17]">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#27251F] dark:text-[#F5F2EB]">
                    Auto-Fill Elements (Click to style, drag on preview)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateField('templateFields', getDefaultIdTemplateFields())
                    }
                    className="text-[11px] text-[#2861CE] dark:text-[#6CA2FF] hover:text-[#2050AE] font-semibold"
                  >
                    Reset Positions
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {/* Photo Box */}
                  <div
                    className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                      selectedField === 'photoBox'
                        ? 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border-[#2861CE] text-[#27251F] dark:text-[#F5F2EB]'
                        : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#27251F] dark:text-[#F5F2EB] hover:border-[#D8D0C2]'
                    }`}
                    onClick={() => setSelectedField('photoBox')}
                  >
                    <label
                      className="flex items-center gap-1.5 cursor-pointer"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={settings.templateFields.photoBox.enabled}
                        onChange={(e) => {
                          updateSettings({
                            ...settings,
                            templateFields: {
                              ...settings.templateFields,
                              photoBox: {
                                ...settings.templateFields.photoBox,
                                enabled: e.target.checked,
                              },
                            },
                          });
                          setSelectedField('photoBox');
                        }}
                        className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#2861CE]"
                      />
                      <span className="font-semibold">Photo Box</span>
                    </label>
                  </div>

                  {/* Check-In QR */}
                  <div
                    className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                      selectedField === 'qrCode'
                        ? 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border-[#2861CE] text-[#27251F] dark:text-[#F5F2EB]'
                        : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#27251F] dark:text-[#F5F2EB] hover:border-[#D8D0C2]'
                    }`}
                    onClick={() => setSelectedField('qrCode')}
                  >
                    <label
                      className="flex items-center gap-1.5 cursor-pointer"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={settings.templateFields.qrCode.enabled}
                        onChange={(e) => {
                          updateSettings({
                            ...settings,
                            templateFields: {
                              ...settings.templateFields,
                              qrCode: {
                                ...settings.templateFields.qrCode,
                                enabled: e.target.checked,
                              },
                            },
                          });
                          setSelectedField('qrCode');
                        }}
                        className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#2861CE]"
                      />
                      <span className="font-semibold">Check-In QR</span>
                    </label>
                  </div>

                  {TEMPLATE_TEXT_FIELDS.map((fm) => {
                    const cfg = settings.templateFields[fm.key];
                    const isSelected = selectedField === fm.key;
                    return (
                      <div
                        key={fm.key}
                        className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border-[#2861CE] text-[#27251F] dark:text-[#F5F2EB]'
                            : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#27251F] dark:text-[#F5F2EB] hover:border-[#D8D0C2]'
                        }`}
                        onClick={() => setSelectedField(fm.key)}
                      >
                        <label
                          className="flex items-center gap-1.5 cursor-pointer min-w-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="checkbox"
                            checked={cfg.enabled}
                            onChange={(e) => {
                              updateTemplateTextField(fm.key, { enabled: e.target.checked });
                              setSelectedField(fm.key);
                            }}
                            className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#2861CE]"
                          />
                          <span className="truncate font-semibold">{fm.label}</span>
                        </label>
                      </div>
                    );
                  })}

                  <div
                    className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                      selectedField === 'accessZones'
                        ? 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border-[#2861CE] text-[#27251F] dark:text-[#F5F2EB]'
                        : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#27251F] dark:text-[#F5F2EB] hover:border-[#D8D0C2]'
                    }`}
                    onClick={() => setSelectedField('accessZones')}
                  >
                    <label
                      className="flex items-center gap-1.5 cursor-pointer"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={settings.templateFields.accessZones.enabled}
                        onChange={(e) => {
                          updateSettings({
                            ...settings,
                            templateFields: {
                              ...settings.templateFields,
                              accessZones: {
                                ...settings.templateFields.accessZones,
                                enabled: e.target.checked,
                              },
                            },
                          });
                          setSelectedField('accessZones');
                        }}
                        className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#2861CE]"
                      />
                      <span className="font-semibold">Access Zones</span>
                    </label>
                  </div>

                  <div
                    className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                      selectedField === 'signatures'
                        ? 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border-[#2861CE] text-[#27251F] dark:text-[#F5F2EB]'
                        : 'bg-[#FFFFFF] dark:bg-[#161616] border-[#E8E2D8] dark:border-[#22201D] text-[#27251F] dark:text-[#F5F2EB] hover:border-[#D8D0C2]'
                    }`}
                    onClick={() => setSelectedField('signatures')}
                  >
                    <label
                      className="flex items-center gap-1.5 cursor-pointer"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={settings.templateFields.signatures.enabled}
                        onChange={(e) => {
                          updateSettings({
                            ...settings,
                            templateFields: {
                              ...settings.templateFields,
                              signatures: {
                                ...settings.templateFields.signatures,
                                enabled: e.target.checked,
                              },
                            },
                          });
                          setSelectedField('signatures');
                        }}
                        className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#2861CE]"
                      />
                      <span className="font-semibold">Signature Row</span>
                    </label>
                  </div>
                </div>

                {/* Selected element size/style controls */}
                {selectedField === 'photoBox' && (
                  <div className="rounded-lg bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-3 grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[10px] text-[#716D65] dark:text-[#A8A298] mb-0.5">
                        Width (%): {settings.templateFields.photoBox.wPct}%
                      </label>
                      <input
                        type="range"
                        min={15}
                        max={55}
                        value={settings.templateFields.photoBox.wPct}
                        onChange={(e) =>
                          updateSettings({
                            ...settings,
                            templateFields: {
                              ...settings.templateFields,
                              photoBox: {
                                ...settings.templateFields.photoBox,
                                wPct: Number(e.target.value),
                              },
                            },
                          })
                        }
                        className="w-full accent-[#2861CE]"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] text-[#716D65] dark:text-[#A8A298] mb-0.5">
                        Height (%): {settings.templateFields.photoBox.hPct}%
                      </label>
                      <input
                        type="range"
                        min={15}
                        max={55}
                        value={settings.templateFields.photoBox.hPct}
                        onChange={(e) =>
                          updateSettings({
                            ...settings,
                            templateFields: {
                              ...settings.templateFields,
                              photoBox: {
                                ...settings.templateFields.photoBox,
                                hPct: Number(e.target.value),
                              },
                            },
                          })
                        }
                        className="w-full accent-[#2861CE]"
                      />
                    </div>
                  </div>
                )}

                {selectedField === 'qrCode' && (
                  <div className="rounded-lg bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-3">
                    <label className="block text-[10px] text-[#716D65] dark:text-[#A8A298] mb-0.5">
                      QR Code Size (%): {settings.templateFields.qrCode.sizePct}%
                    </label>
                    <input
                      type="range"
                      min={14}
                      max={45}
                      value={settings.templateFields.qrCode.sizePct}
                      onChange={(e) =>
                        updateSettings({
                          ...settings,
                          templateFields: {
                            ...settings.templateFields,
                            qrCode: {
                              ...settings.templateFields.qrCode,
                              sizePct: Number(e.target.value),
                            },
                          },
                        })
                      }
                      className="w-full accent-[#2861CE]"
                    />
                  </div>
                )}

                {activeTextCfg &&
                  selectedField !== 'photoBox' &&
                  selectedField !== 'qrCode' &&
                  selectedField !== 'accessZones' &&
                  selectedField !== 'signatures' && (
                    <div className="rounded-lg bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-3 space-y-2.5">
                      <div className="text-[11px] font-bold text-[#2861CE] dark:text-[#6CA2FF]">
                        Styling: {TEMPLATE_TEXT_FIELDS.find((f) => f.key === selectedField)?.label}
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        <div>
                          <label className="block text-[10px] text-[#716D65] dark:text-[#A8A298] mb-0.5">
                            Font Size (pt)
                          </label>
                          <input
                            type="number"
                            min={5}
                            max={28}
                            value={activeTextCfg.fontSize}
                            onChange={(e) =>
                              updateTemplateTextField(
                                selectedField as IdTemplateTextFieldKey,
                                {
                                  fontSize: Math.max(5, Math.min(28, Number(e.target.value) || 9)),
                                },
                              )
                            }
                            className="w-full px-2 py-1 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-lg text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#2861CE]"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-[#716D65] dark:text-[#A8A298] mb-0.5">
                            Color
                          </label>
                          <input
                            type="color"
                            value={activeTextCfg.color}
                            onChange={(e) =>
                              updateTemplateTextField(
                                selectedField as IdTemplateTextFieldKey,
                                { color: e.target.value },
                              )
                            }
                            className="w-full h-[26px] px-0.5 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-lg cursor-pointer"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-[#716D65] dark:text-[#A8A298] mb-0.5">
                            Align
                          </label>
                          <select
                            value={activeTextCfg.align}
                            onChange={(e) =>
                              updateTemplateTextField(
                                selectedField as IdTemplateTextFieldKey,
                                { align: e.target.value as 'left' | 'center' | 'right' },
                              )
                            }
                            className="w-full px-2 py-1 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded-lg text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#2861CE]"
                          >
                            <option value="left">Left</option>
                            <option value="center">Center</option>
                            <option value="right">Right</option>
                          </select>
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-3 pt-1">
                        <div className="flex items-center gap-3">
                          <label className="inline-flex items-center gap-1 cursor-pointer text-[#27251F] dark:text-[#F5F2EB]">
                            <input
                              type="checkbox"
                              checked={activeTextCfg.bold}
                              onChange={(e) =>
                                updateTemplateTextField(
                                  selectedField as IdTemplateTextFieldKey,
                                  { bold: e.target.checked },
                                )
                              }
                              className="accent-[#2861CE]"
                            />
                            Bold
                          </label>
                          <label className="inline-flex items-center gap-1 cursor-pointer text-[#27251F] dark:text-[#F5F2EB]">
                            <input
                              type="checkbox"
                              checked={activeTextCfg.uppercase}
                              onChange={(e) =>
                                updateTemplateTextField(
                                  selectedField as IdTemplateTextFieldKey,
                                  { uppercase: e.target.checked },
                                )
                              }
                              className="accent-[#2861CE]"
                            />
                            UPPERCASE
                          </label>
                        </div>
                        <span className="font-mono-tabular text-[10px] text-[#716D65] dark:text-[#A8A298]">
                          X: {activeTextCfg.xPct.toFixed(0)}% · Y: {activeTextCfg.yPct.toFixed(0)}%
                        </span>
                      </div>
                    </div>
                  )}

                {selectedField === 'signatures' && (
                  <div className="rounded-lg bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] text-[#27251F] dark:text-[#F5F2EB] font-semibold">
                        Line &amp; Label Color:
                      </label>
                      <input
                        type="color"
                        value={settings.templateFields.signatures.color}
                        onChange={(e) =>
                          updateSettings({
                            ...settings,
                            templateFields: {
                              ...settings.templateFields,
                              signatures: {
                                ...settings.templateFields.signatures,
                                color: e.target.value,
                              },
                            },
                          })
                        }
                        className="w-10 h-6 bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] rounded cursor-pointer"
                      />
                    </div>
                    <span className="font-mono-tabular text-[10px] text-[#716D65] dark:text-[#A8A298]">
                      Vertical Y: {settings.templateFields.signatures.yPct.toFixed(0)}%
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: LIVE ID CARD PREVIEW */}
        <div className="xl:col-span-7 xl:sticky xl:top-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-2">
              Live ID Card Preview
              {settings.mode === 'template' && templatePreviewUrl && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDF3FC] dark:bg-[#0E1A2E] border border-[#2861CE]/30 text-[10px] font-bold text-[#2861CE] dark:text-[#6CA2FF]">
                  <Move className="w-3 h-3" />
                  Drag items onto your template
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={safeIndex <= 0}
                onClick={() => setSelectedIndex((p) => Math.max(0, p - 1))}
                aria-label="Previous athlete"
                className="p-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] disabled:opacity-30"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] font-bold min-w-[54px] text-center">
                {filteredAthletes.length > 0 ? `${safeIndex + 1} / ${filteredAthletes.length}` : '0 / 0'}
              </span>
              <button
                type="button"
                disabled={safeIndex >= filteredAthletes.length - 1}
                onClick={() =>
                  setSelectedIndex((p) => Math.min(filteredAthletes.length - 1, p + 1))
                }
                aria-label="Next athlete"
                className="p-1.5 rounded-lg bg-[#FFFFFF] dark:bg-[#161616] border border-[#E8E2D8] dark:border-[#22201D] text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB] disabled:opacity-30"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="rounded-[20px] bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D] p-5 md:p-8 flex flex-col items-center justify-center shadow-[inset_0_1px_2px_rgba(39,37,31,0.03)]">
            {!currentAthlete ? (
              <div className="py-20 text-center text-sm text-[#716D65] dark:text-[#A8A298]">
                Register or load sample athletes first to preview ID passes.
              </div>
            ) : settings.mode === 'template' ? (
              <div
                ref={canvasBoxRef}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={() => setDraggingTarget(null)}
                onPointerLeave={() => setDraggingTarget(null)}
                className={`relative w-full rounded-2xl overflow-hidden border border-[#E8E2D8] dark:border-[#22201D] bg-[#FFFDF9] dark:bg-[#111111] shadow-[0_12px_32px_rgba(39,37,31,0.08)] select-none touch-none ${
                  isPortrait ? 'max-w-[380px] aspect-[90/128]' : 'max-w-[540px] aspect-[92/62]'
                }`}
              >
                {templatePreviewUrl ? (
                  <>
                    <img
                      src={templatePreviewUrl}
                      alt="Attached ID card template"
                      draggable={false}
                      className="absolute inset-0 w-full h-full object-fill pointer-events-none"
                    />

                    {/* Photo Box */}
                    {settings.templateFields.photoBox.enabled && (
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setSelectedField('photoBox');
                          setDraggingTarget('photoBox');
                        }}
                        style={{
                          left: `${settings.templateFields.photoBox.xPct}%`,
                          top: `${settings.templateFields.photoBox.yPct}%`,
                          width: `${settings.templateFields.photoBox.wPct}%`,
                          height: `${settings.templateFields.photoBox.hPct}%`,
                          transform: 'translate(-50%, -50%)',
                        }}
                        className={`absolute cursor-move rounded-lg overflow-hidden bg-slate-100 border-2 flex items-center justify-center ${
                          selectedField === 'photoBox'
                            ? 'border-blue-500 ring-2 ring-blue-500/40'
                            : 'border-slate-400 hover:border-blue-400'
                        }`}
                      >
                        {currentPhotoUrl ? (
                          <img
                            src={currentPhotoUrl}
                            alt={currentAthlete.name}
                            draggable={false}
                            className="w-full h-full object-cover pointer-events-none"
                          />
                        ) : (
                          <span className="text-[10px] font-extrabold text-slate-400 text-center px-1">
                            {settings.photoMode === 'initials'
                              ? currentAthlete.name.slice(0, 2).toUpperCase()
                              : 'AFFIX PHOTO'}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Check-In QR */}
                    {settings.templateFields.qrCode.enabled && settings.showQrCode && qrDataUrl && (
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setSelectedField('qrCode');
                          setDraggingTarget('qrCode');
                        }}
                        style={{
                          left: `${settings.templateFields.qrCode.xPct}%`,
                          top: `${settings.templateFields.qrCode.yPct}%`,
                          width: `${settings.templateFields.qrCode.sizePct}%`,
                          transform: 'translate(-50%, -50%)',
                        }}
                        className={`absolute cursor-move aspect-square bg-white p-1 rounded-lg shadow ${
                          selectedField === 'qrCode'
                            ? 'ring-2 ring-blue-500'
                            : 'hover:ring-1 hover:ring-blue-400'
                        }`}
                      >
                        <img
                          src={qrDataUrl}
                          alt="Athlete Check-In QR"
                          draggable={false}
                          className="w-full h-full object-contain pointer-events-none"
                        />
                      </div>
                    )}

                    {/* Draggable Text Fields */}
                    {TEMPLATE_TEXT_FIELDS.map((fm) => {
                      const cfg = settings.templateFields[fm.key];
                      if (!cfg.enabled) return null;
                      const raw =
                        fm.key === 'tournamentTitle'
                          ? settings.tournamentTitle
                          : fm.key === 'subtitle'
                            ? settings.subtitle
                            : fm.key === 'roleBadge'
                              ? settings.defaultRole
                              : fm.key === 'athleteName'
                                ? currentAthlete.name
                                : fm.key === 'dojo'
                                  ? currentAthlete.dojo
                                  : fm.key === 'divisionName'
                                    ? currentDivisionText
                                    : fm.key === 'ageWeight'
                                      ? `${currentAthlete.gender} · ${currentAge ?? '—'}y · ${currentAthlete.weight}kg`
                                      : currentPassCode;
                      const display = cfg.uppercase ? raw.toUpperCase() : raw;
                      const alignTransform =
                        cfg.align === 'left'
                          ? 'translate(0%, -50%)'
                          : cfg.align === 'right'
                            ? 'translate(-100%, -50%)'
                            : 'translate(-50%, -50%)';
                      return (
                        <div
                          key={fm.key}
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setSelectedField(fm.key);
                            setDraggingTarget(fm.key);
                          }}
                          style={{
                            left: `${cfg.xPct}%`,
                            top: `${cfg.yPct}%`,
                            transform: alignTransform,
                            color: cfg.color,
                            fontSize: `${Math.max(8, cfg.fontSize * 1.15)}px`,
                            fontWeight: cfg.bold ? 800 : 500,
                            textAlign: cfg.align,
                          }}
                          className={`absolute cursor-move px-1.5 py-0.5 rounded whitespace-nowrap ${
                            selectedField === fm.key
                              ? 'ring-2 ring-blue-500 bg-blue-500/10'
                              : 'hover:ring-1 hover:ring-blue-400/70'
                          }`}
                        >
                          {display}
                        </div>
                      );
                    })}

                    {/* Access Zones Row */}
                    {settings.templateFields.accessZones.enabled &&
                      settings.showAccessZones &&
                      currentActiveZones.length > 0 && (
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setSelectedField('accessZones');
                            setDraggingTarget('accessZones');
                          }}
                          style={{
                            left: `${settings.templateFields.accessZones.xPct}%`,
                            top: `${settings.templateFields.accessZones.yPct}%`,
                            transform: 'translate(-50%, -50%)',
                          }}
                          className={`absolute cursor-move flex flex-wrap items-center justify-center gap-1 px-2 py-1 rounded ${
                            selectedField === 'accessZones'
                              ? 'ring-2 ring-blue-500 bg-blue-500/10'
                              : 'hover:ring-1 hover:ring-blue-400/70'
                          }`}
                        >
                          {currentActiveZones.map((z) => (
                            <span
                              key={z.id}
                              style={{ backgroundColor: z.color }}
                              className="px-2 py-0.5 rounded text-[10px] font-extrabold text-white shadow-sm"
                            >
                              {z.code}
                            </span>
                          ))}
                        </div>
                      )}

                    {/* Signature Blanks Row (Certificate Studio Style) */}
                    {settings.templateFields.signatures.enabled &&
                      settings.showSignatureBox &&
                      settings.signatories.length > 0 && (
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setSelectedField('signatures');
                            setDraggingTarget('signatures');
                          }}
                          style={{
                            top: `${settings.templateFields.signatures.yPct}%`,
                            color: settings.templateFields.signatures.color,
                          }}
                          className={`absolute left-[8%] right-[8%] -translate-y-1/2 cursor-ns-resize py-1 px-2 rounded ${
                            selectedField === 'signatures'
                              ? 'ring-2 ring-blue-500 bg-blue-500/10'
                              : 'hover:ring-1 hover:ring-blue-400/70'
                          }`}
                        >
                          <div
                            className="grid gap-4 items-end"
                            style={{
                              gridTemplateColumns: `repeat(${Math.min(3, settings.signatories.length)}, minmax(0, 1fr))`,
                            }}
                          >
                            {settings.signatories.slice(0, 3).map((sig) => (
                              <div key={sig.id} className="text-center">
                                <div className="h-4" />
                                <div
                                  className="border-t pt-0.5 text-[9px] font-bold truncate"
                                  style={{
                                    borderColor: settings.templateFields.signatures.color,
                                  }}
                                >
                                  {sig.printedName.trim() || sig.roleTitle}
                                </div>
                                <div className="text-[7px] opacity-75 truncate">
                                  {sig.printedName.trim() ? sig.roleTitle : 'Signature'}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                  </>
                ) : (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                    <ImagePlus className="w-10 h-10 text-[#2861CE] mb-3" />
                    <div className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
                      Upload Your Custom ID Card Template
                    </div>
                    <p className="text-xs text-[#716D65] dark:text-[#A8A298] max-w-xs mt-1">
                      Attach a PNG, JPG, WebP, or SVG ID pass background and drag Photo Box, Check-In QR, Signature Blanks &amp; text onto it.
                    </p>
                    <button
                      type="button"
                      onClick={() => templateInputRef.current?.click()}
                      className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#2861CE] hover:bg-[#2050AE] text-white text-xs font-extrabold transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Choose Template Image
                    </button>
                  </div>
                )}
              </div>
            ) : isPortrait ? (
              /* BUILT-IN PORTRAIT LANYARD CARD (90 x 128mm) */
              <div className="w-full max-w-[380px] aspect-[90/128] rounded-2xl bg-white text-slate-900 shadow-2xl overflow-hidden flex flex-col justify-between border border-slate-300 select-none">
                {/* Header */}
                <div className={`${activeTheme.headerBg} px-4 pt-2 pb-3 text-center text-white`}>
                  <div className="w-12 h-2 bg-slate-200/90 rounded-full mx-auto mb-2 shadow-inner" />
                  <div className="text-[11px] font-extrabold tracking-wide uppercase truncate">
                    {settings.tournamentTitle}
                  </div>
                  <div className="text-[9px] text-slate-300 truncate mt-0.5">
                    {settings.subtitle} · {settings.venueDates}
                  </div>
                  <div className="mt-2 inline-block px-6 py-0.5 rounded-md font-black text-[10px] tracking-widest uppercase shadow-sm">
                    <span className={`px-5 py-0.5 rounded ${activeTheme.roleBadge}`}>
                      {settings.defaultRole}
                    </span>
                  </div>
                </div>

                {/* Photo + Check-In QR Row */}
                <div className="px-5 pt-3 grid grid-cols-2 gap-4 items-center">
                  {/* Photo Frame */}
                  <div className="aspect-[32/38] rounded-xl border-2 border-slate-300 bg-slate-50 overflow-hidden flex flex-col items-center justify-center relative shadow-inner">
                    {currentPhotoUrl ? (
                      <img
                        src={currentPhotoUrl}
                        alt={currentAthlete.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="text-center p-2">
                        <div className="text-xs font-black text-slate-400 tracking-wider">
                          {settings.photoMode === 'initials'
                            ? currentAthlete.name.slice(0, 2).toUpperCase()
                            : 'AFFIX PHOTO'}
                        </div>
                        <div className="text-[9px] text-slate-400 mt-0.5">35&times;45mm</div>
                      </div>
                    )}
                  </div>

                  {/* Check-In QR */}
                  {settings.showQrCode ? (
                    <div className="rounded-xl border border-slate-200 bg-white p-1.5 flex flex-col items-center justify-center shadow-sm">
                      {qrDataUrl ? (
                        <img
                          src={qrDataUrl}
                          alt={`Check-In QR for ${currentAthlete.name}`}
                          className="w-full aspect-square object-contain"
                        />
                      ) : (
                        <div className="w-full aspect-square flex items-center justify-center text-[10px] text-slate-400">
                          QR...
                        </div>
                      )}
                      <div className="text-[8px] font-extrabold font-mono-tabular text-slate-600 mt-0.5 flex items-center gap-1">
                        <QrCode className="w-2.5 h-2.5" />
                        CHECK-IN · {currentPassCode}
                      </div>
                    </div>
                  ) : (
                    <div className="aspect-square rounded-xl border border-dashed border-slate-200 flex items-center justify-center text-[10px] text-slate-400">
                      QR Hidden
                    </div>
                  )}
                </div>

                {/* Athlete Info */}
                <div className="px-5 text-center space-y-0.5 my-auto py-2">
                  <div className="text-lg font-black text-slate-900 uppercase tracking-tight leading-tight truncate">
                    {currentAthlete.name}
                  </div>
                  {settings.showDojo && (
                    <div className="text-xs font-bold text-slate-600 truncate">
                      {currentAthlete.dojo}
                    </div>
                  )}
                  {settings.showDivision && (
                    <div className={`text-[11px] font-extrabold truncate ${activeTheme.accentText}`}>
                      {currentDivisionText}
                    </div>
                  )}
                  {settings.showAgeWeight && (
                    <div className="text-[10px] font-mono-tabular text-slate-500">
                      {currentAthlete.gender} · {currentAge !== null ? `${currentAge} yrs` : '—'} ·{' '}
                      {currentAthlete.weight} kg
                      {settings.showPassCode ? ` · ${currentPassCode}` : ''}
                    </div>
                  )}
                </div>

                {/* Access Zones */}
                {settings.showAccessZones && currentActiveZones.length > 0 && (
                  <div className="mx-4 rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-2 space-y-1">
                    <div className="text-[8px] font-extrabold uppercase tracking-wider text-slate-500">
                      Authorized Access Areas
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {currentActiveZones.map((z) => (
                        <span
                          key={z.id}
                          style={{ backgroundColor: z.color }}
                          className="px-2 py-0.5 rounded text-[9px] font-extrabold text-white"
                        >
                          {z.code} · {z.name}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Signature Blanks (Certificate Studio Style) */}
                {settings.showSignatureBox && settings.signatories.length > 0 ? (
                  <div className="px-5 pt-2 pb-3 mt-1">
                    <div
                      className="grid gap-4 items-end"
                      style={{
                        gridTemplateColumns: `repeat(${Math.min(3, settings.signatories.length)}, minmax(0, 1fr))`,
                      }}
                    >
                      {settings.signatories.slice(0, 3).map((sig) => (
                        <div key={sig.id} className="text-center">
                          <div className="h-6" />
                          <div className="border-t border-slate-500 pt-1 text-[9px] font-bold text-slate-900 truncate">
                            {sig.printedName.trim() || sig.roleTitle}
                          </div>
                          <div className="text-[7.5px] text-slate-500 truncate">
                            {sig.printedName.trim() ? sig.roleTitle : 'Signature'}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="h-3" />
                )}
              </div>
            ) : (
              /* BUILT-IN LANDSCAPE PASS (92 x 62mm) */
              <div className="w-full max-w-[540px] aspect-[92/62] rounded-2xl bg-white text-slate-900 shadow-2xl overflow-hidden flex flex-col justify-between border border-slate-300 select-none">
                <div className={`${activeTheme.headerBg} px-4 py-2 flex items-center justify-between gap-3 text-white`}>
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold uppercase tracking-wide truncate">
                      {settings.tournamentTitle}
                    </div>
                    <div className="text-[9px] text-slate-300 truncate">
                      {settings.subtitle} · {settings.venueDates}
                    </div>
                  </div>
                  <span className={`px-3 py-0.5 rounded text-[10px] font-black uppercase shrink-0 ${activeTheme.roleBadge}`}>
                    {settings.defaultRole}
                  </span>
                </div>

                <div className="px-4 py-2.5 flex items-center gap-4 flex-1 min-h-0">
                  {/* Photo Box */}
                  <div className="w-[22%] aspect-[3/4] rounded-lg border-2 border-slate-300 bg-slate-50 overflow-hidden flex items-center justify-center shrink-0">
                    {currentPhotoUrl ? (
                      <img
                        src={currentPhotoUrl}
                        alt={currentAthlete.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-[9px] font-black text-slate-400 text-center px-1">
                        {settings.photoMode === 'initials'
                          ? currentAthlete.name.slice(0, 2).toUpperCase()
                          : 'PHOTO'}
                      </span>
                    )}
                  </div>

                  {/* Center Info */}
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="text-base font-black text-slate-900 uppercase truncate">
                      {currentAthlete.name}
                    </div>
                    {settings.showDojo && (
                      <div className="text-xs font-bold text-slate-600 truncate">
                        {currentAthlete.dojo}
                      </div>
                    )}
                    {settings.showDivision && (
                      <div className={`text-[11px] font-extrabold truncate ${activeTheme.accentText}`}>
                        {currentDivisionText}
                      </div>
                    )}
                    {settings.showAgeWeight && (
                      <div className="text-[10px] font-mono-tabular text-slate-500">
                        {currentAthlete.gender} · {currentAge ?? '—'} yrs · {currentAthlete.weight} kg
                        {settings.showPassCode ? ` · ${currentPassCode}` : ''}
                      </div>
                    )}

                    {settings.showAccessZones && currentActiveZones.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {currentActiveZones.map((z) => (
                          <span
                            key={z.id}
                            style={{ backgroundColor: z.color }}
                            className="px-2 py-0.5 rounded text-[9px] font-extrabold text-white"
                          >
                            {z.code}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Check-In QR */}
                  {settings.showQrCode && (
                    <div className="w-[23%] flex flex-col items-center justify-center shrink-0">
                      <div className="w-full aspect-square rounded-lg border border-slate-200 p-1 bg-white">
                        {qrDataUrl && (
                          <img
                            src={qrDataUrl}
                            alt={`Check-In QR for ${currentAthlete.name}`}
                            className="w-full h-full object-contain"
                          />
                        )}
                      </div>
                      <span className="text-[8px] font-mono-tabular font-bold text-slate-600 mt-0.5">
                        {currentPassCode}
                      </span>
                    </div>
                  )}
                </div>

                {/* Landscape Footer Signature Blanks */}
                {settings.showSignatureBox && settings.signatories.length > 0 && (
                  <div className="px-5 pb-2.5 pt-1 border-t border-slate-100">
                    <div
                      className="grid gap-6 items-end"
                      style={{
                        gridTemplateColumns: `repeat(${Math.min(3, settings.signatories.length)}, minmax(0, 1fr))`,
                      }}
                    >
                      {settings.signatories.slice(0, 3).map((sig) => (
                        <div key={sig.id} className="text-center">
                          <div className="h-4" />
                          <div className="border-t border-slate-400 pt-0.5 text-[8.5px] font-bold text-slate-900 truncate">
                            {sig.printedName.trim() || sig.roleTitle}
                          </div>
                          <div className="text-[7px] text-slate-500 truncate">
                            {sig.printedName.trim() ? sig.roleTitle : 'Signature'}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
        </>
      )}
    </div>
  );
}
