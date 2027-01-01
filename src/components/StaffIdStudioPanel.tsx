import { useEffect, useRef, useState } from 'react';
import {
  Download,
  Search,
  Trash2,
  Upload,
  UserCheck,
  Users,
} from 'lucide-react';
import type { StaffMember, StaffRole } from '../types';
import {
  downloadStaffIdCardsPdf,
  generateStaffQrDataUrl,
  type IdCardOrientation,
  type IdCardSettings,
} from '../utils/idCardStudio';
import { getStaffPassCode } from '../utils/staffStorage';

interface StaffIdStudioPanelProps {
  role: StaffRole;
  staffList: StaffMember[];
  settings: IdCardSettings;
  photos: Record<string, string>;
  onUpdateSettings: (next: IdCardSettings) => void;
  onUploadPhoto: (staffId: string, file: File) => Promise<void>;
  onClearPhoto: (staffId: string, staffName: string) => void;
  onOpenStaffImport?: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

export function StaffIdStudioPanel({
  role,
  staffList,
  settings,
  photos,
  onUpdateSettings,
  onUploadPhoto,
  onClearPhoto,
  onOpenStaffImport,
  onNotify,
}: StaffIdStudioPanelProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [exporting, setExporting] = useState<'single' | 'all' | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  const isReferee = role === 'referee';
  const roleLabel = isReferee ? 'Referee' : 'Volunteer';
  const rolePlural = isReferee ? 'Referees' : 'Volunteers';

  const filtered = staffList.filter((m) => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return true;
    return (
      m.name.toLowerCase().includes(q) ||
      (m.designation ?? '').toLowerCase().includes(q) ||
      (m.dojo ?? '').toLowerCase().includes(q) ||
      (m.assignedMat ?? '').toLowerCase().includes(q) ||
      getStaffPassCode(m).toLowerCase().includes(q)
    );
  });

  const safeIndex = filtered.length > 0 ? Math.min(selectedIndex, filtered.length - 1) : 0;
  const current = filtered[safeIndex] ?? null;
  const currentPhotoUrl = current ? photos[current.id] : undefined;
  const activeZones = settings.accessAreas.filter((z) => z.enabled);
  const isPortrait = settings.orientation === 'portrait';

  useEffect(() => {
    if (!current) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    void generateStaffQrDataUrl(current, settings.tournamentTitle).then((url) => {
      if (!cancelled) setQrDataUrl(url);
    });
    return () => {
      cancelled = true;
    };
  }, [current, settings.tournamentTitle]);

