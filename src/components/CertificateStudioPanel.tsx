import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Check,
  Download,
  FileCheck2,
  ImagePlus,
  Move,
  Palette,
  PenTool,
  Plus,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type { MedalPlaceKey } from '../utils/athleteStats';
import {
  downloadCertificatesPdf,
  getDefaultCertificateSettings,
  getDefaultStaffProfile,
  getDefaultTemplateFields,
  loadCertificateTemplateImage,
  processCertificateTemplateFile,
  resolveStaffProfile,
  saveCertificateTemplateImage,
  SIGNATORY_PRESETS,
  type CertificateCategory,
  type CertificateSettings,
  type CertificateSignatory,
  type CertificateStaffProfile,
  type CertificateTemplateFields,
  type CertificateTheme,
  type TemplateFieldKey,
} from '../utils/pdfPassesAndCerts';

interface CertificateStudioPanelProps {
  settings: CertificateSettings;
  onChange: (next: CertificateSettings) => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
  initialCategory?: CertificateCategory;
}

function getFieldMetaForCategory(category: CertificateCategory): Array<{
  key: TemplateFieldKey;
  label: string;
  sampleValue: (
    s: CertificateSettings,
    place: MedalPlaceKey,
    staffProfile: CertificateStaffProfile | null,
  ) => string;
}> {
  if (category === 'referee' || category === 'volunteer') {
    const isRef = category === 'referee';
    return [
      {
        key: 'athleteName',
        label: isRef ? 'Referee Name' : 'Volunteer Name',
        sampleValue: () => (isRef ? 'Sensei Rajesh Kumar' : 'Anita Verma'),
      },
      {
        key: 'awardTitle',
        label: 'Recognition Banner',
        sampleValue: (_s, _p, prof) =>
          prof?.ribbonTitle ||
          (isRef ? 'OFFICIAL REFEREE · CHAMPIONSHIP SERVICE' : 'TOURNAMENT VOLUNTEER · DEDICATED SERVICE'),
      },
      {
        key: 'divisionName',
        label: 'Role / Service Area',
        sampleValue: (_s, _p, prof) =>
          prof?.serviceHighlight ||
          (isRef ? 'Officiating Panel · Referee & Judge Corps' : 'Tournament Operations & Event Support'),
      },
      {
        key: 'dojo',
        label: 'Dojo / Affiliation',
        sampleValue: (s) =>
          isRef
            ? 'National Karate Federation'
            : s.organizer || 'State Organizing Committee',
      },
      {
        key: 'eventDate',
        label: 'Event Date',
        sampleValue: (s) => s.eventDate || '01 December 2026',
      },
      {
        key: 'tournamentTitle',
        label: 'Tournament Title',
        sampleValue: (s) => s.tournamentTitle || 'KAAI OPEN KARATE CHAMPIONSHIP',
      },
    ];
  }

  return [
    {
      key: 'athleteName',
      label: 'Athlete Name',
      sampleValue: () => 'Aarav Sharma',
    },
    {
      key: 'awardTitle',
      label: 'Medal / Place',
      sampleValue: (_s, place) =>
        place === 'gold'
          ? '1st Place (Gold Medal)'
          : place === 'silver'
            ? '2nd Place (Silver Medal)'
            : place === 'bronze'
              ? '3rd Place (Bronze Medal)'
              : '4th Place (Merit)',
    },
    {
      key: 'divisionName',
      label: 'Category / Division',
      sampleValue: () => 'Senior Male -67 kg (Kumite)',
    },
    {
      key: 'dojo',
      label: 'Dojo / Club',
      sampleValue: () => 'Dragon Shotokan Dojo',
    },
    {
      key: 'eventDate',
      label: 'Event Date',
      sampleValue: (s) => s.eventDate || '01 December 2026',
    },
    {
      key: 'tournamentTitle',
      label: 'Tournament Title',
      sampleValue: (s) => s.tournamentTitle || 'KAAI OPEN KARATE CHAMPIONSHIP',
    },
  ];
}

const WINNER_THEME_OPTIONS: Array<{
  id: CertificateTheme;
  label: string;
  swatch: string;
}> = [
  { id: 'medal-adaptive', label: 'Medal Adaptive', swatch: 'bg-amber-400' },
  { id: 'navy-gold', label: 'Royal Navy & Gold', swatch: 'bg-slate-900 border-amber-400' },
  { id: 'crimson-gold', label: 'Crimson & Gold', swatch: 'bg-red-900 border-amber-400' },
  { id: 'obsidian-gold', label: 'Obsidian & Gold', swatch: 'bg-zinc-900 border-amber-400' },
];

const STAFF_THEME_OPTIONS: Array<{
  id: CertificateTheme;
  label: string;
  swatch: string;
}> = [
  { id: 'navy-gold', label: 'Royal Navy & Gold', swatch: 'bg-slate-900 border-amber-400' },
  { id: 'crimson-gold', label: 'Crimson & Gold', swatch: 'bg-red-900 border-amber-400' },
  { id: 'obsidian-gold', label: 'Obsidian & Gold', swatch: 'bg-zinc-900 border-amber-400' },
];

