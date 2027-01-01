import { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  Award,
  Check,
  CreditCard,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import type { BulkStaffInput, StaffMember, StaffRole } from '../types';
import {
  STAFF_IMPORT_FIELDS,
  parseStaffRoleFlexible,
  smartMapStaffColumns,
  type ColumnMappingSource,
  type StaffImportField,
} from '../utils/excelImportMapper';
import { getStaffPassCode } from '../utils/staffStorage';
import { getActiveMatNames } from '../utils/tatamiConfig';

interface StaffViewProps {
  staff: StaffMember[];
  onAddStaff: (input: BulkStaffInput) => void;
  onUpdateStaff: (id: string, patch: Partial<BulkStaffInput>) => void;
  onBulkAddStaff: (inputs: BulkStaffInput[]) => number;
  onDeleteStaff: (id: string) => void;
  onClearAllStaff: () => void;
  onOpenIdStudio: () => void;
  onOpenCertificateStudio: () => void;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

interface PendingStaffImport {
  fileName: string;
  headers: string[];
  rows: Array<Record<string, unknown>>;
  mapping: Record<StaffImportField, string | null>;
  sources: Partial<Record<StaffImportField, ColumnMappingSource>>;
}

const DESIGNATION_SUGGESTIONS: Record<StaffRole, string[]> = {
  referee: ['Chief Referee', 'Corner Judge', 'Tatami Referee', 'Kansa / Arbitrator', 'Kata Judge'],
  volunteer: ['Scorekeeper', 'Timekeeper', 'Check-In Desk', 'Runner / Marshall', 'Medical Crew', 'Media Support'],
};

export function StaffView({
  staff,
  onAddStaff,
  onUpdateStaff,
  onBulkAddStaff,
  onDeleteStaff,
  onClearAllStaff,
  onOpenIdStudio,
  onOpenCertificateStudio,
  onNotify,
}: StaffViewProps) {
  const matOptions = useMemo(() => getActiveMatNames(), []);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Manual entry form
  const [name, setName] = useState('');
  const [role, setRole] = useState<StaffRole>('referee');
  const [designation, setDesignation] = useState('');
  const [dojo, setDojo] = useState('');
  const [assignedMat, setAssignedMat] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [licenseId, setLicenseId] = useState('');

  // Roster filter/search
  const [roleFilter, setRoleFilter] = useState<'all' | StaffRole>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // Smart import state
  const [isDragging, setIsDragging] = useState(false);
  const [defaultImportRole, setDefaultImportRole] = useState<StaffRole>('referee');
  const [pendingImport, setPendingImport] = useState<PendingStaffImport | null>(null);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [lastMappedNotes, setLastMappedNotes] = useState<string[]>([]);

  // Edit modal
  const [editing, setEditing] = useState<StaffMember | null>(null);
  const [editForm, setEditForm] = useState<BulkStaffInput>({
    name: '',
    role: 'referee',
    designation: '',
    dojo: '',
    assignedMat: '',
    phone: '',
    email: '',
    licenseId: '',
  });

  // Clear all inline confirm
  const [confirmClear, setConfirmClear] = useState(false);

  const refereeCount = staff.filter((s) => s.role === 'referee').length;
  const volunteerCount = staff.filter((s) => s.role === 'volunteer').length;
  const assignedMatCount = new Set(staff.map((s) => s.assignedMat).filter(Boolean)).size;

  const filteredStaff = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return staff.filter((s) => {
      if (roleFilter !== 'all' && s.role !== roleFilter) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.role.toLowerCase().includes(q) ||
        (s.designation ?? '').toLowerCase().includes(q) ||
        (s.dojo ?? '').toLowerCase().includes(q) ||
        (s.assignedMat ?? '').toLowerCase().includes(q) ||
        (s.phone ?? '').toLowerCase().includes(q) ||
        (s.email ?? '').toLowerCase().includes(q) ||
        getStaffPassCode(s).toLowerCase().includes(q)
      );
    });
  }, [staff, roleFilter, searchTerm]);

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      onNotify('Please enter a name.', 'error');
      return;
    }
    onAddStaff({
      name: name.trim(),
      role,
      designation: designation.trim() || undefined,
      dojo: dojo.trim() || undefined,
      assignedMat: assignedMat.trim() || undefined,
      phone: phone.trim() || undefined,
      email: email.trim() || undefined,
      licenseId: licenseId.trim() || undefined,
    });
    onNotify(
      `Added ${name.trim()} as ${role === 'referee' ? 'Referee' : 'Volunteer'}.`,
      'success',
    );
    setName('');
    setDesignation('');
    setDojo('');
    setAssignedMat('');
    setPhone('');
    setEmail('');
    setLicenseId('');
  }

  function runMappedImport(
    rows: Array<Record<string, unknown>>,
    mapping: Record<StaffImportField, string | null>,
    sources: Partial<Record<StaffImportField, ColumnMappingSource>>,
  ) {
    const validRows: BulkStaffInput[] = [];
    const errors: string[] = [];

    rows.forEach((row, idx) => {
      const rowName = mapping.name ? String(row[mapping.name] ?? '').trim() : '';
      if (!rowName) {
        errors.push(`Row ${idx + 2}: Missing name.`);
        return;
      }

      const rawRole = mapping.role ? row[mapping.role] : '';
      const rawDesignation = mapping.designation ? String(row[mapping.designation] ?? '').trim() : '';
      const parsedRole =
        parseStaffRoleFlexible(rawRole) ??
        parseStaffRoleFlexible(rawDesignation) ??
        defaultImportRole;

      const rowDojo = mapping.dojo ? String(row[mapping.dojo] ?? '').trim() : '';
      const rowMat = mapping.assignedMat ? String(row[mapping.assignedMat] ?? '').trim() : '';
      const rowPhone = mapping.phone ? String(row[mapping.phone] ?? '').trim() : '';
      const rowEmail = mapping.email ? String(row[mapping.email] ?? '').trim() : '';
      const rowLicense = mapping.licenseId ? String(row[mapping.licenseId] ?? '').trim() : '';

      validRows.push({
        name: rowName,
        role: parsedRole,
        designation: rawDesignation || undefined,
        dojo: rowDojo || undefined,
        assignedMat: rowMat || undefined,
        phone: rowPhone || undefined,
        email: rowEmail || undefined,
        licenseId: rowLicense || undefined,
      });
    });

    const notes: string[] = [];
    for (const f of STAFF_IMPORT_FIELDS) {
      const col = mapping[f.key];
      const src = sources[f.key];
      if (col && src && src !== 'exact') {
        notes.push(`${col} → ${f.label} (${src === 'manual' ? 'Manual' : 'Smart'})`);
      }
    }

    setLastMappedNotes(notes);
    setImportErrors(errors);
    setPendingImport(null);

    if (validRows.length > 0) {
      const addedCount = onBulkAddStaff(validRows);
      const refCount = validRows.filter((r) => r.role === 'referee').length;
      const volCount = validRows.filter((r) => r.role === 'volunteer').length;
      const suffix = notes.length > 0 ? ` · Smart-mapped ${notes.length} column(s)` : '';
      onNotify(
        `Imported ${addedCount} (${refCount} Referees, ${volCount} Volunteers)${
          errors.length > 0 ? `, ${errors.length} skipped` : ''
        }${suffix}.`,
        errors.length > 0 ? 'info' : 'success',
      );
    } else if (errors.length > 0) {
      onNotify(`No valid rows imported (${errors.length} row error(s)).`, 'error');
    } else {
      onNotify('No referee or volunteer rows found in spreadsheet.', 'info');
    }
  }

  function processSpreadsheetFile(file: File) {
    setImportErrors([]);
    setLastMappedNotes([]);
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const buffer = ev.target?.result;
        if (!(buffer instanceof ArrayBuffer)) return;
        const data = new Uint8Array(buffer);
        const workbook = XLSX.read(data, { type: 'array', cellDates: true });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

        if (rows.length === 0) {
          onNotify('No rows found in spreadsheet.', 'info');
          return;
        }

        const headerSet = new Set<string>();
        for (const r of rows.slice(0, 10)) {
          for (const k of Object.keys(r)) {
            if (k && !k.startsWith('__EMPTY')) headerSet.add(k);
          }
        }
        const headers = Array.from(headerSet);

        const smart = smartMapStaffColumns(headers, rows);
        const needsConfirmation =
          !smart.mapping.name ||
          !smart.mapping.role ||
          STAFF_IMPORT_FIELDS.some((f) => smart.sources[f.key] === 'smart');

        if (needsConfirmation) {
          setPendingImport({
            fileName: file.name,
            headers,
            rows,
            mapping: smart.mapping,
            sources: smart.sources,
          });
          onNotify(
            'Review the smart-matched columns below, then click Confirm Import.',
            'info',
          );
          return;
        }

        runMappedImport(rows, smart.mapping, smart.sources);
      } catch (err) {
        console.error(err);
        onNotify('Could not parse file. Use a valid .xlsx, .xls, or .csv spreadsheet.', 'error');
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function downloadSampleCsv() {
    const csv =
      'Name,Role,Designation,Dojo / Organization,Assigned Mat,Phone,Email,License ID\n' +
      'Sensei Rajesh Kumar,Referee,Chief Referee,National Karate Federation,Tatami 1,+91 98765 43210,rajesh@example.com,WKF-REF-101\n' +
      'Meera Nair,Referee,Corner Judge,Shotokan Academy,Tatami 2,+91 98111 22334,meera@example.com,IND-JDG-204\n' +
      'Anita Verma,Volunteer,Scorekeeper,State Organizing Committee,Tatami 1,+91 99000 11223,anita@example.com,VOL-009\n' +
      'Arjun Rao,Volunteer,Check-In Desk,Youth Sports Trust,Main Lobby,+91 97444 55667,arjun@example.com,VOL-014\n';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'referee_volunteer_template.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  function openEdit(member: StaffMember) {
    setEditing(member);
    setEditForm({
      name: member.name,
      role: member.role,
      designation: member.designation ?? '',
      dojo: member.dojo ?? '',
      assignedMat: member.assignedMat ?? '',
      phone: member.phone ?? '',
      email: member.email ?? '',
      licenseId: member.licenseId ?? '',
    });
  }

  function handleSaveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing || !editForm.name.trim()) return;
    onUpdateStaff(editing.id, {
      ...editForm,
      name: editForm.name.trim(),
    });
    onNotify(`Updated ${editForm.name.trim()}.`, 'success');
    setEditing(null);
  }

  return (
    <div className="space-y-6">
      {/* HEADER */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight text-[#27251F] dark:text-[#F5F2EB] font-display flex items-center gap-2.5">
            <UserCheck className="w-7 h-7 text-[#8A692B] dark:text-[#D4AF37]" />
            Referees &amp; Volunteers
          </h1>
          <p className="text-sm text-[#716D65] dark:text-[#A8A298] mt-1">
            Import or register referees and volunteers with smart Excel matching. Synced directly to ID Studio and Certificate Studio.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenIdStudio}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#242933] transition-colors whitespace-nowrap"
          >
            <CreditCard className="w-3.5 h-3.5 text-[#8A692B] dark:text-[#D4AF37]" />
            Open ID Studio
          </button>
          <button
            type="button"
            onClick={onOpenCertificateStudio}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] hover:bg-[#A7833D] dark:hover:bg-[#E0BD4D] text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <Award className="w-3.5 h-3.5" />
            Open Certificate Studio
          </button>
        </div>
      </div>

      {/* KPI STRIP */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {[
          { label: 'Total Staff', value: staff.length, sub: 'Synced to Studios' },
          { label: 'Referees', value: refereeCount, sub: 'Officials & Judges' },
          { label: 'Volunteers', value: volunteerCount, sub: 'Ops & Support Crew' },
          { label: 'Mats Covered', value: assignedMatCount, sub: 'Unique assignments' },
        ].map((stat) => (
          <div
            key={stat.label}
            className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4"
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#716D65] dark:text-[#9CA3AF]">
              {stat.label}
            </div>
            <div className="text-2xl font-extrabold font-mono-tabular text-[#27251F] dark:text-[#F5F2EB] mt-1">
              {stat.value}
            </div>
            <div className="text-[11px] text-[#8A8377] dark:text-[#787268] mt-0.5">{stat.sub}</div>
          </div>
        ))}
      </div>

      {/* ADD + SMART IMPORT */}
      <div className="grid xl:grid-cols-12 gap-5 items-start">
        {/* MANUAL ENTRY */}
        <form
          onSubmit={handleManualSubmit}
          className="xl:col-span-5 rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-2">
              <Plus className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37]" />
              Add Referee / Volunteer
            </h2>
            <div className="inline-flex p-0.5 rounded-[9px] bg-[#F1EDE4] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33]">
              {(['referee', 'volunteer'] as StaffRole[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setRole(r)}
                  className={`px-2.5 py-1 text-[11px] font-bold rounded-[7px] transition-colors ${
                    role === r
                      ? 'bg-[#FFFFFF] dark:bg-[#1C1F26] text-[#27251F] dark:text-[#D4AF37]'
                      : 'text-[#716D65] dark:text-[#9CA3AF]'
                  }`}
                >
                  {r === 'referee' ? 'Referee' : 'Volunteer'}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="sm:col-span-2">
              <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                Full Name *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={role === 'referee' ? 'Sensei Rajesh Kumar' : 'Anita Verma'}
                className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div>
              <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                Designation
              </label>
              <input
                type="text"
                list={`staff-desig-${role}`}
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                placeholder={role === 'referee' ? 'Chief Referee' : 'Scorekeeper'}
                className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
              />
              <datalist id={`staff-desig-${role}`}>
                {DESIGNATION_SUGGESTIONS[role].map((d) => (
                  <option key={d} value={d} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                Assigned Mat
              </label>
              <select
                value={assignedMat}
                onChange={(e) => setAssignedMat(e.target.value)}
                className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
              >
                <option value="">Unassigned</option>
                {matOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
                <option value="Main Lobby">Main Lobby / Check-In</option>
                <option value="Medical Bay">Medical Bay</option>
                <option value="All Mats">All Mats</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                Dojo / Association / Committee
              </label>
              <input
                type="text"
                value={dojo}
                onChange={(e) => setDojo(e.target.value)}
                placeholder={role === 'referee' ? 'National Karate Federation' : 'State Organizing Committee'}
                className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div>
              <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                Phone
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div>
              <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                License / ID Code
              </label>
              <input
                type="text"
                value={licenseId}
                onChange={(e) => setLicenseId(e.target.value)}
                placeholder="Auto-generated if blank"
                className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="official@organization.org"
                className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] hover:bg-[#A7833D] dark:hover:bg-[#E0BD4D] text-white dark:text-[#0C0D10] text-xs font-bold transition-colors"
          >
            <Plus className="w-4 h-4" />
            Add {role === 'referee' ? 'Referee' : 'Volunteer'}
          </button>
        </form>

        {/* SMART EXCEL / CSV IMPORT */}
        <section className="xl:col-span-7 rounded-[16px] bg-[#FFFDF9] dark:bg-[#111111] border border-[#E8E2D8] dark:border-[#22201D] p-6 flex flex-col shadow-[0_1px_3px_rgba(39,37,31,0.04)]">
          <div className="pb-3 border-b border-[#EEE9E0] dark:border-[#1B1A17] flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-[18px] font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Import from Excel / CSV
              </h2>
              <p className="text-[12px] text-[#716D65] dark:text-[#A8A298] mt-0.5">
                Supports exact headers or similar names (e.g. Post, Role, Club, Mat, Mobile, License)
              </p>
            </div>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-[6px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#D8D0C2] dark:border-[#302D28] text-[10px] font-bold text-[#8A692B] dark:text-[#DFBE76] uppercase whitespace-nowrap">
              <Sparkles className="w-3 h-3 text-[#B9954D] dark:text-[#D9B76E]" aria-hidden="true" />
              Smart Column Match
            </span>
          </div>

          {/* EXACT EXCEL FORMAT GUIDE BOX */}
          <div className="mt-3 rounded-[12px] bg-[#F7F4ED] dark:bg-[#000000] border border-[#E8E2D8] dark:border-[#22201D] p-3">
            <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
              <span className="text-[11px] font-bold text-[#32835C] dark:text-[#4BC489] uppercase tracking-wider flex items-center gap-1.5">
                <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
                Exact Excel Sheet Format
              </span>
              <span className="text-[10px] text-[#716D65] dark:text-[#A8A298] font-mono-tabular">
                Row 1 = Headers · Row 2+ = Staff
              </span>
            </div>
            <div className="overflow-x-auto scrollbar-thin rounded-[8px] border border-[#E8E2D8] dark:border-[#22201D] bg-[#FFFFFF] dark:bg-[#161616]">
              <table className="w-full text-[11px] font-mono-tabular text-left border-collapse">
                <thead>
                  <tr className="bg-[#F1EDE4] dark:bg-[#14161B] text-[#27251F] dark:text-[#F5F2EB] border-b border-[#E8E2D8] dark:border-[#262A33]">
                    <th className="px-2 py-1 font-bold border-r border-[#E8E2D8] dark:border-[#22201D] whitespace-nowrap">Name</th>
                    <th className="px-2 py-1 font-bold border-r border-[#E8E2D8] dark:border-[#22201D] whitespace-nowrap">Role</th>
                    <th className="px-2 py-1 font-bold border-r border-[#E8E2D8] dark:border-[#22201D] whitespace-nowrap">Designation</th>
                    <th className="px-2 py-1 font-bold border-r border-[#E8E2D8] dark:border-[#22201D] whitespace-nowrap">Dojo / Org</th>
                    <th className="px-2 py-1 font-bold border-r border-[#E8E2D8] dark:border-[#22201D] whitespace-nowrap">Assigned Mat</th>
                    <th className="px-2 py-1 font-bold border-r border-[#E8E2D8] dark:border-[#22201D] whitespace-nowrap">Phone</th>
                    <th className="px-2 py-1 font-bold border-r border-[#E8E2D8] dark:border-[#22201D] whitespace-nowrap">Email</th>
                    <th className="px-2 py-1 font-bold whitespace-nowrap">License ID</th>
                  </tr>
                </thead>
                <tbody className="text-[#716D65] dark:text-[#A8A298] divide-y divide-[#EEE9E0] dark:divide-[#1B1A17]">
                  <tr>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">Rajesh Kumar</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">Referee</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">Chief Referee</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">National Karate Fed</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">Tatami 1</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">+91 98765 43210</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">rajesh@example.com</td>
                    <td className="px-2 py-1 whitespace-nowrap">WKF-REF-101</td>
                  </tr>
                  <tr>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">Anita Verma</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">Volunteer</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">Scorekeeper</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">State Org Committee</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">Tatami 1</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">+91 99000 11223</td>
                    <td className="px-2 py-1 border-r border-[#EEE9E0] dark:border-[#1B1A17] whitespace-nowrap">anita@example.com</td>
                    <td className="px-2 py-1 whitespace-nowrap">VOL-009</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-[10px] text-[#716D65] dark:text-[#A8A298] mt-1.5 leading-relaxed">
              Accepted aliases auto-detected:{' '}
              <strong className="text-[#27251F] dark:text-[#F5F2EB]">Official / Judge / Staff / Type</strong> → Role ·{' '}
              <strong className="text-[#27251F] dark:text-[#F5F2EB]">Post / Position / Duty</strong> → Designation ·{' '}
              <strong className="text-[#27251F] dark:text-[#F5F2EB]">Club / Academy / Committee</strong> → Dojo / Org ·{' '}
              <strong className="text-[#27251F] dark:text-[#F5F2EB]">Ring / Tatami / Station</strong> → Assigned Mat ·{' '}
              <strong className="text-[#27251F] dark:text-[#F5F2EB]">Mobile / Contact</strong> → Phone ·{' '}
              <strong className="text-[#27251F] dark:text-[#F5F2EB]">Badge / ID / Ref No</strong> → License ID.
            </p>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-[#716D65] dark:text-[#9CA3AF] font-medium">
              Fallback role if a row leaves Role blank:
            </span>
            <div className="inline-flex p-0.5 rounded-[8px] bg-[#F1EDE4] dark:bg-[#0A0A0A] border border-[#E8E2D8] dark:border-[#22201D]">
              {(['referee', 'volunteer'] as StaffRole[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setDefaultImportRole(r)}
                  className={`px-2.5 py-1 font-bold rounded-[6px] transition-colors ${
                    defaultImportRole === r
                      ? 'bg-[#FFFFFF] dark:bg-[#161616] text-[#27251F] dark:text-[#D4AF37]'
                      : 'text-[#716D65] dark:text-[#9CA3AF]'
                  }`}
                >
                  {r === 'referee' ? 'Referee' : 'Volunteer'}
                </button>
              ))}
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              if (file) processSpreadsheetFile(file);
            }}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className={`mt-3 flex-1 min-h-[120px] flex flex-col items-center justify-center border-2 border-dashed rounded-[14px] p-5 text-center cursor-pointer transition-colors ${
              isDragging
                ? 'border-[#B9954D] bg-[#F5F0E5] dark:bg-[#1C1810]'
                : 'border-[#D8D0C2] dark:border-[#302D28] hover:border-[#B9954D] bg-[#FFFFFF] dark:bg-[#161616]'
            }`}
          >
            <Upload className="w-7 h-7 text-[#B9954D] dark:text-[#D9B76E] mb-2" aria-hidden="true" />
            <p className="text-sm text-[#27251F] dark:text-[#F5F2EB] font-medium">
              Click to browse or drag and drop spreadsheet
            </p>
            <p className="text-xs text-[#A09A90] dark:text-[#787268] mt-1">
              Supports .xlsx, .xls, and .csv files
            </p>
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

          {/* SMART COLUMN MAPPING CONFIRMATION */}
          {pendingImport && (
            <div className="mt-3 rounded-[12px] bg-[#F5F0E5] dark:bg-[#1C1810] border border-[#C28A35]/60 p-3.5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-[#9C6C22] dark:text-[#EAB354]">
                  <Sparkles className="w-4 h-4 text-[#B9954D] dark:text-[#D4AF37]" />
                  Confirm Column Mapping — {pendingImport.fileName} ({pendingImport.rows.length} rows)
                </div>
                <button
                  type="button"
                  onClick={() => setPendingImport(null)}
                  className="text-xs text-[#716D65] dark:text-[#A8A298] hover:text-[#27251F] dark:hover:text-[#F5F2EB]"
                >
                  Cancel
                </button>
              </div>

              <div className="grid sm:grid-cols-2 gap-2.5">
                {STAFF_IMPORT_FIELDS.map((field) => {
                  const mapped = pendingImport.mapping[field.key];
                  const source = pendingImport.sources[field.key];
                  return (
                    <div key={field.key} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-[#27251F] dark:text-[#E5E7EB]">
                          {field.label}
                          {field.required && <span className="text-[#C83E35] ml-0.5">*</span>}
                        </span>
                        {mapped && source && (
                          <span className="font-mono-tabular text-[10px] text-[#8A692B] dark:text-[#D4AF37]">
                            {source === 'exact' ? 'EXACT' : source === 'manual' ? 'MANUAL' : 'SMART'}
                          </span>
                        )}
                      </div>
                      <select
                        value={mapped ?? ''}
                        onChange={(e) => {
                          const val = e.target.value || null;
                          setPendingImport((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  mapping: { ...prev.mapping, [field.key]: val },
                                  sources: {
                                    ...prev.sources,
                                    [field.key]: val ? 'manual' : undefined,
                                  },
                                }
                              : null,
                          );
                        }}
                        className="w-full px-2.5 py-1.5 rounded-[8px] bg-[#FFFFFF] dark:bg-[#161616] border border-[#D8D0C2] dark:border-[#302D28] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                      >
                        <option value="">
                          {field.key === 'role'
                            ? `(Use default: ${defaultImportRole})`
                            : '— Skip column —'}
                        </option>
                        {pendingImport.headers.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#E8E2D8] dark:border-[#262A33]">
                <button
                  type="button"
                  disabled={!pendingImport.mapping.name}
                  onClick={() =>
                    runMappedImport(
                      pendingImport.rows,
                      pendingImport.mapping,
                      pendingImport.sources,
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[10px] bg-[#32835C] hover:bg-[#296E4D] disabled:opacity-40 text-white text-xs font-semibold transition-colors"
                >
                  <Check className="w-3.5 h-3.5" />
                  Confirm &amp; Import {pendingImport.rows.length} Rows
                </button>
              </div>
            </div>
          )}

          {lastMappedNotes.length > 0 && (
            <div className="mt-3 rounded-[10px] bg-[#32835C]/10 border border-[#32835C]/30 px-3 py-2 text-[11px] text-[#266848] dark:text-[#4BC489] flex flex-wrap items-center gap-x-2 gap-y-1">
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
              <div className="font-bold flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5" />
                Skipped rows ({importErrors.length})
              </div>
              {importErrors.slice(0, 10).map((err, i) => (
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
              onClick={downloadSampleCsv}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB] bg-[#FFFFFF] dark:bg-[#161616] hover:bg-[#F1EDE4] dark:hover:bg-[#1E1C18] border border-[#D8D0C2] dark:border-[#302D28] rounded-[10px] transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-[#716D65] dark:text-[#A8A298]" aria-hidden="true" />
              Download CSV Template
            </button>
          </div>
        </section>
      </div>

      {/* ROSTER TABLE */}
      <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex p-0.5 rounded-[10px] bg-[#F1EDE4] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33]">
              {(
                [
                  { id: 'all', label: `All (${staff.length})` },
                  { id: 'referee', label: `Referees (${refereeCount})` },
                  { id: 'volunteer', label: `Volunteers (${volunteerCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRoleFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-[8px] transition-colors ${
                    roleFilter === tab.id
                      ? 'bg-[#FFFFFF] dark:bg-[#1C1F26] text-[#27251F] dark:text-[#D4AF37]'
                      : 'text-[#716D65] dark:text-[#9CA3AF]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#A09A90] dark:text-[#787268] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search name, mat, dojo, ID..."
                className="pl-9 pr-3 py-1.5 text-xs rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
              />
            </div>

            {staff.length > 0 &&
              (confirmClear ? (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onClearAllStaff();
                      setConfirmClear(false);
                      onNotify('Cleared all referees and volunteers.', 'info');
                    }}
                    className="px-2.5 py-1.5 rounded-[9px] bg-[#C83E35] text-white text-xs font-bold"
                  >
                    Confirm Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="px-2 py-1.5 text-xs text-[#716D65] dark:text-[#9CA3AF]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[10px] border border-[#D8D0C2] dark:border-[#262A33] text-xs font-semibold text-[#716D65] dark:text-[#9CA3AF] hover:text-[#C83E35] dark:hover:text-[#F26B61] transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear All
                </button>
              ))}
          </div>
        </div>

        {filteredStaff.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <Users className="w-8 h-8 mx-auto text-[#A09A90] dark:text-[#555A66]" />
            <div className="text-sm font-semibold text-[#27251F] dark:text-[#F5F2EB]">
              {staff.length === 0
                ? 'No referees or volunteers added yet'
                : 'No entries match your filter'}
            </div>
            <p className="text-xs text-[#716D65] dark:text-[#9CA3AF]">
              {staff.length === 0
                ? 'Add officials manually or drop an Excel/CSV file above. They will appear automatically in ID Studio and Certificate Studio.'
                : 'Try adjusting the search term or role filter.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto scrollbar-thin rounded-[12px] border border-[#E8E2D8] dark:border-[#262A33]">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] bg-[#F7F4ED] dark:bg-[#0C0D10] border-b border-[#E8E2D8] dark:border-[#262A33]">
                  <th className="py-2.5 px-4">ID Code</th>
                  <th className="py-2.5 px-3">Name</th>
                  <th className="py-2.5 px-3">Role</th>
                  <th className="py-2.5 px-3">Designation</th>
                  <th className="py-2.5 px-3">Dojo / Organization</th>
                  <th className="py-2.5 px-3">Assigned Mat</th>
                  <th className="py-2.5 px-3">Contact</th>
                  <th className="py-2.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EEE9E0] dark:divide-[#1D2028]">
                {filteredStaff.map((member) => (
                  <tr
                    key={member.id}
                    className="h-12 hover:bg-[#F7F4ED]/60 dark:hover:bg-[#1C1F26]/60"
                  >
                    <td className="py-2 px-4 text-[11px] font-mono-tabular text-[#716D65] dark:text-[#9CA3AF] whitespace-nowrap">
                      {getStaffPassCode(member)}
                    </td>
                    <td className="py-2 px-3 font-semibold text-[#27251F] dark:text-[#F5F2EB] whitespace-nowrap">
                      {member.name}
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap text-xs font-bold uppercase tracking-wide">
                      <span
                        className={
                          member.role === 'referee'
                            ? 'text-[#8A692B] dark:text-[#D4AF37]'
                            : 'text-[#4776AD] dark:text-[#75ACE8]'
                        }
                      >
                        {member.role === 'referee' ? 'Referee' : 'Volunteer'}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-xs text-[#27251F] dark:text-[#E5E7EB] whitespace-nowrap">
                      {member.designation || '—'}
                    </td>
                    <td className="py-2 px-3 text-xs text-[#716D65] dark:text-[#9CA3AF] whitespace-nowrap">
                      {member.dojo || '—'}
                    </td>
                    <td className="py-2 px-3 text-xs text-[#27251F] dark:text-[#E5E7EB] whitespace-nowrap">
                      {member.assignedMat || '—'}
                    </td>
                    <td className="py-2 px-3 text-[11px] text-[#716D65] dark:text-[#9CA3AF] whitespace-nowrap">
                      {[member.phone, member.email].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="py-2 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(member)}
                          title="Edit"
                          className="p-1.5 rounded-lg text-[#716D65] dark:text-[#9CA3AF] hover:text-[#27251F] dark:hover:text-[#F5F2EB] hover:bg-[#F1EDE4] dark:hover:bg-[#242933] transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteStaff(member.id);
                            onNotify(`Removed ${member.name}.`, 'info');
                          }}
                          title="Delete"
                          className="p-1.5 rounded-lg text-[#716D65] dark:text-[#9CA3AF] hover:text-[#C83E35] dark:hover:text-[#F26B61] hover:bg-[#FCEEEC] dark:hover:bg-[#231413] transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* EDIT MODAL */}
      {editing && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-lg rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#27251F] dark:text-[#F5F2EB]">
                Edit {editing.role === 'referee' ? 'Referee' : 'Volunteer'}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1 text-[#716D65] dark:text-[#9CA3AF] hover:text-[#27251F] dark:hover:text-[#F5F2EB]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  value={editForm.name}
                  onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                  Role
                </label>
                <select
                  value={editForm.role}
                  onChange={(e) =>
                    setEditForm((f) => ({ ...f, role: e.target.value as StaffRole }))
                  }
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                >
                  <option value="referee">Referee</option>
                  <option value="volunteer">Volunteer</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                  Designation
                </label>
                <input
                  type="text"
                  value={editForm.designation ?? ''}
                  onChange={(e) => setEditForm((f) => ({ ...f, designation: e.target.value }))}
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                  Dojo / Organization
                </label>
                <input
                  type="text"
                  value={editForm.dojo ?? ''}
                  onChange={(e) => setEditForm((f) => ({ ...f, dojo: e.target.value }))}
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                  Assigned Mat
                </label>
                <input
                  type="text"
                  value={editForm.assignedMat ?? ''}
                  onChange={(e) => setEditForm((f) => ({ ...f, assignedMat: e.target.value }))}
                  placeholder="Tatami 1"
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                  License / ID Code
                </label>
                <input
                  type="text"
                  value={editForm.licenseId ?? ''}
                  onChange={(e) => setEditForm((f) => ({ ...f, licenseId: e.target.value }))}
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] font-mono-tabular focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                  Phone
                </label>
                <input
                  type="text"
                  value={editForm.phone ?? ''}
                  onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))}
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#27251F] dark:text-[#E5E7EB] mb-1">
                  Email
                </label>
                <input
                  type="email"
                  value={editForm.email ?? ''}
                  onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))}
                  className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E8E2D8] dark:border-[#262A33]">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-3.5 py-2 rounded-[9px] text-xs font-semibold text-[#716D65] dark:text-[#9CA3AF] hover:bg-[#F1EDE4] dark:hover:bg-[#1C1F26]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-[9px] bg-[#B9954D] dark:bg-[#D4AF37] hover:bg-[#A7833D] dark:hover:bg-[#E0BD4D] text-white dark:text-[#0C0D10] text-xs font-bold"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
