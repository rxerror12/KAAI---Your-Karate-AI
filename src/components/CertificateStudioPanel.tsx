import { useRef, useState } from 'react';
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
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import type { MedalPlaceKey } from '../utils/athleteStats';
import {
  downloadCertificatesPdf,
  getDefaultCertificateSettings,
  getDefaultTemplateFields,
  loadCertificateTemplateImage,
  processCertificateTemplateFile,
  saveCertificateTemplateImage,
  SIGNATORY_PRESETS,
  type CertificateSettings,
  type CertificateSignatory,
  type CertificateTheme,
  type TemplateFieldKey,
} from '../utils/pdfPassesAndCerts';

interface CertificateStudioPanelProps {
  settings: CertificateSettings;
  onChange: (next: CertificateSettings) => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

const FIELD_META: Array<{
  key: TemplateFieldKey;
  label: string;
  sampleValue: (s: CertificateSettings, place: MedalPlaceKey) => string;
}> = [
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

const THEME_OPTIONS: Array<{
  id: CertificateTheme;
  label: string;
  swatch: string;
}> = [
  { id: 'medal-adaptive', label: 'Medal Adaptive', swatch: 'bg-amber-400' },
  { id: 'navy-gold', label: 'Royal Navy & Gold', swatch: 'bg-slate-900 border-amber-400' },
  { id: 'crimson-gold', label: 'Crimson & Gold', swatch: 'bg-red-900 border-amber-400' },
  { id: 'obsidian-gold', label: 'Obsidian & Gold', swatch: 'bg-zinc-900 border-amber-400' },
];

export function CertificateStudioPanel({
  settings,
  onChange,
  onNotify,
}: CertificateStudioPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const canvasBoxRef = useRef<HTMLDivElement>(null);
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

  function updateField<K extends keyof CertificateSettings>(
    key: K,
    value: CertificateSettings[K],
  ) {
    onChange({ ...settings, [key]: value });
  }

  function updateTemplateField(
    key: TemplateFieldKey,
    patch: Partial<CertificateSettings['templateFields'][TemplateFieldKey]>,
  ) {
    onChange({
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

  function handleAddSignatory(roleTitle: string) {
    if (settings.signatories.length >= 4) {
      onNotify('Maximum 4 signature blanks can fit cleanly on a certificate.', 'info');
      return;
    }
    const nextSig: CertificateSignatory = {
      id: `sig-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      roleTitle,
      printedName: '',
    };
    updateField('signatories', [...settings.signatories, nextSig]);
  }

  function handleUpdateSignatory(
    id: string,
    patch: Partial<CertificateSignatory>,
  ) {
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
      onNotify(`Attached certificate template "${processed.fileName}". Drag fields to position them.`, 'success');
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
      onChange({
        ...settings,
        templateFields: {
          ...settings.templateFields,
          signatures: {
            ...settings.templateFields.signatures,
            yPct,
          },
        },
      });
    } else {
      updateTemplateField(draggingTarget, { xPct, yPct });
    }
  }

  function handleDownloadSamplePdf() {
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
        },
      ],
      settings,
      `sample-${samplePlace}`,
    );
    onNotify('Downloaded sample A4 certificate PDF.', 'success');
  }

  const activeFieldCfg =
    selectedField !== 'signatures' ? settings.templateFields[selectedField] : null;

  const previewColors = (() => {
    const placeBorder =
      samplePlace === 'gold'
        ? '#C9971A'
        : samplePlace === 'silver'
          ? '#64748B'
          : samplePlace === 'bronze'
            ? '#B45F20'
            : '#2563EB';
    if (settings.theme === 'crimson-gold') {
      return { primary: '#450A0A', accent: '#C6921C', ribbon: placeBorder };
    }
    if (settings.theme === 'obsidian-gold') {
      return { primary: '#18181B', accent: '#CA9A22', ribbon: placeBorder };
    }
    if (settings.theme === 'navy-gold') {
      return { primary: '#0F172A', accent: '#C9971A', ribbon: placeBorder };
    }
    return { primary: '#0F172A', accent: placeBorder, ribbon: placeBorder };
  })();

  const samplePlaceTitle =
    samplePlace === 'gold'
      ? 'FIRST PLACE  ·  GOLD MEDAL'
      : samplePlace === 'silver'
        ? 'SECOND PLACE  ·  SILVER MEDAL'
        : samplePlace === 'bronze'
          ? 'THIRD PLACE  ·  BRONZE MEDAL'
          : 'FOURTH PLACE  ·  MERIT';

  return (
    <section className="rounded-2xl bg-[#111827] border border-amber-500/40 p-5 md:p-6 space-y-6">
      {/* TOP BAR + MODE SWITCH */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <h2 className="text-base font-extrabold text-amber-300 flex items-center gap-2">
            <FileCheck2 className="w-5 h-5" />
            Certificate Designer &amp; Custom Template Studio
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Use our ceremonial championship design or upload your own certificate image and auto-fill athlete details onto it.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              const defaults = getDefaultCertificateSettings();
              onChange({
                ...defaults,
                templateFileName: settings.templateFileName,
              });
              onNotify('Reset certificate text & signature defaults.', 'info');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold text-slate-300"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Defaults
          </button>
          <button
            type="button"
            onClick={handleDownloadSamplePdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-extrabold"
          >
            <Download className="w-3.5 h-3.5" />
            Download Sample PDF
          </button>
        </div>
      </div>

      {/* MODE CARDS */}
      <div className="grid md:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => updateField('mode', 'designed')}
          className={`text-left rounded-xl border p-4 transition-all ${
            settings.mode === 'designed'
              ? 'bg-amber-950/35 border-amber-400 shadow-lg'
              : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
              <Award className="w-4 h-4" />
              Built-In Pro Championship Design
            </span>
            {settings.mode === 'designed' && (
              <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 text-[10px] font-extrabold">
                ACTIVE
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1.5">
            Ceremonial triple borders, corner filigree, federation crest, scalloped foil seal, serif typography, and clean signature blanks.
          </p>
        </button>

        <button
          type="button"
          onClick={() => updateField('mode', 'template')}
          className={`text-left rounded-xl border p-4 transition-all ${
            settings.mode === 'template'
              ? 'bg-blue-950/35 border-blue-400 shadow-lg'
              : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold uppercase tracking-wider text-blue-300 flex items-center gap-1.5">
              <ImagePlus className="w-4 h-4" />
              Attach Your Own Template (Auto-Fill)
            </span>
            {settings.mode === 'template' && (
              <span className="px-2 py-0.5 rounded bg-blue-500 text-white text-[10px] font-extrabold">
                ACTIVE
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1.5">
            Upload a Canva/Photoshop certificate background (PNG/JPG/SVG) and drag where Athlete Name, Title, Division &amp; Signatures auto-fill.
          </p>
        </button>
      </div>

      {/* MAIN STUDIO SPLIT: LEFT SETTINGS + RIGHT LIVE PREVIEW */}
      <div className="grid xl:grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: FORM + SIGNATORIES + TEMPLATE CONTROLS */}
        <div className="xl:col-span-5 space-y-5">
          {/* TOURNAMENT DETAILS */}
          <div className="rounded-xl bg-slate-950/75 border border-slate-800 p-4 space-y-3 text-xs">
            <div className="font-extrabold uppercase tracking-wider text-slate-300">
              Certificate Text &amp; Branding
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-slate-400 font-semibold mb-1">
                  Tournament Title
                </label>
                <input
                  type="text"
                  value={settings.tournamentTitle}
                  onChange={(e) => updateField('tournamentTitle', e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block text-slate-400 font-semibold mb-1">
                  Organizer / Federation
                </label>
                <input
                  type="text"
                  value={settings.organizer}
                  onChange={(e) => updateField('organizer', e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div>
                <label className="block text-slate-400 font-semibold mb-1">Event Date</label>
                <input
                  type="text"
                  value={settings.eventDate}
                  onChange={(e) => updateField('eventDate', e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              {settings.mode === 'designed' && (
                <div className="sm:col-span-2">
                  <label className="block text-slate-400 font-semibold mb-1">
                    Certificate Subtitle
                  </label>
                  <input
                    type="text"
                    value={settings.subtitle}
                    onChange={(e) => updateField('subtitle', e.target.value)}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white focus:outline-none focus:border-amber-400"
                  />
                </div>
              )}
            </div>

            {settings.mode === 'designed' && (
              <div className="pt-2 border-t border-slate-800/80 space-y-3">
                <div className="flex items-center gap-1.5 text-slate-300 font-semibold">
                  <Palette className="w-3.5 h-3.5 text-amber-400" />
                  Ceremonial Palette
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {THEME_OPTIONS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => updateField('theme', t.id)}
                      className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-left transition-colors ${
                        settings.theme === t.id
                          ? 'bg-slate-900 border-amber-400 text-white font-bold'
                          : 'bg-slate-900/50 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <span className={`w-3.5 h-3.5 rounded-full border shrink-0 ${t.swatch}`} />
                      <span className="truncate">{t.label}</span>
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap gap-4 pt-1">
                  <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.showDojoOnCert}
                      onChange={(e) => updateField('showDojoOnCert', e.target.checked)}
                      className="rounded border-slate-700 bg-slate-900 text-amber-400"
                    />
                    Show Dojo / Club
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.showDateOnCert}
                      onChange={(e) => updateField('showDateOnCert', e.target.checked)}
                      className="rounded border-slate-700 bg-slate-900 text-amber-400"
                    />
                    Show Date &amp; Tatami
                  </label>
                  <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.showSealOnCert}
                      onChange={(e) => updateField('showSealOnCert', e.target.checked)}
                      className="rounded border-slate-700 bg-slate-900 text-amber-400"
                    />
                    Show Foil Seal
                  </label>
                </div>
              </div>
            )}
          </div>

          {/* SIGNATURE BLANKS SELECTOR */}
          <div className="rounded-xl bg-slate-950/75 border border-slate-800 p-4 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-extrabold uppercase tracking-wider text-slate-200 flex items-center gap-1.5">
                  <PenTool className="w-3.5 h-3.5 text-amber-400" />
                  Signature Blanks ({settings.signatories.length}/4)
                </div>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Choose whose signatures appear. Clean blanks are left above each line for real signatures.
                </p>
              </div>
              <button
                type="button"
                disabled={settings.signatories.length >= 4}
                onClick={() => handleAddSignatory('Official Signatory')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Blank
              </button>
            </div>

            {/* Quick Presets */}
            <div className="flex flex-wrap gap-1.5">
              {SIGNATORY_PRESETS.map((preset) => {
                const alreadyAdded = settings.signatories.some(
                  (s) => s.roleTitle.toLowerCase() === preset.toLowerCase(),
                );
                return (
                  <button
                    key={preset}
                    type="button"
                    disabled={alreadyAdded || settings.signatories.length >= 4}
                    onClick={() => handleAddSignatory(preset)}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold transition-colors ${
                      alreadyAdded
                        ? 'bg-amber-950/50 border-amber-600/60 text-amber-300'
                        : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-300 disabled:opacity-40'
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
            {settings.signatories.length === 0 ? (
              <div className="py-3 text-center text-slate-500 border border-dashed border-slate-800 rounded-lg">
                No signature blanks selected. Click a role above or &quot;Add Blank&quot;.
              </div>
            ) : (
              <div className="space-y-2">
                {settings.signatories.map((sig, idx) => (
                  <div
                    key={sig.id}
                    className="rounded-lg bg-slate-900 border border-slate-800 p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-extrabold uppercase text-amber-300">
                        Signature Blank #{idx + 1}
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveSignatory(idx, -1)}
                          title="Move Left"
                          className="p-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-300"
                        >
                          <ArrowLeft className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === settings.signatories.length - 1}
                          onClick={() => handleMoveSignatory(idx, 1)}
                          title="Move Right"
                          className="p-1 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-300"
                        >
                          <ArrowRight className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRemoveSignatory(sig.id)}
                          title="Remove Signature Blank"
                          className="p-1 rounded bg-slate-800 hover:bg-rose-900 text-slate-400 hover:text-rose-300"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">
                          Role / Title (Required)
                        </label>
                        <input
                          type="text"
                          value={sig.roleTitle}
                          onChange={(e) =>
                            handleUpdateSignatory(sig.id, { roleTitle: e.target.value })
                          }
                          placeholder="e.g. Chief Referee"
                          className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-white text-xs focus:outline-none focus:border-amber-400"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">
                          Printed Name (Optional)
                        </label>
                        <input
                          type="text"
                          value={sig.printedName}
                          onChange={(e) =>
                            handleUpdateSignatory(sig.id, { printedName: e.target.value })
                          }
                          placeholder="Blank for hand signature"
                          className="w-full px-2.5 py-1.5 bg-slate-950 border border-slate-700 rounded text-white text-xs focus:outline-none focus:border-amber-400"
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
            <div className="rounded-xl bg-slate-950/75 border border-blue-700/50 p-4 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-extrabold uppercase tracking-wider text-blue-300">
                    Attached Certificate Template
                  </div>
                  <div className="text-[11px] text-slate-400 truncate max-w-[230px]">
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
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-bold"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {templatePreviewUrl ? 'Replace File' : 'Attach Template'}
                  </button>
                  {templatePreviewUrl && (
                    <button
                      type="button"
                      onClick={handleClearTemplate}
                      className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950 border border-slate-700 text-slate-300 hover:text-rose-300"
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
              <div className="space-y-2 pt-2 border-t border-slate-800">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-300">
                    Auto-Fill Fields (Click to customize, drag on preview)
                  </span>
                  <button
                    type="button"
                    onClick={() => updateField('templateFields', getDefaultTemplateFields())}
                    className="text-[11px] text-blue-400 hover:text-blue-300 font-semibold"
                  >
                    Reset Positions
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {FIELD_META.map((fm) => {
                    const cfg = settings.templateFields[fm.key];
                    const isSelected = selectedField === fm.key;
                    return (
                      <div
                        key={fm.key}
                        className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                          isSelected
                            ? 'bg-blue-950/60 border-blue-500 text-white'
                            : 'bg-slate-900 border-slate-800 text-slate-300'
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
                            className="rounded border-slate-700 bg-slate-950 text-blue-500"
                          />
                          <span className="truncate font-semibold">{fm.label}</span>
                        </label>
                      </div>
                    );
                  })}

                  <div
                    className={`col-span-2 flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg border cursor-pointer ${
                      selectedField === 'signatures'
                        ? 'bg-blue-950/60 border-blue-500 text-white'
                        : 'bg-slate-900 border-slate-800 text-slate-300'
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
                          onChange({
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
                        className="rounded border-slate-700 bg-slate-950 text-blue-500"
                      />
                      <span className="font-semibold">
                        Draw Signature Blanks Row ({settings.signatories.length} chosen)
                      </span>
                    </label>
                  </div>
                </div>

                {/* Selected field style controls */}
                {activeFieldCfg && selectedField !== 'signatures' && (
                  <div className="rounded-lg bg-slate-900 border border-slate-800 p-3 space-y-2.5">
                    <div className="text-[11px] font-bold text-blue-300">
                      Styling: {FIELD_META.find((f) => f.key === selectedField)?.label}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">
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
                          className="w-full px-2 py-1 bg-slate-950 border border-slate-700 rounded text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">Color</label>
                        <input
                          type="color"
                          value={activeFieldCfg.color}
                          onChange={(e) =>
                            updateTemplateField(selectedField, { color: e.target.value })
                          }
                          className="w-full h-[26px] px-0.5 bg-slate-950 border border-slate-700 rounded cursor-pointer"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-400 mb-0.5">Align</label>
                        <select
                          value={activeFieldCfg.align}
                          onChange={(e) =>
                            updateTemplateField(selectedField, {
                              align: e.target.value as 'left' | 'center' | 'right',
                            })
                          }
                          className="w-full px-2 py-1 bg-slate-950 border border-slate-700 rounded text-white"
                        >
                          <option value="left">Left</option>
                          <option value="center">Center</option>
                          <option value="right">Right</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-1">
                      <div className="flex items-center gap-3">
                        <label className="inline-flex items-center gap-1 cursor-pointer text-slate-300">
                          <input
                            type="checkbox"
                            checked={activeFieldCfg.bold}
                            onChange={(e) =>
                              updateTemplateField(selectedField, { bold: e.target.checked })
                            }
                          />
                          Bold
                        </label>
                        <label className="inline-flex items-center gap-1 cursor-pointer text-slate-300">
                          <input
                            type="checkbox"
                            checked={activeFieldCfg.uppercase}
                            onChange={(e) =>
                              updateTemplateField(selectedField, { uppercase: e.target.checked })
                            }
                          />
                          UPPERCASE
                        </label>
                      </div>
                      <span className="font-mono-tabular text-[10px] text-slate-400">
                        X: {activeFieldCfg.xPct.toFixed(0)}% · Y: {activeFieldCfg.yPct.toFixed(0)}%
                      </span>
                    </div>
                  </div>
                )}

                {selectedField === 'signatures' && (
                  <div className="rounded-lg bg-slate-900 border border-slate-800 p-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <label className="text-[11px] text-slate-300 font-semibold">
                        Line &amp; Label Color:
                      </label>
                      <input
                        type="color"
                        value={settings.templateFields.signatures.color}
                        onChange={(e) =>
                          onChange({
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
                        className="w-10 h-6 bg-slate-950 border border-slate-700 rounded cursor-pointer"
                      />
                    </div>
                    <span className="font-mono-tabular text-[10px] text-slate-400">
                      Vertical Y: {settings.templateFields.signatures.yPct.toFixed(0)}%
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
            <div className="font-extrabold uppercase tracking-wider text-slate-300 flex items-center gap-2">
              Live A4 Landscape Preview
              {settings.mode === 'template' && templatePreviewUrl && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-950/70 border border-blue-700/60 text-[10px] font-bold text-blue-300">
                  <Move className="w-3 h-3" />
                  Drag text onto your template
                </span>
              )}
            </div>

            <div className="flex items-center gap-1">
              {(['gold', 'silver', 'bronze', 'fourth'] as MedalPlaceKey[]).map((place) => (
                <button
                  key={place}
                  type="button"
                  onClick={() => setSamplePlace(place)}
                  className={`px-2 py-1 rounded text-[11px] font-bold capitalize border transition-colors ${
                    samplePlace === place
                      ? 'bg-amber-400 border-amber-400 text-slate-950'
                      : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                  }`}
                >
                  {place === 'fourth' ? '4th' : place}
                </button>
              ))}
            </div>
          </div>

          {settings.mode === 'template' ? (
            <div
              ref={canvasBoxRef}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={() => setDraggingTarget(null)}
              onPointerLeave={() => setDraggingTarget(null)}
              className="relative w-full aspect-[297/210] rounded-xl overflow-hidden border border-slate-700 bg-slate-950 shadow-2xl select-none touch-none"
            >
              {templatePreviewUrl ? (
                <>
                  <img
                    src={templatePreviewUrl}
                    alt="Attached certificate template"
                    draggable={false}
                    className="absolute inset-0 w-full h-full object-fill pointer-events-none"
                  />

                  {FIELD_META.map((fm) => {
                    const cfg = settings.templateFields[fm.key];
                    if (!cfg.enabled) return null;
                    const raw = fm.sampleValue(settings, samplePlace);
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

                  {settings.templateFields.signatures.enabled &&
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
                        className={`absolute left-[8%] right-[8%] -translate-y-1/2 cursor-ns-resize py-2 px-2 rounded ${
                          selectedField === 'signatures'
                            ? 'ring-2 ring-blue-500 bg-blue-500/10'
                            : 'hover:ring-1 hover:ring-blue-400/60'
                        }`}
                      >
                        <div
                          className="grid gap-6 items-end"
                          style={{
                            gridTemplateColumns: `repeat(${Math.min(4, settings.signatories.length)}, minmax(0, 1fr))`,
                          }}
                        >
                          {settings.signatories.slice(0, 4).map((sig) => (
                            <div key={sig.id} className="text-center">
                              <div className="h-5" />
                              <div
                                className="border-t pt-1 text-[10px] font-bold truncate"
                                style={{
                                  borderColor: settings.templateFields.signatures.color,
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
                  <ImagePlus className="w-10 h-10 text-blue-400 mb-3" />
                  <div className="text-sm font-bold text-white">
                    Upload Your Certificate Template Image
                  </div>
                  <p className="text-xs text-slate-400 max-w-sm mt-1">
                    Attach a landscape A4 PNG, JPG, WebP, or SVG certificate design. Once uploaded, you can drag every auto-filled field right onto the lines.
                  </p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-extrabold"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Choose Template Image
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* LIVE PREVIEW OF BUILT-IN PRO CHAMPIONSHIP DESIGN */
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
                {settings.showSealOnCert && settings.signatories.length >= 3 && (
                  <div
                    className="absolute top-4 right-5 w-11 h-11 rounded-full flex flex-col items-center justify-center text-white font-extrabold shadow"
                    style={{
                      backgroundColor: previewColors.accent,
                      border: '2px dashed #FFFBEB',
                    }}
                  >
                    <span className="text-[10px] leading-none">
                      {samplePlace === 'gold'
                        ? '1ST'
                        : samplePlace === 'silver'
                          ? '2ND'
                          : samplePlace === 'bronze'
                            ? '3RD'
                            : '4TH'}
                    </span>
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
                    CERTIFICATE OF ACHIEVEMENT
                  </div>
                  <div className="font-serif italic text-[10px] sm:text-xs text-slate-500">
                    {settings.subtitle}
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
                    Aarav Sharma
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
                  {settings.showDojoOnCert && (
                    <div className="font-serif italic text-[10px] sm:text-xs text-slate-600 pt-0.5">
                      Representing Dragon Shotokan Dojo
                    </div>
                  )}
                  <div className="font-serif text-[10px] sm:text-xs text-slate-600">
                    for exemplary martial spirit, discipline, and achieving podium honors in
                  </div>
                  <div
                    className="text-[11px] sm:text-xs font-extrabold"
                    style={{ color: previewColors.accent }}
                  >
                    Senior Male -67 kg · Kumite
                  </div>
                  {settings.showDateOnCert && (
                    <div className="text-[8px] text-slate-500">
                      Tatami 1 · {settings.eventDate}
                    </div>
                  )}
                </div>

                {/* Bottom Signature Blanks + Foil Seal */}
                <div className="pt-2 pb-0.5 flex items-end justify-around gap-4">
                  {settings.signatories.length === 0 && settings.showSealOnCert && (
                    <div
                      className="w-11 h-11 rounded-full flex flex-col items-center justify-center text-white font-extrabold"
                      style={{
                        backgroundColor: previewColors.accent,
                        border: '2px dashed #FFFBEB',
                      }}
                    >
                      <span className="text-[10px] leading-none">1ST</span>
                      <span className="text-[6px]">OFFICIAL</span>
                    </div>
                  )}

                  {settings.signatories.slice(0, 4).map((sig, idx) => (
                    <div key={sig.id} className="contents">
                      {settings.showSealOnCert &&
                        settings.signatories.length === 1 &&
                        idx === 0 && (
                          <div
                            className="w-11 h-11 rounded-full flex flex-col items-center justify-center text-white font-extrabold shrink-0"
                            style={{
                              backgroundColor: previewColors.accent,
                              border: '2px dashed #FFFBEB',
                            }}
                          >
                            <span className="text-[10px] leading-none">1ST</span>
                            <span className="text-[6px]">OFFICIAL</span>
                          </div>
                        )}

                      {settings.showSealOnCert &&
                        settings.signatories.length === 2 &&
                        idx === 1 && (
                          <div
                            className="w-11 h-11 rounded-full flex flex-col items-center justify-center text-white font-extrabold shrink-0"
                            style={{
                              backgroundColor: previewColors.accent,
                              border: '2px dashed #FFFBEB',
                            }}
                          >
                            <span className="text-[10px] leading-none">1ST</span>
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
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