export function CertificateStudioPanel({
  settings,
  onChange,
  onNotify,
  initialCategory = 'winner',
}: CertificateStudioPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasBoxRef = useRef<HTMLDivElement>(null);
  const [category, setCategory] = useState<CertificateCategory>(initialCategory);
  const [templatePreviewUrl, setTemplatePreviewUrl] = useState<string | null>(() =>
    loadCertificateTemplateImage(),
  );
  const [selectedField, setSelectedField] = useState<TemplateFieldKey | 'signatures'>(
    'athleteName',
  );
  const [draggingTarget, setDraggingTarget] = useState<
    TemplateFieldKey | 'signatures' | null
  >(null);
  const [samplePlace, setSamplePlace] = useState<MedalPlaceKey>('gold');
  const [uploadingTemplate, setUploadingTemplate] = useState(false);

  useEffect(() => {
    setCategory(initialCategory);
  }, [initialCategory]);

  const isStaffCategory = category === 'referee' || category === 'volunteer';
  const staffRole = isStaffCategory ? (category as 'referee' | 'volunteer') : null;
  const staffProfile = staffRole ? resolveStaffProfile(settings, staffRole) : null;

  const activeSignatories = staffProfile ? staffProfile.signatories : settings.signatories;
  const activeTemplateFields = staffProfile ? staffProfile.templateFields : settings.templateFields;
  const activeTheme = staffProfile ? staffProfile.theme : settings.theme;
  const activeShowDojo = staffProfile ? staffProfile.showDojoOnCert : settings.showDojoOnCert;
  const activeShowDate = staffProfile ? staffProfile.showDateOnCert : settings.showDateOnCert;
  const activeShowSeal = staffProfile ? staffProfile.showSealOnCert : settings.showSealOnCert;
  const activeSubtitle = staffProfile ? staffProfile.subtitle : settings.subtitle;
  const fieldMeta = getFieldMetaForCategory(category);

  function updateGlobalField<K extends keyof CertificateSettings>(
    key: K,
    value: CertificateSettings[K],
  ) {
    onChange({ ...settings, [key]: value });
  }

  function updateStaffProfile(patch: Partial<CertificateStaffProfile>) {
    if (!staffRole) return;
    const current = resolveStaffProfile(settings, staffRole);
    onChange({
      ...settings,
      staffProfiles: {
        referee: settings.staffProfiles?.referee ?? getDefaultStaffProfile('referee'),
        volunteer: settings.staffProfiles?.volunteer ?? getDefaultStaffProfile('volunteer'),
        [staffRole]: {
          ...current,
          ...patch,
        },
      },
    });
  }

  function updateActiveBooleanOrTheme<
    K extends 'theme' | 'showDojoOnCert' | 'showDateOnCert' | 'showSealOnCert' | 'subtitle',
  >(key: K, value: CertificateStaffProfile[K]) {
    if (staffRole) {
      updateStaffProfile({ [key]: value });
    } else {
      onChange({ ...settings, [key]: value });
    }
  }

  function updateActiveSignatories(nextSigs: CertificateSignatory[]) {
    if (staffRole) {
      updateStaffProfile({ signatories: nextSigs });
    } else {
      updateGlobalField('signatories', nextSigs);
    }
  }

  function updateActiveTemplateFields(nextFields: CertificateTemplateFields) {
    if (staffRole) {
      updateStaffProfile({ templateFields: nextFields });
    } else {
      updateGlobalField('templateFields', nextFields);
    }
  }

  function updateTemplateField(
    key: TemplateFieldKey,
    patch: Partial<CertificateTemplateFields[TemplateFieldKey]>,
  ) {
    updateActiveTemplateFields({
      ...activeTemplateFields,
      [key]: {
        ...activeTemplateFields[key],
        ...patch,
      },
    });
  }

  function handleAddSignatory(roleTitle: string) {
    if (activeSignatories.length >= 4) {
      onNotify('Maximum 4 signature blanks can fit cleanly on a certificate.', 'info');
      return;
    }
    const nextSig: CertificateSignatory = {
      id: `sig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      roleTitle,
      printedName: '',
    };
    updateActiveSignatories([...activeSignatories, nextSig]);
  }

  function handleUpdateSignatory(id: string, patch: Partial<CertificateSignatory>) {
    updateActiveSignatories(
      activeSignatories.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    );
  }

  function handleMoveSignatory(idx: number, dir: -1 | 1) {
    const target = idx + dir;
    if (target < 0 || target >= activeSignatories.length) return;
    const copy = [...activeSignatories];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    updateActiveSignatories(copy);
  }

  function handleRemoveSignatory(id: string) {
    updateActiveSignatories(activeSignatories.filter((s) => s.id !== id));
  }

  async function handleTemplateUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingTemplate(true);
    try {
      const processed = await processCertificateTemplateFile(file);
      const savedOk = saveCertificateTemplateImage(processed.dataUrl);
      if (!savedOk) {
        onNotify(
          'Template image exceeds browser storage limit. Try a smaller PNG or JPG under 2MB.',
          'error',
        );
        return;
      }
      setTemplatePreviewUrl(processed.dataUrl);
      onChange({
        ...settings,
        mode: 'template',
        templateFileName: processed.fileName,
      });
      onNotify(
        `Attached certificate template "${processed.fileName}". Drag fields to position them.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not attach template image.',
        'error',
      );
    } finally {
      setUploadingTemplate(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  function handleClearTemplate() {
    saveCertificateTemplateImage(null);
    setTemplatePreviewUrl(null);
    onChange({
      ...settings,
      mode: 'designed',
      templateFileName: null,
    });
    onNotify('Removed custom template image.', 'info');
  }

  function handleCanvasPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!draggingTarget || !canvasBoxRef.current) return;
    const rect = canvasBoxRef.current.getBoundingClientRect();
    const rawX = ((e.clientX - rect.left) / rect.width) * 100;
    const rawY = ((e.clientY - rect.top) / rect.height) * 100;
    const xPct = Math.max(4, Math.min(96, Math.round(rawX * 10) / 10));
    const yPct = Math.max(5, Math.min(95, Math.round(rawY * 10) / 10));

    if (draggingTarget === 'signatures') {
      updateActiveTemplateFields({
        ...activeTemplateFields,
        signatures: {
          ...activeTemplateFields.signatures,
          yPct,
        },
      });
    } else {
      updateTemplateField(draggingTarget, { xPct, yPct });
    }
  }

  function handleResetCategoryDefaults() {
    if (staffRole) {
      updateStaffProfile(getDefaultStaffProfile(staffRole));
      onNotify(
        `Reset ${staffRole === 'referee' ? 'Referee' : 'Volunteer'} appreciation certificate defaults.`,
        'info',
      );
      return;
    }
    const defaults = getDefaultCertificateSettings();
    onChange({
      ...defaults,
      templateFileName: settings.templateFileName,
      staffProfiles: settings.staffProfiles ?? defaults.staffProfiles,
    });
    onNotify('Reset winner certificate text & signature defaults.', 'info');
  }

  function handleDownloadSamplePdf() {
    if (staffRole && staffProfile) {
      const isRef = staffRole === 'referee';
      downloadCertificatesPdf(
        [
          {
            athleteName: isRef ? 'Sensei Rajesh Kumar' : 'Anita Verma',
            dojo: isRef
              ? 'National Karate Federation'
              : settings.organizer || 'State Organizing Committee',
            divisionName: staffProfile.serviceHighlight,
            discipline: 'kata',
            placeKey: 'gold',
            placeLabel: staffProfile.ribbonTitle,
            recipientType: staffRole,
          },
        ],
        settings,
        `sample-${staffRole}`,
      );
      onNotify(
        `Downloaded sample ${isRef ? 'Referee' : 'Volunteer'} appreciation certificate PDF.`,
        'success',
      );
      return;
    }

    const placeLabel =
      samplePlace === 'gold'
        ? '1st Place (Gold Medal)'
        : samplePlace === 'silver'
          ? '2nd Place (Silver Medal)'
          : samplePlace === 'bronze'
            ? '3rd Place (Bronze Medal)'
            : '4th Place (Merit)';
    downloadCertificatesPdf(
      [
        {
          athleteName: 'Aarav Sharma',
          dojo: 'Dragon Shotokan Dojo',
          divisionName: 'Senior Male -67 kg',
          discipline: 'kumite',
          placeKey: samplePlace,
          placeLabel,
          tatami: 'Tatami 1',
          recipientType: 'winner',
        },
      ],
      settings,
      `sample-${samplePlace}`,
    );
    onNotify('Downloaded sample A4 certificate PDF.', 'success');
  }

  const activeFieldCfg =
    selectedField !== 'signatures' ? activeTemplateFields[selectedField] : null;

  const previewColors = (() => {
    if (staffProfile) {
      if (activeTheme === 'crimson-gold') {
        return { primary: '#450A0A', accent: '#C6921C', ribbon: '#7F1D1D' };
      }
      if (activeTheme === 'obsidian-gold') {
        return { primary: '#18181B', accent: '#CA9A22', ribbon: '#27272A' };
      }
      return { primary: '#0F172A', accent: '#C9971A', ribbon: '#1E3A8A' };
    }

    const placeBorder =
      samplePlace === 'gold'
        ? '#C9971A'
        : samplePlace === 'silver'
          ? '#64748B'
          : samplePlace === 'bronze'
            ? '#B45F20'
            : '#2563EB';
    if (activeTheme === 'crimson-gold') {
      return { primary: '#450A0A', accent: '#C6921C', ribbon: placeBorder };
    }
    if (activeTheme === 'obsidian-gold') {
      return { primary: '#18181B', accent: '#CA9A22', ribbon: placeBorder };
    }
    if (activeTheme === 'navy-gold') {
      return { primary: '#0F172A', accent: '#C9971A', ribbon: placeBorder };
    }
    return { primary: '#0F172A', accent: placeBorder, ribbon: placeBorder };
  })();

  const samplePlaceTitle = staffProfile
    ? staffProfile.ribbonTitle.trim().toUpperCase() || 'CERTIFICATE OF APPRECIATION'
    : samplePlace === 'gold'
      ? 'FIRST PLACE  ·  GOLD MEDAL'
      : samplePlace === 'silver'
        ? 'SECOND PLACE  ·  SILVER MEDAL'
        : samplePlace === 'bronze'
          ? 'THIRD PLACE  ·  BRONZE MEDAL'
          : 'FOURTH PLACE  ·  MERIT';

  const previewSealCode = staffProfile
    ? (staffProfile.sealLabel.trim() || 'OFFICIAL').slice(0, 6).toUpperCase()
    : samplePlace === 'gold'
      ? '1ST'
      : samplePlace === 'silver'
        ? '2ND'
        : samplePlace === 'bronze'
          ? '3RD'
          : '4TH';

  const themeOptions = isStaffCategory ? STAFF_THEME_OPTIONS : WINNER_THEME_OPTIONS;

  return (
    <section className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 md:p-6 space-y-6 shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
      {/* TOP BAR + ACTIONS */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#EEE9E0] dark:border-[#262A33]">
        <div>
          <h2 className="text-base font-extrabold text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-2">
            <FileCheck2 className="w-5 h-5 text-[#8A692B] dark:text-[#DFBE76]" />
            Certificate Designer &amp; Custom Template Studio
          </h2>
          <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-0.5">
            Customize championship award certificates for medal winners, or recognition &amp; appreciation certificates for referees and tournament volunteers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleResetCategoryDefaults}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#F1EDE4] dark:hover:bg-[#242933] border border-[#D8D0C2] dark:border-[#262A33] text-xs font-semibold text-[#716D65] dark:text-[#E5E7EB] hover:text-[#27251F] dark:hover:text-[#F5F2EB] transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Defaults
          </button>
          <button
            type="button"
            onClick={handleDownloadSamplePdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] hover:bg-[#A7833D] dark:hover:bg-[#E0BD4D] text-white dark:text-[#0C0D10] text-xs font-bold transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Download Sample PDF
          </button>
        </div>
      </div>

      {/* RECIPIENT CATEGORY SWITCHER (WINNERS / REFEREES / VOLUNTEERS) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-2.5">
        <div className="inline-flex flex-wrap gap-1">
          {(
            [
              { id: 'winner', label: 'Winners & Medalists', icon: Award },
              { id: 'referee', label: 'Referees', icon: ShieldCheck },
              { id: 'volunteer', label: 'Volunteers', icon: Users },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[9px] text-xs font-bold transition-colors ${
                  active
                    ? 'bg-[#27251F] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] shadow-xs'
                    : 'text-[#716D65] dark:text-[#9CA3AF] hover:text-[#27251F] dark:hover:text-[#F5F2EB] hover:bg-white/70 dark:hover:bg-[#1C1F26]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        <span className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-[#FFFFFF] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] text-[#716D65] dark:text-[#D4AF37]">
          {category === 'winner'
            ? 'Podium Format · Placement & Discipline'
            : category === 'referee'
              ? 'Officiating Recognition Format · No Medal Ranks'
              : 'Volunteer Appreciation Format · No Medal Ranks'}
        </span>
      </div>

      {/* MODE CARDS */}
      <div className="grid md:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => updateGlobalField('mode', 'designed')}
          className={`text-left rounded-2xl border p-4 transition-all ${
            settings.mode === 'designed'
              ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] dark:border-[#D4AF37] shadow-[0_1px_3px_rgba(39,37,31,0.06)]'
              : 'bg-[#FFFFFF] dark:bg-[#1C1F26] border-[#E8E2D8] dark:border-[#262A33] hover:border-[#D8D0C2]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[#8A692B] dark:text-[#DFBE76] flex items-center gap-1.5">
              <Award className="w-4 h-4" />
              Built-In Pro Championship Design
            </span>
            {settings.mode === 'designed' && (
              <span className="px-2 py-0.5 rounded bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] text-[10px] font-extrabold">
                ACTIVE
              </span>
            )}
          </div>
          <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-1.5">
            Ceremonial triple borders, corner filigree, federation crest, scalloped foil seal, serif typography, and clean signature blanks.
          </p>
        </button>

        <button
          type="button"
          onClick={() => updateGlobalField('mode', 'template')}
          className={`text-left rounded-2xl border p-4 transition-all ${
            settings.mode === 'template'
              ? 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border-[#4776AD] shadow-[0_1px_3px_rgba(39,37,31,0.06)]'
              : 'bg-[#FFFFFF] dark:bg-[#1C1F26] border-[#E8E2D8] dark:border-[#262A33] hover:border-[#D8D0C2]'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-[#2861CE] dark:text-[#6CA2FF] flex items-center gap-1.5">
              <ImagePlus className="w-4 h-4" />
              Attach Your Own Template (Auto-Fill)
            </span>
            {settings.mode === 'template' && (
              <span className="px-2 py-0.5 rounded bg-[#2861CE] text-white text-[10px] font-extrabold">
                ACTIVE
              </span>
            )}
          </div>
          <p className="text-xs text-[#716D65] dark:text-[#A8A298] mt-1.5">
            Upload a Canva/Photoshop certificate background (PNG/JPG/SVG) and drag where Recipient Name, Title, Role &amp; Signatures auto-fill.
          </p>
        </button>
      </div>

      {/* MAIN STUDIO SPLIT: LEFT SETTINGS + RIGHT LIVE PREVIEW */}
      <div className="grid xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: FORM + SIGNATORIES + TEMPLATE CONTROLS */}
        <div className="xl:col-span-5 space-y-5">
          {/* TOURNAMENT & CATEGORY DETAILS */}
          <div className="rounded-2xl bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#E8E2D8] dark:border-[#262A33] p-4 space-y-3 text-xs">
            <div className="font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB]">
              {category === 'winner'
                ? 'Winner Certificate Text & Branding'
                : category === 'referee'
                  ? 'Referee Appreciation Format & Text'
                  : 'Volunteer Appreciation Format & Text'}
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[#716D65] dark:text-[#A8A298] font-semibold mb-1">
                  Tournament Title
                </label>
                <input
                  type="text"
                  value={settings.tournamentTitle}
                  onChange={(e) => updateGlobalField('tournamentTitle', e.target.value)}
                  className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block text-[#716D65] dark:text-[#A8A298] font-semibold mb-1">
                  Organizer / Federation
                </label>
                <input
                  type="text"
                  value={settings.organizer}
                  onChange={(e) => updateGlobalField('organizer', e.target.value)}
                  className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block text-[#716D65] dark:text-[#A8A298] font-semibold mb-1">
                  Event Date
                </label>
                <input
                  type="text"
                  value={settings.eventDate}
                  onChange={(e) => updateGlobalField('eventDate', e.target.value)}
                  className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              {staffProfile && (
                <>
                  <div className="sm:col-span-2">
                    <label className="block text-[#716D65] dark:text-[#A8A298] font-semibold mb-1">
                      Ceremonial Heading
                    </label>
                    <input
                      type="text"
                      value={staffProfile.headline}
                      onChange={(e) => updateStaffProfile({ headline: e.target.value })}
                      placeholder="CERTIFICATE OF APPRECIATION"
                      className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>

                  <div>
                    <label className="block text-[#716D65] dark:text-[#A8A298] font-semibold mb-1">
                      Recognition Ribbon Banner
                    </label>
                    <input
                      type="text"
                      value={staffProfile.ribbonTitle}
                      onChange={(e) => updateStaffProfile({ ribbonTitle: e.target.value })}
                      className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>

                  <div>
                    <label className="block text-[#716D65] dark:text-[#A8A298] font-semibold mb-1">
                      Foil Seal Code (Max 6 chars)
                    </label>
                    <input
                      type="text"
                      maxLength={6}
                      value={staffProfile.sealLabel}
                      onChange={(e) => updateStaffProfile({ sealLabel: e.target.value })}
                      placeholder={category === 'referee' ? 'REF' : 'VOL'}
                      className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] uppercase focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[#716D65] dark:text-[#A8A298] font-semibold mb-1">
                      Citation / Appreciation Message
                    </label>
                    <textarea
                      rows={2}
                      value={staffProfile.citationText}
                      onChange={(e) => updateStaffProfile({ citationText: e.target.value })}
                      className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[#716D65] dark:text-[#A8A298] font-semibold mb-1">
                      Service / Role Highlight Line
                    </label>
                    <input
                      type="text"
                      value={staffProfile.serviceHighlight}
                      onChange={(e) => updateStaffProfile({ serviceHighlight: e.target.value })}
                      className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                    />
                  </div>
                </>
              )}

              {settings.mode === 'designed' && (
                <div className="sm:col-span-2">
                  <label className="block text-[#716D65] dark:text-[#A8A298] font-semibold mb-1">
                    Certificate Subtitle
                  </label>
                  <input
                    type="text"
                    value={activeSubtitle}
                    onChange={(e) => updateActiveBooleanOrTheme('subtitle', e.target.value)}
                    className="w-full px-3 py-2 bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                  />
                </div>
              )}
            </div>

            {settings.mode === 'designed' && (
              <div className="pt-2 border-t border-[#EEE9E0] dark:border-[#262A33] space-y-3">
                <div className="flex items-center gap-1.5 text-[#27251F] dark:text-[#F5F2EB] font-semibold">
                  <Palette className="w-3.5 h-3.5 text-[#8A692B] dark:text-[#DFBE76]" />
                  Ceremonial Palette
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {themeOptions.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => updateActiveBooleanOrTheme('theme', t.id)}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-[10px] border text-left transition-colors ${
                        activeTheme === t.id
                          ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] dark:border-[#D4AF37] text-[#27251F] dark:text-[#F5F2EB] font-bold'
                          : 'bg-[#FFFDF9] dark:bg-[#14161B] border-[#E8E2D8] dark:border-[#262A33] text-[#716D65] dark:text-[#A8A298] hover:border-[#D8D0C2]'
                      }`}
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded-full border border-[#D8D0C2] dark:border-[#302D28] shrink-0 ${t.swatch}`}
                      />
                      <span className="truncate">{t.label}</span>
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap gap-4 pt-1">
                  <label className="inline-flex items-center gap-1.5 text-[#27251F] dark:text-[#F5F2EB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activeShowDojo}
                      onChange={(e) =>
                        updateActiveBooleanOrTheme('showDojoOnCert', e.target.checked)
                      }
                      className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#B9954D]"
                    />
                    {isStaffCategory ? 'Show Affiliation' : 'Show Dojo / Club'}
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[#27251F] dark:text-[#F5F2EB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activeShowDate}
                      onChange={(e) =>
                        updateActiveBooleanOrTheme('showDateOnCert', e.target.checked)
                      }
                      className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#B9954D]"
                    />
                    {isStaffCategory ? 'Show Date' : 'Show Date & Tatami'}
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[#27251F] dark:text-[#F5F2EB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activeShowSeal}
                      onChange={(e) =>
                        updateActiveBooleanOrTheme('showSealOnCert', e.target.checked)
                      }
                      className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#B9954D]"
                    />
                    Show Foil Seal
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-[#27251F] dark:text-[#F5F2EB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.showVerificationQr !== false}
                      onChange={(e) =>
                        updateGlobalField('showVerificationQr', e.target.checked)
                      }
                      className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#B9954D]"
                    />
                    Verification QR
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* SIGNATURE BLANKS SELECTOR */}
          <div className="rounded-2xl bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#E8E2D8] dark:border-[#262A33] p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-1.5">
                  <PenTool className="w-3.5 h-3.5 text-[#8A692B] dark:text-[#DFBE76]" />
                  Signature Blanks ({activeSignatories.length}/4)
                </div>
                <p className="text-[11px] text-[#716D65] dark:text-[#A8A298] mt-0.5">
                  Choose whose signatures appear on{' '}
                  {category === 'winner'
                    ? 'winner certificates'
                    : category === 'referee'
                      ? 'referee certificates'
                      : 'volunteer certificates'}
                  .
                </p>
              </div>
              <button
                type="button"
                disabled={activeSignatories.length >= 4}
                onClick={() => handleAddSignatory('Official Signatory')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[10px] bg-[#32835C] hover:bg-[#296D4C] disabled:opacity-40 text-white font-bold shrink-0 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Blank
              </button>
            </div>

            {/* Quick Presets */}
            <div className="flex flex-wrap gap-1.5">
              {SIGNATORY_PRESETS.map((preset) => {
                const alreadyAdded = activeSignatories.some(
                  (s) => s.roleTitle.toLowerCase() === preset.toLowerCase(),
                );
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={alreadyAdded || activeSignatories.length >= 4}
                    onClick={() => handleAddSignatory(preset)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold transition-colors ${
                      alreadyAdded
                        ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D]/60 text-[#8A692B] dark:text-[#DFBE76]'
                        : 'bg-[#FFFDF9] dark:bg-[#14161B] hover:bg-[#F1EDE4] dark:hover:bg-[#242933] border-[#D8D0C2] dark:border-[#262A33] text-[#716D65] dark:text-[#A8A298] disabled:opacity-40'
                    }`}
                  >
                    {alreadyAdded ? (
                      <Check className="w-3 h-3" />
                    ) : (
                      <Plus className="w-3 h-3" />
                    )}
                    {preset}
                  </button>
                );
              })}
            </div>

            {/* Selected Signatories List */}
            {activeSignatories.length === 0 ? (
              <div className="py-3 text-center text-[#A09A90] dark:text-[#787268] border border-dashed border-[#D8D0C2] dark:border-[#262A33] rounded-lg">
                No signature blanks selected. Click a role above or &quot;Add Blank&quot;.
              </div>
            ) : (
              <div className="space-y-2">
                {activeSignatories.map((sig, idx) => (
                  <div
                    key={sig.id}
                    className="rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-2.5 space-y-2"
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
                          className="p-1 rounded bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#E8E2D8] dark:border-[#262A33] disabled:opacity-30 text-[#716D65] dark:text-[#A8A298]"
                        >
                          <ArrowLeft className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === activeSignatories.length - 1}
                          onClick={() => handleMoveSignatory(idx, 1)}
                          title="Move Right"
                          className="p-1 rounded bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#EDE5D2] dark:hover:bg-[#2B2416] border border-[#E8E2D8] dark:border-[#262A33] disabled:opacity-30 text-[#716D65] dark:text-[#A8A298]"
                        >
                          <ArrowRight className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveSignatory(sig.id)}
                          title="Remove Signature Blank"
                          className="p-1 rounded bg-[#FFFFFF] dark:bg-[#1C1F26] hover:bg-[#FCEEEC] border border-[#E8E2D8] dark:border-[#262A33] text-[#716D65] dark:text-[#A8A298] hover:text-[#C83E35]"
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
                          placeholder="e.g. Chief Referee"
                          className="w-full px-2.5 py-1.5 bg-[#FFFFFF] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] rounded-lg text-[#27251F] dark:text-[#F5F2EB] text-xs focus:outline-none focus:border-[#D4AF37]"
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
                          className="w-full px-2.5 py-1.5 bg-[#FFFFFF] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] rounded-lg text-[#27251F] dark:text-[#F5F2EB] text-xs focus:outline-none focus:border-[#D4AF37]"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* CUSTOM TEMPLATE UPLOAD & AUTO-FILL CONTROLS */}
          {settings.mode === 'template' && (
            <div className="rounded-xl bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#2861CE]/30 p-4 space-y-4 text-xs shadow-[0_1px_2px_rgba(39,37,31,0.03)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-extrabold uppercase tracking-wider text-[#2861CE] dark:text-[#6CA2FF]">
                    Attached Certificate Template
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
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-[#2861CE] hover:bg-[#2050AE] text-white font-bold transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {templatePreviewUrl ? 'Replace File' : 'Attach Template'}
                  </button>
                  {templatePreviewUrl && (
                    <button
                      type="button"
                      onClick={handleClearTemplate}
                      className="p-1.5 rounded-lg bg-[#FFFDF9] dark:bg-[#14161B] hover:bg-[#FCEEEC] border border-[#E8E2D8] dark:border-[#262A33] text-[#716D65] dark:text-[#A8A298] hover:text-[#C83E35] transition-colors"
                      title="Remove attached template"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    className="hidden"
                    onChange={(e) => void handleTemplateUpload(e)}
                  />
                </div>
              </div>

              {/* Field toggles */}
              <div className="space-y-2 pt-2 border-t border-[#EEE9E0] dark:border-[#262A33]">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#27251F] dark:text-[#F5F2EB]">
                    Auto-Fill Fields (Click to customize, drag on preview)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      updateActiveTemplateFields(
                        staffRole
                          ? getDefaultStaffProfile(staffRole).templateFields
                          : getDefaultTemplateFields(),
                      )
                    }
                    className="text-[11px] text-[#2861CE] dark:text-[#6CA2FF] hover:text-[#2050AE] font-semibold"
                  >
                    Reset Positions
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {fieldMeta.map((fm) => {
                    const cfg = activeTemplateFields[fm.key];
                    const isSelected = selectedField === fm.key;
                    return (
                      <div
                        key={fm.key}
                        className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border-[#2861CE] text-[#27251F] dark:text-[#F5F2EB]'
                            : 'bg-[#FFFDF9] dark:bg-[#14161B] border-[#E8E2D8] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] hover:border-[#D8D0C2]'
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
                              updateTemplateField(fm.key, { enabled: e.target.checked });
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
                    className={`col-span-2 flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer transition-colors ${
                      selectedField === 'signatures'
                        ? 'bg-[#EDF3FC] dark:bg-[#0E1A2E] border-[#2861CE] text-[#27251F] dark:text-[#F5F2EB]'
                        : 'bg-[#FFFDF9] dark:bg-[#14161B] border-[#E8E2D8] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] hover:border-[#D8D0C2]'
                    }`}
                    onClick={() => setSelectedField('signatures')}
                  >
                    <label
                      className="flex items-center gap-1.5 cursor-pointer"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={activeTemplateFields.signatures.enabled}
                        onChange={(e) => {
                          updateActiveTemplateFields({
                            ...activeTemplateFields,
                            signatures: {
                              ...activeTemplateFields.signatures,
                              enabled: e.target.checked,
                            },
                          });
                          setSelectedField('signatures');
                        }}
                        className="rounded border-[#D8D0C2] dark:border-[#302D28] accent-[#2861CE]"
                      />
                      <span className="font-semibold">
                        Draw Signature Blanks Row ({activeSignatories.length} chosen)
                      </span>
                    </label>
                  </div>
                </div>

                {/* Selected field style controls */}
                {activeFieldCfg && selectedField !== 'signatures' && (
                  <div className="rounded-lg bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3 space-y-2.5">
                    <div className="text-[11px] font-bold text-[#2861CE] dark:text-[#6CA2FF]">
                      Styling: {fieldMeta.find((f) => f.key === selectedField)?.label}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] text-[#716D65] dark:text-[#A8A298] mb-0.5">
                          Font Size (pt)
                        </label>
                        <input
                          type="number"
                          min={7}
                          max={48}
                          value={activeFieldCfg.fontSize}
                          onChange={(e) =>
                            updateTemplateField(selectedField, {
                              fontSize: Math.max(7, Math.min(48, Number(e.target.value) || 12)),
                            })
                          }
                          className="w-full px-2 py-1 bg-[#FFFFFF] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] rounded-lg text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#2861CE]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#716D65] dark:text-[#A8A298] mb-0.5">
                          Color
                        </label>
                        <input
                          type="color"
                          value={activeFieldCfg.color}
                          onChange={(e) =>
                            updateTemplateField(selectedField, { color: e.target.value })
                          }
                          className="w-full h-[26px] px-0.5 bg-[#FFFFFF] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] rounded-lg cursor-pointer"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-[#716D65] dark:text-[#A8A298] mb-0.5">
                          Align
                        </label>
                        <select
                          value={activeFieldCfg.align}
                          onChange={(e) =>
                            updateTemplateField(selectedField, {
                              align: e.target.value as 'left' | 'center' | 'right',
                            })
                          }
                          className="w-full px-2 py-1 bg-[#FFFFFF] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] rounded-lg text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#2861CE]"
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
                            checked={activeFieldCfg.bold}
                            onChange={(e) =>
                              updateTemplateField(selectedField, { bold: e.target.checked })
                            }
                            className="accent-[#2861CE]"
                          />
                          Bold
                        </label>
                        <label className="inline-flex items-center gap-1 cursor-pointer text-[#27251F] dark:text-[#F5F2EB]">
                          <input
                            type="checkbox"
                            checked={activeFieldCfg.uppercase}
                            onChange={(e) =>
                              updateTemplateField(selectedField, { uppercase: e.target.checked })
                            }
                            className="accent-[#2861CE]"
                          />
                          UPPERCASE
                        </label>
                      </div>
                      <span className="font-mono-tabular text-[10px] text-[#716D65] dark:text-[#A8A298]">
                        X: {activeFieldCfg.xPct.toFixed(0)}% · Y: {activeFieldCfg.yPct.toFixed(0)}%
                      </span>
                    </div>
                  </div>
                )}

                {selectedField === 'signatures' && (
                  <div className="rounded-lg bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] text-[#27251F] dark:text-[#F5F2EB] font-semibold">
                        Line &amp; Label Color:
                      </label>
                      <input
                        type="color"
                        value={activeTemplateFields.signatures.color}
                        onChange={(e) =>
                          updateActiveTemplateFields({
                            ...activeTemplateFields,
                            signatures: {
                              ...activeTemplateFields.signatures,
                              color: e.target.value,
                            },
                          })
                        }
                        className="w-10 h-6 bg-[#FFFFFF] dark:bg-[#14161B] border border-[#D8D0C2] dark:border-[#262A33] rounded cursor-pointer"
                      />
                    </div>
                    <span className="font-mono-tabular text-[10px] text-[#716D65] dark:text-[#A8A298]">
                      Vertical Y: {activeTemplateFields.signatures.yPct.toFixed(0)}%
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: LIVE A4 LANDSCAPE CERTIFICATE PREVIEW */}
        <div className="xl:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-2">
              Live A4 Landscape Preview
              {settings.mode === 'template' && templatePreviewUrl && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#EDF3FC] dark:bg-[#0E1A2E] border border-[#2861CE]/30 text-[10px] font-bold text-[#2861CE] dark:text-[#6CA2FF]">
                  <Move className="w-3 h-3" />
                  Drag text onto your template
                </span>
              )}
            </div>

            {category === 'winner' ? (
              <div className="flex items-center gap-1">
                {(['gold', 'silver', 'bronze', 'fourth'] as MedalPlaceKey[]).map((place) => (
                  <button
                    key={place}
                    type="button"
                    onClick={() => setSamplePlace(place)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold capitalize border transition-colors ${
                      samplePlace === place
                        ? 'bg-[#B9954D] dark:bg-[#D4AF37] border-[#B9954D] dark:border-[#D4AF37] text-white dark:text-[#0C0D10]'
                        : 'bg-[#FFFFFF] dark:bg-[#1C1F26] border-[#E8E2D8] dark:border-[#262A33] text-[#716D65] dark:text-[#A8A298] hover:border-[#D8D0C2] hover:text-[#27251F] dark:hover:text-[#F5F2EB]'
                    }`}
                  >
                    {place === 'fourth' ? '4th' : place}
                  </button>
                ))}
              </div>
            ) : (
              <span className="px-2.5 py-1 rounded-lg bg-[#1C1F26] border border-[#D4AF37]/40 text-[#DFBE76] text-[11px] font-bold">
                {category === 'referee'
                  ? 'Referee Recognition Preview'
                  : 'Volunteer Appreciation Preview'}
              </span>
            )}
          </div>

          {settings.mode === 'template' ? (
            <div
              ref={canvasBoxRef}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={() => setDraggingTarget(null)}
              onPointerLeave={() => setDraggingTarget(null)}
              className="relative w-full aspect-[297/210] rounded-2xl overflow-hidden border border-[#E8E2D8] dark:border-[#262A33] bg-[#F1EDE4] dark:bg-[#0A0A0A] shadow-[0_8px_24px_rgba(39,37,31,0.08)] select-none touch-none"
            >
              {templatePreviewUrl ? (
                <>
                  <img
                    src={templatePreviewUrl}
                    alt="Attached certificate template"
                    draggable={false}
                    className="absolute inset-0 w-full h-full object-fill pointer-events-none"
                  />

                  {fieldMeta.map((fm) => {
                    const cfg = activeTemplateFields[fm.key];
                    if (!cfg.enabled) return null;
                    const raw = fm.sampleValue(settings, samplePlace, staffProfile);
                    const displayText = cfg.uppercase ? raw.toUpperCase() : raw;
                    const isSelected = selectedField === fm.key;
                    const alignTransform =
                      cfg.align === 'left'
                        ? 'translate(0%, -65%)'
                        : cfg.align === 'right'
                          ? 'translate(-100%, -65%)'
                          : 'translate(-50%, -65%)';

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
                          fontSize: `clamp(8px, ${(cfg.fontSize * 0.145).toFixed(2)}vw, ${cfg.fontSize * 1.1}px)`,
                          fontWeight: cfg.bold ? 800 : 500,
                          textAlign: cfg.align,
                        }}
                        className={`absolute cursor-move px-1.5 py-0.5 rounded whitespace-nowrap transition-shadow ${
                          isSelected
                            ? 'ring-2 ring-blue-500 bg-blue-500/10'
                            : 'hover:ring-1 hover:ring-blue-400/70'
                        }`}
                        title={`Drag to reposition ${fm.label}`}
                      >
                        {displayText}
                      </div>
                    );
                  })}

                  {activeTemplateFields.signatures.enabled && activeSignatories.length > 0 && (
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setSelectedField('signatures');
                        setDraggingTarget('signatures');
                      }}
                      style={{
                        top: `${activeTemplateFields.signatures.yPct}%`,
                        color: activeTemplateFields.signatures.color,
                      }}
                      className={`absolute left-[8%] right-[8%] -translate-y-1/2 cursor-ns-resize py-2 px-2 rounded ${
                        selectedField === 'signatures'
                          ? 'ring-2 ring-blue-500 bg-blue-500/10'
                          : 'hover:ring-1 hover:ring-blue-400/60'
                      }`}
                    >
                      <div
                        className="grid gap-6 items-end"
                        style={{
                          gridTemplateColumns: `repeat(${Math.min(4, activeSignatories.length)}, minmax(0, 1fr))`,
                        }}
                      >
                        {activeSignatories.slice(0, 4).map((sig) => (
                          <div key={sig.id} className="text-center">
                            <div className="h-5" />
                            <div
                              className="border-t pt-1 text-[10px] font-bold truncate"
                              style={{
                                borderColor: activeTemplateFields.signatures.color,
                              }}
                            >
                              {sig.printedName.trim() || sig.roleTitle}
                            </div>
                            <div className="text-[8px] opacity-75 truncate">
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
                  <ImagePlus className="w-10 h-10 text-[#2861CE] dark:text-[#6CA2FF] mb-3" />
                  <div className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB]">
                    Upload Your Certificate Template Image
                  </div>
                  <p className="text-xs text-[#716D65] dark:text-[#A8A298] max-w-sm mt-1">
                    Attach a landscape A4 PNG, JPG, WebP, or SVG certificate design. Once uploaded, you can drag every auto-filled field right onto the lines.
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#2861CE] hover:bg-[#2050AE] text-white text-xs font-extrabold transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Choose Template Image
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* LIVE PREVIEW OF BUILT-IN PRO DESIGN */
            <div
              className="relative w-full aspect-[297/210] rounded-xl overflow-hidden shadow-2xl p-[2.6%] select-none"
              style={{
                backgroundColor: '#FCFBF6',
                color: previewColors.primary,
              }}
            >
              {/* Outer Frame */}
              <div
                className="relative w-full h-full flex flex-col justify-between px-[5%] py-[3.2%]"
                style={{
                  border: `3px solid ${previewColors.primary}`,
                  boxShadow: `inset 0 0 0 4px #FCFBF6, inset 0 0 0 6px ${previewColors.accent}, inset 0 0 0 9px #FCFBF6, inset 0 0 0 10px #D6CEBC`,
                }}
              >
                {/* 4 Corner accents */}
                <span
                  className="absolute top-2.5 left-2.5 w-4 h-4 border-t-2 border-l-2"
                  style={{ borderColor: previewColors.accent }}
                />
                <span
                  className="absolute top-2.5 right-2.5 w-4 h-4 border-t-2 border-r-2"
                  style={{ borderColor: previewColors.accent }}
                />
                <span
                  className="absolute bottom-2.5 left-2.5 w-4 h-4 border-b-2 border-l-2"
                  style={{ borderColor: previewColors.accent }}
                />
                <span
                  className="absolute bottom-2.5 right-2.5 w-4 h-4 border-b-2 border-r-2"
                  style={{ borderColor: previewColors.accent }}
                />

                {/* Upper-right seal when 3-4 signatories */}
                {activeShowSeal && activeSignatories.length >= 3 && (
                  <div
                    className="absolute top-4 right-5 w-11 h-11 rounded-full flex flex-col items-center justify-center text-white font-extrabold shadow"
                    style={{
                      backgroundColor: previewColors.accent,
                      border: '2px dashed #FFFBEB',
                    }}
                  >
                    <span className="text-[10px] leading-none">{previewSealCode}</span>
                    <span className="text-[6px] tracking-wider">OFFICIAL</span>
                  </div>
                )}

                {/* Top Crest & Header */}
                <div className="text-center space-y-0.5 pt-1">
                  <div className="flex items-center justify-center gap-2">
                    <span
                      className="h-[1px] w-16"
                      style={{ backgroundColor: previewColors.accent }}
                    />
                    <span
                      className="w-5 h-5 rounded-full flex items-center justify-center text-[8px] font-bold"
                      style={{
                        backgroundColor: previewColors.primary,
                        border: `1.5px solid ${previewColors.accent}`,
                        color: previewColors.accent,
                      }}
                    >
                      ◆
                    </span>
                    <span
                      className="h-[1px] w-16"
                      style={{ backgroundColor: previewColors.accent }}
                    />
                  </div>
                  <div
                    className="text-[9px] font-bold uppercase tracking-[0.2em]"
                    style={{ color: previewColors.accent }}
                  >
                    {settings.organizer}
                  </div>
                  <div className="text-xs sm:text-sm font-extrabold uppercase tracking-wide">
                    {settings.tournamentTitle}
                  </div>
                </div>

                {/* Ceremonial Title & Ribbon */}
                <div className="text-center space-y-1">
                  <div className="font-serif text-lg sm:text-2xl font-bold tracking-wide">
                    {staffProfile
                      ? staffProfile.headline.trim().toUpperCase() || 'CERTIFICATE OF APPRECIATION'
                      : 'CERTIFICATE OF ACHIEVEMENT'}
                  </div>
                  <div className="font-serif italic text-[10px] sm:text-xs text-slate-500">
                    {activeSubtitle}
                  </div>
                  <div className="pt-0.5 flex justify-center">
                    <span
                      className="inline-block px-5 py-1 rounded text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wider text-white"
                      style={{
                        backgroundColor: previewColors.ribbon,
                        boxShadow: 'inset 0 0 0 1.5px rgba(255,251,235,0.65)',
                      }}
                    >
                      {samplePlaceTitle}
                    </span>
                  </div>
                </div>

                {/* Recipient Body */}
                <div className="text-center space-y-0.5">
                  <div className="text-[8px] font-bold uppercase tracking-[0.18em] text-slate-500">
                    This certificate is proudly presented to
                  </div>
                  <div className="font-serif text-xl sm:text-3xl font-bold">
                    {category === 'referee'
                      ? 'Sensei Rajesh Kumar'
                      : category === 'volunteer'
                        ? 'Anita Verma'
                        : 'Aarav Sharma'}
                  </div>
                  <div className="flex items-center justify-center gap-1.5">
                    <span
                      className="h-[1.5px] w-20"
                      style={{ backgroundColor: previewColors.accent }}
                    />
                    <span
                      className="text-[8px]"
                      style={{ color: previewColors.accent }}
                    >
                      ◆
                    </span>
                    <span
                      className="h-[1.5px] w-20"
                      style={{ backgroundColor: previewColors.accent }}
                    />
                  </div>
                  {activeShowDojo && (
                    <div className="font-serif italic text-[10px] sm:text-xs text-slate-600 pt-0.5">
                      {category === 'referee'
                        ? 'Affiliated with National Karate Federation'
                        : category === 'volunteer'
                          ? `Affiliated with ${settings.organizer || 'State Organizing Committee'}`
                          : 'Representing Dragon Shotokan Dojo'}
                    </div>
                  )}
                  <div className="font-serif text-[10px] sm:text-xs text-slate-600 max-w-[86%] mx-auto leading-snug">
                    {staffProfile
                      ? staffProfile.citationText
                      : 'for exemplary martial spirit, discipline, and achieving podium honors in'}
                  </div>
                  <div
                    className="text-[11px] sm:text-xs font-extrabold"
                    style={{ color: previewColors.accent }}
                  >
                    {staffProfile
                      ? staffProfile.serviceHighlight
                      : 'Senior Male -67 kg · Kumite'}
                  </div>
                  {activeShowDate && (
                    <div className="text-[8px] text-slate-500">
                      {staffProfile ? settings.eventDate : `Tatami 1 · ${settings.eventDate}`}
                    </div>
                  )}
                </div>

                {/* Bottom Signature Blanks + Foil Seal */}
                <div className="pt-2 pb-0.5 flex items-end justify-around gap-4">
                  {activeSignatories.length === 0 && activeShowSeal && (
                    <div
                      className="w-11 h-11 rounded-full flex flex-col items-center justify-center text-white font-extrabold"
                      style={{
                        backgroundColor: previewColors.accent,
                        border: '2px dashed #FFFBEB',
                      }}
                    >
                      <span className="text-[10px] leading-none">{previewSealCode}</span>
                      <span className="text-[6px]">OFFICIAL</span>
                    </div>
                  )}

                  {activeSignatories.slice(0, 4).map((sig, idx) => (
                    <div key={sig.id} className="contents">
                      {activeShowSeal && activeSignatories.length === 1 && idx === 0 && (
                        <div
                          className="w-11 h-11 rounded-full flex flex-col items-center justify-center text-white font-extrabold shrink-0"
                          style={{
                            backgroundColor: previewColors.accent,
                            border: '2px dashed #FFFBEB',
                          }}
                        >
                          <span className="text-[10px] leading-none">{previewSealCode}</span>
                          <span className="text-[6px]">OFFICIAL</span>
                        </div>
                      )}

                      {activeShowSeal && activeSignatories.length === 2 && idx === 1 && (
                        <div
                          className="w-11 h-11 rounded-full flex flex-col items-center justify-center text-white font-extrabold shrink-0"
                          style={{
                            backgroundColor: previewColors.accent,
                            border: '2px dashed #FFFBEB',
                          }}
                        >
                          <span className="text-[10px] leading-none">{previewSealCode}</span>
                          <span className="text-[6px]">OFFICIAL</span>
                        </div>
                      )}

                      <div className="flex-1 max-w-[140px] text-center">
                        <div className="h-5" />
                        <div className="border-t border-slate-500 pt-1 text-[9px] font-bold truncate">
                          {sig.printedName.trim() || sig.roleTitle || 'Signatory'}
                        </div>
                        <div className="text-[7px] text-slate-500 truncate">
                          {sig.printedName.trim() ? sig.roleTitle : 'Signature'}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {settings.showVerificationQr !== false && (
                  <div className="absolute bottom-3 right-3 flex flex-col items-center gap-0.5 bg-white/95 border border-slate-300 rounded px-1.5 py-1 shadow-xs">
                    <QrCode className="w-6 h-6 text-slate-900" />
                    <span className="text-[5px] font-extrabold tracking-wider text-slate-600">
                      SCAN TO VERIFY
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