  async function handleExportSingle() {
    if (!current) return;
    setExporting('single');
    try {
      await downloadStaffIdCardsPdf([current], settings, photos, current.name);
      onNotify(`Downloaded ${roleLabel} ID pass for ${current.name}.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to export ID pass PDF.', 'error');
    } finally {
      setExporting(null);
    }
  }

  async function handleExportAll() {
    const list = filtered.length > 0 ? filtered : staffList;
    if (list.length === 0) return;
    setExporting('all');
    try {
      await downloadStaffIdCardsPdf(list, settings, photos, `${rolePlural.toLowerCase()}-${list.length}`);
      onNotify(`Exported ${list.length} ${roleLabel} ID card(s) PDF.`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to export staff ID PDF.', 'error');
    } finally {
      setExporting(null);
    }
  }

  const headerBg = isReferee
    ? 'bg-gradient-to-r from-[#0F172A] via-[#1E3A8A] to-[#0F172A]'
    : 'bg-gradient-to-r from-[#450A0A] via-[#991B1B] to-[#450A0A]';
  const badgeStyle = isReferee
    ? 'bg-[#D4AF37] text-[#0F172A]'
    : 'bg-amber-400 text-[#0F172A]';
  const accentText = isReferee ? 'text-[#8A692B]' : 'text-[#991B1B]';

  if (staffList.length === 0) {
    return (
      <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-10 text-center space-y-3">
        <Users className="w-9 h-9 mx-auto text-[#A09A90] dark:text-[#6B7280]" />
        <div className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB]">
          No {rolePlural} Imported Yet
        </div>
        <p className="text-xs text-[#716D65] dark:text-[#9CA3AF] max-w-md mx-auto">
          Add or import {rolePlural.toLowerCase()} via Excel/CSV under Operations → Referees &amp; Volunteers. Their names, designations, assigned mats, and ID codes appear here automatically for printing.
        </p>
        {onOpenStaffImport && (
          <button
            type="button"
            onClick={onOpenStaffImport}
            className="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] hover:bg-[#A7833D] dark:hover:bg-[#E0BD4D] text-white dark:text-[#0C0D10] text-xs font-bold transition-colors"
          >
            <UserCheck className="w-3.5 h-3.5" />
            Go to Referees &amp; Volunteers Import
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="grid xl:grid-cols-12 gap-6 items-start">
      {/* LEFT CONTROLS */}
      <div className="xl:col-span-5 space-y-4">
        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-1.5">
              <UserCheck className="w-3.5 h-3.5 text-[#8A692B] dark:text-[#D4AF37]" />
              Select {roleLabel} ({filtered.length})
            </div>
            <div className="inline-flex p-0.5 rounded-[8px] bg-[#F1EDE4] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33]">
              {(['portrait', 'landscape'] as IdCardOrientation[]).map((orient) => (
                <button
                  key={orient}
                  type="button"
                  onClick={() => onUpdateSettings({ ...settings, orientation: orient })}
                  className={`px-2 py-1 text-[10px] font-bold uppercase rounded-[6px] transition-colors ${
                    settings.orientation === orient
                      ? 'bg-[#FFFFFF] dark:bg-[#1C1F26] text-[#27251F] dark:text-[#D4AF37]'
                      : 'text-[#716D65] dark:text-[#9CA3AF]'
                  }`}
                >
                  {orient}
                </button>
              ))}
            </div>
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
              placeholder={`Search ${roleLabel.toLowerCase()} by name, mat, or ID...`}
              className="w-full pl-9 pr-3 py-2 bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] rounded-[10px] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
            />
          </div>

          <div className="max-h-56 overflow-y-auto space-y-1.5 scrollbar-thin pr-1">
            {filtered.map((member, idx) => {
              const isSelected = current?.id === member.id;
              const hasPic = Boolean(photos[member.id]);
              return (
                <button
                  key={member.id}
                  type="button"
                  onClick={() => setSelectedIndex(idx)}
                  className={`w-full text-left px-3 py-2 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                    isSelected
                      ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] dark:border-[#D4AF37] text-[#27251F] dark:text-[#F5F2EB]'
                      : 'bg-[#FFFFFF] dark:bg-[#1C1F26] border-[#E8E2D8] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] hover:border-[#D8D0C2]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-bold truncate">{member.name}</div>
                    <div className="text-[10px] text-[#716D65] dark:text-[#9CA3AF] truncate font-mono-tabular">
                      {member.designation || roleLabel}
                      {member.assignedMat ? ` · ${member.assignedMat}` : ''} · {getStaffPassCode(member)}
                    </div>
                  </div>
                  <span className="text-[10px] font-mono-tabular shrink-0 text-[#716D65] dark:text-[#9CA3AF]">
                    {hasPic ? 'Photo' : 'Blank'}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EEE9E0] dark:border-[#262A33]">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!current}
                onClick={() => photoInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] bg-[#2861CE] hover:bg-[#2050AE] disabled:opacity-40 text-white font-bold transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                {currentPhotoUrl ? 'Replace Pic' : 'Upload Photo'}
              </button>
              {currentPhotoUrl && current && (
                <button
                  type="button"
                  onClick={() => onClearPhoto(current.id, current.name)}
                  title="Remove photo"
                  className="p-1.5 rounded-lg border border-[#D8D0C2] dark:border-[#262A33] text-[#716D65] dark:text-[#9CA3AF] hover:text-[#C83E35]"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              <input
                ref={photoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file && current) {
                    void onUploadPhoto(current.id, file);
                  }
                  if (photoInputRef.current) photoInputRef.current.value = '';
                }}
              />
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!current || exporting !== null}
                onClick={() => void handleExportSingle()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-[9px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] font-bold text-[#27251F] dark:text-[#F5F2EB] disabled:opacity-40"
              >
                <Download className="w-3 h-3" />
                {exporting === 'single' ? '...' : 'Current PDF'}
              </button>
              <button
                type="button"
                disabled={staffList.length === 0 || exporting !== null}
                onClick={() => void handleExportAll()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-[9px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] font-bold disabled:opacity-40"
              >
                <Download className="w-3 h-3" />
                {exporting === 'all' ? '...' : `Export All (${filtered.length || staffList.length})`}
              </button>
            </div>
          </div>
        </div>

        <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4 space-y-2.5 text-xs">
          <div className="font-bold text-[#27251F] dark:text-[#F5F2EB]">
            Pass Header &amp; Visibility
          </div>
          <p className="text-[11px] text-[#716D65] dark:text-[#9CA3AF]">
            Uses your Tournament Title, Subtitle, Access Areas, and Signature Blanks from ID Studio settings. Weight, age, and division fields are hidden on staff passes.
          </p>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <label className="inline-flex items-center gap-1.5 text-[#27251F] dark:text-[#E5E7EB] cursor-pointer">
              <input
                type="checkbox"
                checked={settings.showQrCode}
                onChange={(e) => onUpdateSettings({ ...settings, showQrCode: e.target.checked })}
                className="accent-[#B9954D]"
              />
              Verification QR
            </label>
            <label className="inline-flex items-center gap-1.5 text-[#27251F] dark:text-[#E5E7EB] cursor-pointer">
              <input
                type="checkbox"
                checked={settings.showDojo}
                onChange={(e) => onUpdateSettings({ ...settings, showDojo: e.target.checked })}
                className="accent-[#B9954D]"
              />
              Organization / Dojo
            </label>
            <label className="inline-flex items-center gap-1.5 text-[#27251F] dark:text-[#E5E7EB] cursor-pointer">
              <input
                type="checkbox"
                checked={settings.showAccessZones}
                onChange={(e) => onUpdateSettings({ ...settings, showAccessZones: e.target.checked })}
                className="accent-[#B9954D]"
              />
              Access Zones
            </label>
            <label className="inline-flex items-center gap-1.5 text-[#27251F] dark:text-[#E5E7EB] cursor-pointer">
              <input
                type="checkbox"
                checked={settings.showSignatureBox}
                onChange={(e) => onUpdateSettings({ ...settings, showSignatureBox: e.target.checked })}
                className="accent-[#B9954D]"
              />
              Signature Blanks
            </label>
          </div>
        </div>
      </div>

      {/* RIGHT LIVE PREVIEW */}
      <div className="xl:col-span-7 flex flex-col items-center justify-center rounded-2xl bg-[#F1EDE4]/60 dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] p-6 min-h-[420px]">
        {current &&
          (isPortrait ? (
            <div className="w-full max-w-[360px] aspect-[90/128] rounded-2xl bg-white text-slate-900 shadow-2xl overflow-hidden flex flex-col justify-between border border-slate-300 select-none">
              <div className={`${headerBg} px-4 pt-2 pb-3 text-center text-white`}>
                <div className="w-12 h-2 bg-slate-200/90 rounded-full mx-auto mb-2 shadow-inner" />
                <div className="text-[11px] font-extrabold tracking-wide uppercase truncate">
                  {settings.tournamentTitle}
                </div>
                <div className="text-[9px] text-slate-300 truncate mt-0.5">
                  {settings.subtitle} · {settings.venueDates}
                </div>
                <div className="mt-2 inline-block">
                  <span className={`px-4 py-0.5 rounded font-black text-[10px] tracking-widest uppercase ${badgeStyle}`}>
                    {isReferee ? 'OFFICIAL REFEREE' : 'TOURNAMENT VOLUNTEER'}
                  </span>
                </div>
              </div>

              <div className="px-5 pt-3 grid grid-cols-2 gap-4 items-center">
                <div className="aspect-[32/38] rounded-xl border-2 border-slate-300 bg-slate-50 overflow-hidden flex flex-col items-center justify-center">
                  {currentPhotoUrl ? (
                    <img src={currentPhotoUrl} alt={current.name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="text-center p-2">
                      <div className="text-xs font-black text-slate-400">
                        {settings.photoMode === 'initials'
                          ? current.name.slice(0, 2).toUpperCase()
                          : 'AFFIX PHOTO'}
                      </div>
                      <div className="text-[9px] text-slate-400 mt-0.5">35&times;45mm</div>
                    </div>
                  )}
                </div>

                {settings.showQrCode ? (
                  <div className="rounded-xl border border-slate-200 bg-white p-1.5 flex flex-col items-center justify-center shadow-xs">
                    {qrDataUrl ? (
                      <img src={qrDataUrl} alt="Staff ID QR" className="w-full aspect-square object-contain" />
                    ) : (
                      <div className="w-full aspect-square bg-slate-100 rounded" />
                    )}
                    <div className="text-[8px] font-bold text-slate-600 font-mono-tabular mt-0.5">
                      ID · {getStaffPassCode(current)}
                    </div>
                  </div>
                ) : (
                  <div />
                )}
              </div>

              <div className="px-5 text-center space-y-1">
                <div className="text-lg font-extrabold text-slate-900 leading-tight uppercase">
                  {current.name}
                </div>
                <div className={`text-xs font-bold ${accentText}`}>
                  {current.designation || (isReferee ? 'Official Referee & Judge' : 'Event Operations Crew')}
                </div>
                {settings.showDojo && current.dojo && (
                  <div className="text-[11px] font-semibold text-slate-600">{current.dojo}</div>
                )}
                <div className="text-[10px] text-slate-500 font-mono-tabular">
                  {[
                    current.assignedMat ? `Station: ${current.assignedMat}` : null,
                    settings.showPassCode ? getStaffPassCode(current) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
                {current.phone && (
                  <div className="text-[10px] text-slate-500">{current.phone}</div>
                )}
              </div>

              <div className="px-4 pb-3 space-y-2">
                {settings.showAccessZones && activeZones.length > 0 && (
                  <div className="rounded-lg bg-slate-50 border border-slate-200 px-2.5 py-1.5">
                    <div className="text-[7px] font-bold uppercase tracking-wider text-slate-500 mb-1">
                      Authorized Access Areas
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {activeZones.slice(0, 6).map((z) => (
                        <span
                          key={z.id}
                          style={{ backgroundColor: z.color }}
                          className="px-1.5 py-0.5 rounded text-[8px] font-extrabold text-white"
                        >
                          {z.code}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {settings.showSignatureBox && settings.signatories.length > 0 && (
                  <div
                    className="grid gap-3 pt-2"
                    style={{
                      gridTemplateColumns: `repeat(${Math.min(3, settings.signatories.length)}, minmax(0, 1fr))`,
                    }}
                  >
                    {settings.signatories.slice(0, 3).map((sig) => (
                      <div key={sig.id} className="text-center">
                        <div className="border-t border-slate-900 pt-0.5 text-[7px] font-bold text-slate-900 truncate">
                          {sig.printedName.trim() || sig.roleTitle}
                        </div>
                        <div className="text-[6px] text-slate-500 truncate">
                          {sig.printedName.trim() ? sig.roleTitle : 'Signature'}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="w-full max-w-[520px] aspect-[92/62] rounded-2xl bg-white text-slate-900 shadow-2xl overflow-hidden flex flex-col justify-between border border-slate-300 select-none">
              <div className={`${headerBg} px-4 py-2 flex items-center justify-between text-white`}>
                <div className="min-w-0">
                  <div className="text-[11px] font-extrabold uppercase truncate">
                    {settings.tournamentTitle}
                  </div>
                  <div className="text-[9px] text-slate-300 truncate">{settings.subtitle}</div>
                </div>
                <span className={`px-2.5 py-0.5 rounded text-[9px] font-black uppercase shrink-0 ${badgeStyle}`}>
                  {isReferee ? 'REFEREE' : 'VOLUNTEER'}
                </span>
              </div>

              <div className="px-4 py-3 grid grid-cols-12 gap-3 items-center flex-1">
                <div className="col-span-3 aspect-[20/25] rounded-lg border border-slate-300 bg-slate-50 overflow-hidden flex items-center justify-center">
                  {currentPhotoUrl ? (
                    <img src={currentPhotoUrl} alt={current.name} className="w-full h-full object-cover" />
                  ) : (
                    <span className="text-[10px] font-black text-slate-400">
                      {settings.photoMode === 'initials' ? current.name.slice(0, 2).toUpperCase() : 'PHOTO'}
                    </span>
                  )}
                </div>

                <div className="col-span-6 space-y-1 min-w-0">
                  <div className="text-base font-extrabold text-slate-900 leading-tight truncate">
                    {current.name}
                  </div>
                  <div className={`text-xs font-bold truncate ${accentText}`}>
                    {current.designation || (isReferee ? 'Official Referee' : 'Volunteer Crew')}
                  </div>
                  {settings.showDojo && current.dojo && (
                    <div className="text-[10px] font-semibold text-slate-600 truncate">
                      {current.dojo}
                    </div>
                  )}
                  <div className="text-[10px] text-slate-500 font-mono-tabular truncate">
                    {[current.assignedMat, current.phone].filter(Boolean).join(' · ')}
                  </div>
                </div>

                <div className="col-span-3 flex flex-col items-center">
                  {settings.showQrCode && qrDataUrl && (
                    <>
                      <img src={qrDataUrl} alt="QR" className="w-20 h-20 object-contain" />
                      <div className="text-[8px] font-mono-tabular font-bold text-slate-600">
                        {getStaffPassCode(current)}
                      </div>
                    </>
                  )}
                </div>
              </div>

              <div className="px-4 pb-2.5 flex items-end justify-between gap-4 border-t border-slate-100 pt-1.5">
                <div className="flex flex-wrap gap-1">
                  {settings.showAccessZones &&
                    activeZones.slice(0, 5).map((z) => (
                      <span
                        key={z.id}
                        style={{ backgroundColor: z.color }}
                        className="px-1.5 py-0.5 rounded text-[8px] font-extrabold text-white"
                      >
                        {z.code}
                      </span>
                    ))}
                </div>
                {settings.showSignatureBox && settings.signatories.length > 0 && (
                  <div className="flex gap-4">
                    {settings.signatories.slice(0, 2).map((sig) => (
                      <div key={sig.id} className="text-center min-w-[78px]">
                        <div className="border-t border-slate-900 pt-0.5 text-[7px] font-bold text-slate-900 truncate">
                          {sig.printedName.trim() || sig.roleTitle}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ))}
      </div>
    </div>
  );
}
