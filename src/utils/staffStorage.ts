import type { BulkStaffInput, StaffMember, StaffRole } from '../types';

const STORAGE_PREFIX = 'kaai_staff_roster_v1:';
const STAFF_EVENT_NAME = 'kaai-staff-updated';

function getStorageKey(tournamentId?: string): string {
  const cleanId = (tournamentId || 'default').trim() || 'default';
  return `${STORAGE_PREFIX}${cleanId}`;
}

function generateStaffId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `staff_${Date.now().toString(36)}_${rand}`;
}

function normalizeText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeRole(value: unknown): StaffRole {
  return value === 'volunteer' ? 'volunteer' : 'referee';
}

function normalizeStaffRecord(raw: unknown): StaffMember | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const name = normalizeText(r.name);
  if (!name) return null;
  const id = normalizeText(r.id) || generateStaffId();
  return {
    id: id.startsWith('staff_') ? id : `staff_${id}`,
    name,
    role: normalizeRole(r.role),
    designation: normalizeText(r.designation) || undefined,
    dojo: normalizeText(r.dojo) || undefined,
    phone: normalizeText(r.phone) || undefined,
    email: normalizeText(r.email) || undefined,
    assignedMat: normalizeText(r.assignedMat) || undefined,
    licenseId: normalizeText(r.licenseId) || undefined,
    createdAt: normalizeText(r.createdAt) || new Date().toISOString(),
  };
}

function emitStaffChange(tournamentId?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent(STAFF_EVENT_NAME, { detail: { tournamentId: tournamentId || 'default' } }),
  );
}

export function loadStaffList(tournamentId?: string): StaffMember[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getStorageKey(tournamentId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => normalizeStaffRecord(item))
      .filter((item): item is StaffMember => item !== null);
  } catch {
    return [];
  }
}

export function saveStaffList(list: StaffMember[], tournamentId?: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getStorageKey(tournamentId), JSON.stringify(list));
    emitStaffChange(tournamentId);
  } catch {
    // ignore storage quota errors
  }
}

export function createStaffMember(
  input: BulkStaffInput,
  tournamentId?: string,
): { member: StaffMember; list: StaffMember[] } {
  const existing = loadStaffList(tournamentId);
  const member: StaffMember = {
    id: generateStaffId(),
    name: input.name.trim(),
    role: normalizeRole(input.role),
    designation: input.designation?.trim() || undefined,
    dojo: input.dojo?.trim() || undefined,
    phone: input.phone?.trim() || undefined,
    email: input.email?.trim() || undefined,
    assignedMat: input.assignedMat?.trim() || undefined,
    licenseId: input.licenseId?.trim() || undefined,
    createdAt: new Date().toISOString(),
  };
  const next = [...existing, member];
  saveStaffList(next, tournamentId);
  return { member, list: next };
}

export function updateStaffMember(
  id: string,
  patch: Partial<BulkStaffInput>,
  tournamentId?: string,
): StaffMember[] {
  const existing = loadStaffList(tournamentId);
  const next = existing.map((item) => {
    if (item.id !== id) return item;
    return {
      ...item,
      name: patch.name !== undefined ? patch.name.trim() || item.name : item.name,
      role: patch.role !== undefined ? normalizeRole(patch.role) : item.role,
      designation:
        patch.designation !== undefined ? patch.designation.trim() || undefined : item.designation,
      dojo: patch.dojo !== undefined ? patch.dojo.trim() || undefined : item.dojo,
      phone: patch.phone !== undefined ? patch.phone.trim() || undefined : item.phone,
      email: patch.email !== undefined ? patch.email.trim() || undefined : item.email,
      assignedMat:
        patch.assignedMat !== undefined ? patch.assignedMat.trim() || undefined : item.assignedMat,
      licenseId:
        patch.licenseId !== undefined ? patch.licenseId.trim() || undefined : item.licenseId,
    };
  });
  saveStaffList(next, tournamentId);
  return next;
}

export function bulkAddStaffMembers(
  inputs: BulkStaffInput[],
  tournamentId?: string,
): { added: StaffMember[]; list: StaffMember[] } {
  const existing = loadStaffList(tournamentId);
  const now = new Date().toISOString();
  const added: StaffMember[] = inputs
    .filter((inp) => inp.name.trim().length > 0)
    .map((inp) => ({
      id: generateStaffId(),
      name: inp.name.trim(),
      role: normalizeRole(inp.role),
      designation: inp.designation?.trim() || undefined,
      dojo: inp.dojo?.trim() || undefined,
      phone: inp.phone?.trim() || undefined,
      email: inp.email?.trim() || undefined,
      assignedMat: inp.assignedMat?.trim() || undefined,
      licenseId: inp.licenseId?.trim() || undefined,
      createdAt: now,
    }));
  const next = [...existing, ...added];
  saveStaffList(next, tournamentId);
  return { added, list: next };
}

export function deleteStaffMember(id: string, tournamentId?: string): StaffMember[] {
  const existing = loadStaffList(tournamentId);
  const next = existing.filter((item) => item.id !== id);
  saveStaffList(next, tournamentId);
  return next;
}

export function clearAllStaff(tournamentId?: string): StaffMember[] {
  saveStaffList([], tournamentId);
  return [];
}

export function getStaffPassCode(staff: StaffMember): string {
  const custom = staff.licenseId?.trim();
  if (custom) return custom.toUpperCase().slice(0, 18);
  const prefix = staff.role === 'referee' ? 'REF' : 'VOL';
  const seed = `${staff.id}|${staff.name}|${staff.role}`;
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const code = (1000 + (hash % 9000)).toString();
  return `${prefix}-${code}`;
}

export function subscribeStaffChanges(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handleCustom = () => listener();
  const handleStorage = (e: StorageEvent) => {
    if (!e.key || e.key.startsWith(STORAGE_PREFIX)) {
      listener();
    }
  };
  window.addEventListener(STAFF_EVENT_NAME, handleCustom);
  window.addEventListener('storage', handleStorage);
  return () => {
    window.removeEventListener(STAFF_EVENT_NAME, handleCustom);
    window.removeEventListener('storage', handleStorage);
  };
}
