import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import type { Athlete, StaffMember, TournamentState } from '../types';
import {
  buildOfflinePassQrText,
  computeAthleteProfileStats,
  getAthletePassCode,
  getAthleteProfileQrUrl,
  getStoredQrBaseUrl,
} from './athleteStats';
import { getStaffPassCode } from './staffStorage';
import { calcAge } from './tournament';

export type IdCardMode = 'designed' | 'template';
export type IdCardOrientation = 'portrait' | 'landscape';
export type IdCardTheme = 'navy' | 'crimson' | 'gold' | 'obsidian';
export type IdCardQrMode = 'smart-link' | 'offline-text';
export type IdCardPhotoMode = 'blank-frame' | 'initials';

export interface IdCardSignatory {
  id: string;
  roleTitle: string;
  printedName: string;
}

export interface IdAccessArea {
  id: string;
  code: string;
  name: string;
  color: string;
  enabled: boolean;
  /** Optional list of athlete IDs this zone is restricted to; if undefined/null, applies to all checked-in/selected passes unless overridden */
  excludedAthleteIds?: string[];
}

export type IdTemplateTextFieldKey =
  | 'tournamentTitle'
  | 'subtitle'
  | 'athleteName'
  | 'dojo'
  | 'divisionName'
  | 'ageWeight'
  | 'passCode'
  | 'roleBadge';

export interface IdTemplateTextPlacement {
  enabled: boolean;
  xPct: number;
  yPct: number;
  fontSize: number;
  color: string;
  align: 'left' | 'center' | 'right';
  bold: boolean;
  uppercase: boolean;
}

export interface IdTemplateFields {
  tournamentTitle: IdTemplateTextPlacement;
  subtitle: IdTemplateTextPlacement;
  athleteName: IdTemplateTextPlacement;
  dojo: IdTemplateTextPlacement;
  divisionName: IdTemplateTextPlacement;
  ageWeight: IdTemplateTextPlacement;
  passCode: IdTemplateTextPlacement;
  roleBadge: IdTemplateTextPlacement;
  photoBox: {
    enabled: boolean;
    xPct: number;
    yPct: number;
    wPct: number;
    hPct: number;
  };
  qrCode: {
    enabled: boolean;
    xPct: number;
    yPct: number;
    sizePct: number;
  };
  accessZones: {
    enabled: boolean;
    xPct: number;
    yPct: number;
  };
  signatures: {
    enabled: boolean;
    yPct: number;
    color: string;
  };
}

export interface IdCardSettings {
  mode: IdCardMode;
  orientation: IdCardOrientation;
  theme: IdCardTheme;
  qrMode: IdCardQrMode;
  photoMode: IdCardPhotoMode;
  defaultRole: string;
  tournamentTitle: string;
  subtitle: string;
  venueDates: string;
  showDojo: boolean;
  showDivision: boolean;
  showAgeWeight: boolean;
  showPassCode: boolean;
  showQrCode: boolean;
  showAccessZones: boolean;
  showSignatureBox: boolean;
  signatories: IdCardSignatory[];
  accessAreas: IdAccessArea[];
  templateFileName: string | null;
  templateFields: IdTemplateFields;
}

export const ID_SIGNATORY_PRESETS: string[] = [
  'Tournament Director',
  'Chief Referee',
  'Federation President',
  'Organizing Secretary',
  'Accreditation Officer',
];

const ID_SETTINGS_STORAGE_KEY = 'kaai_id_studio_settings_v1';
const ID_TEMPLATE_IMG_STORAGE_KEY = 'kaai_id_studio_template_img_v1';
const ID_PHOTOS_STORAGE_KEY = 'kaai_id_studio_photos_v1';

export function getDefaultIdTemplateFields(): IdTemplateFields {
  return {
    tournamentTitle: {
      enabled: false,
      xPct: 50,
      yPct: 10,
      fontSize: 10,
      color: '#FFFFFF',
      align: 'center',
      bold: true,
      uppercase: true,
    },
    subtitle: {
      enabled: false,
      xPct: 50,
      yPct: 15,
      fontSize: 7.5,
      color: '#CBD5E1',
      align: 'center',
      bold: false,
      uppercase: true,
    },
    roleBadge: {
      enabled: true,
      xPct: 50,
      yPct: 22,
      fontSize: 11,
      color: '#0F172A',
      align: 'center',
      bold: true,
      uppercase: true,
    },
    photoBox: {
      enabled: true,
      xPct: 26,
      yPct: 42,
      wPct: 30,
      hPct: 26,
    },
    qrCode: {
      enabled: true,
      xPct: 74,
      yPct: 42,
      sizePct: 26,
    },
    athleteName: {
      enabled: true,
      xPct: 50,
      yPct: 62,
      fontSize: 13,
      color: '#0F172A',
      align: 'center',
      bold: true,
      uppercase: true,
    },
    dojo: {
      enabled: true,
      xPct: 50,
      yPct: 68,
      fontSize: 9,
      color: '#334155',
      align: 'center',
      bold: true,
      uppercase: false,
    },
    divisionName: {
      enabled: true,
      xPct: 50,
      yPct: 73.5,
      fontSize: 8.5,
      color: '#1D4ED8',
      align: 'center',
      bold: true,
      uppercase: false,
    },
    ageWeight: {
      enabled: true,
      xPct: 34,
      yPct: 79,
      fontSize: 7.5,
      color: '#475569',
      align: 'center',
      bold: false,
      uppercase: false,
    },
    passCode: {
      enabled: true,
      xPct: 72,
      yPct: 79,
      fontSize: 8,
      color: '#0F172A',
      align: 'center',
      bold: true,
      uppercase: true,
    },
    accessZones: {
      enabled: true,
      xPct: 50,
      yPct: 85,
    },
    signatures: {
      enabled: true,
      yPct: 94,
      color: '#0F172A',
    },
  };
}

export function getDefaultIdCardSettings(): IdCardSettings {
  return {
    mode: 'designed',
    orientation: 'portrait',
    theme: 'navy',
    qrMode: 'smart-link',
    photoMode: 'blank-frame',
    defaultRole: 'ATHLETE',
    tournamentTitle: 'KAAI OPEN KARATE CHAMPIONSHIP',
    subtitle: 'OFFICIAL ACCREDITATION PASS',
    venueDates: '2026 Championship Arena',
    showDojo: true,
    showDivision: true,
    showAgeWeight: true,
    showPassCode: true,
    showQrCode: true,
    showAccessZones: true,
    showSignatureBox: true,
    signatories: [
      { id: 'id-sig-1', roleTitle: 'Tournament Director', printedName: '' },
    ],
    accessAreas: [
      { id: 'zone-1', code: '1', name: 'Field of Play (FOP)', color: '#2563EB', enabled: true },
      { id: 'zone-2', code: '2', name: 'Warm-Up Area', color: '#059669', enabled: true },
      { id: 'zone-3', code: '3', name: 'Athletes Lounge', color: '#D97706', enabled: false },
    ],
    templateFileName: null,
    templateFields: getDefaultIdTemplateFields(),
  };
}

export function loadIdCardSettings(): IdCardSettings {
  const defaults = getDefaultIdCardSettings();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(ID_SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<IdCardSettings>;

    const signatories = Array.isArray(parsed.signatories)
      ? parsed.signatories
          .filter((s) => s && typeof s.roleTitle === 'string')
          .slice(0, 3)
          .map((s, idx) => ({
            id: s.id || `id-sig-${idx + 1}`,
            roleTitle: s.roleTitle,
            printedName: typeof s.printedName === 'string' ? s.printedName : '',
          }))
      : defaults.signatories;

    const accessAreas = Array.isArray(parsed.accessAreas)
      ? parsed.accessAreas
          .filter((a) => a && typeof a.code === 'string' && typeof a.name === 'string')
          .map((a, idx) => ({
            id: a.id || `zone-${idx + 1}`,
            code: a.code,
            name: a.name,
            color: a.color || '#2563EB',
            enabled: typeof a.enabled === 'boolean' ? a.enabled : true,
            excludedAthleteIds: Array.isArray(a.excludedAthleteIds) ? a.excludedAthleteIds : [],
          }))
      : defaults.accessAreas;

    const defFields = getDefaultIdTemplateFields();
    const rawFields = parsed.templateFields as Partial<IdTemplateFields> | undefined;

    return {
      mode: parsed.mode === 'template' ? 'template' : 'designed',
      orientation: parsed.orientation === 'landscape' ? 'landscape' : 'portrait',
      theme:
        parsed.theme === 'crimson' ||
        parsed.theme === 'gold' ||
        parsed.theme === 'obsidian' ||
        parsed.theme === 'navy'
          ? parsed.theme
          : defaults.theme,
      qrMode: parsed.qrMode === 'offline-text' ? 'offline-text' : 'smart-link',
      photoMode: parsed.photoMode === 'initials' ? 'initials' : 'blank-frame',
      defaultRole: parsed.defaultRole || defaults.defaultRole,
      tournamentTitle: parsed.tournamentTitle || defaults.tournamentTitle,
      subtitle: parsed.subtitle || defaults.subtitle,
      venueDates: parsed.venueDates || defaults.venueDates,
      showDojo: typeof parsed.showDojo === 'boolean' ? parsed.showDojo : defaults.showDojo,
      showDivision:
        typeof parsed.showDivision === 'boolean' ? parsed.showDivision : defaults.showDivision,
      showAgeWeight:
        typeof parsed.showAgeWeight === 'boolean' ? parsed.showAgeWeight : defaults.showAgeWeight,
      showPassCode:
        typeof parsed.showPassCode === 'boolean' ? parsed.showPassCode : defaults.showPassCode,
      showQrCode: typeof parsed.showQrCode === 'boolean' ? parsed.showQrCode : defaults.showQrCode,
      showAccessZones:
        typeof parsed.showAccessZones === 'boolean'
          ? parsed.showAccessZones
          : defaults.showAccessZones,
      showSignatureBox:
        typeof parsed.showSignatureBox === 'boolean'
          ? parsed.showSignatureBox
          : defaults.showSignatureBox,
      signatories,
      accessAreas,
      templateFileName:
        typeof parsed.templateFileName === 'string' ? parsed.templateFileName : null,
      templateFields: {
        tournamentTitle: { ...defFields.tournamentTitle, ...rawFields?.tournamentTitle },
        subtitle: { ...defFields.subtitle, ...rawFields?.subtitle },
        roleBadge: { ...defFields.roleBadge, ...rawFields?.roleBadge },
        photoBox: { ...defFields.photoBox, ...rawFields?.photoBox },
        qrCode: { ...defFields.qrCode, ...rawFields?.qrCode },
        athleteName: { ...defFields.athleteName, ...rawFields?.athleteName },
        dojo: { ...defFields.dojo, ...rawFields?.dojo },
        divisionName: { ...defFields.divisionName, ...rawFields?.divisionName },
        ageWeight: { ...defFields.ageWeight, ...rawFields?.ageWeight },
        passCode: { ...defFields.passCode, ...rawFields?.passCode },
        accessZones: { ...defFields.accessZones, ...rawFields?.accessZones },
        signatures: { ...defFields.signatures, ...rawFields?.signatures },
      },
    };
  } catch {
    return defaults;
  }
}

export function saveIdCardSettings(settings: IdCardSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ID_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function loadIdTemplateImage(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(ID_TEMPLATE_IMG_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function saveIdTemplateImage(dataUrl: string | null): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (!dataUrl) {
      window.localStorage.removeItem(ID_TEMPLATE_IMG_STORAGE_KEY);
    } else {
      window.localStorage.setItem(ID_TEMPLATE_IMG_STORAGE_KEY, dataUrl);
    }
    return true;
  } catch {
    return false;
  }
}

export function loadAthletePhotos(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(ID_PHOTOS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveAthletePhotos(photos: Record<string, string>): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(ID_PHOTOS_STORAGE_KEY, JSON.stringify(photos));
    return true;
  } catch {
    return false;
  }
}

export async function processAthletePhotoFile(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read athlete photo file.'));
    reader.readAsDataURL(file);
  });

  return await new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      // Portrait 3:4 crop-friendly resize for compact storage & sharp printing
      const targetW = 360;
      const targetH = 440;
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not process athlete photo.'));
        return;
      }
      const scale = Math.max(targetW / img.width, targetH / img.height);
      const drawW = img.width * scale;
      const drawH = img.height * scale;
      const dx = (targetW - drawW) / 2;
      const dy = (targetH - drawH) / 2;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetW, targetH);
      ctx.drawImage(img, dx, dy, drawW, drawH);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => reject(new Error('Unsupported photo format. Use PNG, JPG, or WebP.'));
    img.src = rawDataUrl;
  });
}

export function isAccessAreaActiveForAthlete(
  area: IdAccessArea,
  athleteId: string,
): boolean {
  if (!area.enabled) return false;
  if (area.excludedAthleteIds?.includes(athleteId)) return false;
  return true;
}

type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return [15, 23, 42];
}

function getIdThemeRgb(theme: IdCardTheme): {
  headerBg: Rgb;
  accent: Rgb;
  roleBg: Rgb;
  roleText: Rgb;
} {
  switch (theme) {
    case 'crimson':
      return {
        headerBg: [127, 29, 29],
        accent: [220, 38, 38],
        roleBg: [251, 191, 36],
        roleText: [15, 23, 42],
      };
    case 'gold':
      return {
        headerBg: [120, 53, 15],
        accent: [217, 119, 6],
        roleBg: [254, 240, 138],
        roleText: [15, 23, 42],
      };
    case 'obsidian':
      return {
        headerBg: [17, 19, 24],
        accent: [198, 243, 106],
        roleBg: [198, 243, 106],
        roleText: [11, 13, 18],
      };
    default:
      return {
        headerBg: [15, 23, 42],
        accent: [37, 99, 235],
        roleBg: [198, 243, 106],
        roleText: [11, 13, 18],
      };
  }
}

export async function generateAthleteQrDataUrl(
  athlete: Athlete,
  state: TournamentState,
  qrMode: IdCardQrMode,
): Promise<string> {
  const stats = computeAthleteProfileStats(athlete, state);
  const baseUrl = getStoredQrBaseUrl();
  const payload =
    qrMode === 'offline-text'
      ? buildOfflinePassQrText(stats)
      : getAthleteProfileQrUrl(athlete, state, baseUrl);
  return await QRCode.toDataURL(payload, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 280,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
}

function drawPdfSignatureBlanks(
  doc: jsPDF,
  signatories: IdCardSignatory[],
  xStart: number,
  width: number,
  lineY: number,
  colorRgb: Rgb,
): void {
  const list = signatories.slice(0, 3);
  if (list.length === 0) return;

  const step = width / list.length;
  const lineW = Math.min(36, step - 4);

  list.forEach((sig, i) => {
    const cx = xStart + step * (i + 0.5);
    doc.setDrawColor(...colorRgb);
    doc.setLineWidth(0.35);
    doc.line(cx - lineW / 2, lineY, cx + lineW / 2, lineY);

    const role = sig.roleTitle.trim() || 'Authorized Signature';
    const printed = sig.printedName.trim();

    if (printed) {
      doc.setTextColor(...colorRgb);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      doc.text(printed, cx, lineY + 3, { align: 'center' });

      doc.setTextColor(100, 116, 139);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.5);
      doc.text(role, cx, lineY + 5.6, { align: 'center' });
    } else {
      doc.setTextColor(...colorRgb);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.2);
      doc.text(role, cx, lineY + 3, { align: 'center' });

      doc.setTextColor(148, 163, 184);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.2);
      doc.text('Signature', cx, lineY + 5.5, { align: 'center' });
    }
  });
}

export async function downloadIdCardsPdf(
  athletes: Athlete[],
  state: TournamentState,
  settings: IdCardSettings,
  athletePhotos: Record<string, string>,
  fileName?: string,
): Promise<void> {
  if (athletes.length === 0) return;

  const isPortraitCard = settings.orientation === 'portrait';
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  // Portrait lanyard: 90 x 128mm -> 2x2 = 4 cards/page
  // Landscape pass: 92 x 62mm -> 2x4 = 8 cards/page
  const cardW = isPortraitCard ? 90 : 92;
  const cardH = isPortraitCard ? 128 : 62;
  const cols = 2;
  const rows = isPortraitCard ? 2 : 4;
  const perPage = cols * rows;
  const gapX = 8;
  const gapY = isPortraitCard ? 12 : 9;
  const startX = (210 - (cardW * cols + gapX)) / 2;
  const startY = (297 - (cardH * rows + gapY * (rows - 1))) / 2;

  const templateDataUrl =
    settings.mode === 'template' ? loadIdTemplateImage() : null;
  const themeColors = getIdThemeRgb(settings.theme);

  for (let idx = 0; idx < athletes.length; idx++) {
    const athlete = athletes[idx];
    const slot = idx % perPage;
    if (idx > 0 && slot === 0) {
      doc.addPage();
    }

    const col = slot % cols;
    const row = Math.floor(slot / cols);
    const x = startX + col * (cardW + gapX);
    const y = startY + row * (cardH + gapY);

    const qrDataUrl = await generateAthleteQrDataUrl(athlete, state, settings.qrMode);
    const passCode = getAthletePassCode(athlete.id);
    const photoUrl = athletePhotos[athlete.id];
    const stats = computeAthleteProfileStats(athlete, state);
    const age = calcAge(athlete.dob, state.ageCutoffDate);
    const activeZones = settings.accessAreas.filter((z) =>
      isAccessAreaActiveForAthlete(z, athlete.id),
    );
    const divisionText =
      athlete.discipline === 'Kata'
        ? athlete.kataDivision
        : athlete.discipline === 'Kumite'
          ? athlete.kumiteDivision
          : `${athlete.kataDivision} / ${athlete.kumiteDivision}`;

    // Light dashed cut guide border
    doc.setDrawColor(180, 190, 205);
    doc.setLineWidth(0.25);
    doc.roundedRect(x, y, cardW, cardH, 3, 3, 'S');

    if (settings.mode === 'template' && templateDataUrl) {
      const fmt = templateDataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
      doc.addImage(templateDataUrl, fmt, x, y, cardW, cardH);

      const tf = settings.templateFields;

      // Photo Box
      if (tf.photoBox.enabled) {
        const pw = (tf.photoBox.wPct / 100) * cardW;
        const ph = (tf.photoBox.hPct / 100) * cardH;
        const px = x + (tf.photoBox.xPct / 100) * cardW - pw / 2;
        const py = y + (tf.photoBox.yPct / 100) * cardH - ph / 2;
        if (photoUrl) {
          doc.addImage(photoUrl, 'JPEG', px, py, pw, ph);
        } else {
          doc.setFillColor(248, 250, 252);
          doc.setDrawColor(148, 163, 184);
          doc.setLineWidth(0.3);
          doc.roundedRect(px, py, pw, ph, 1.5, 1.5, 'FD');
          doc.setTextColor(148, 163, 184);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(6);
          doc.text(
            settings.photoMode === 'initials'
              ? athlete.name.slice(0, 2).toUpperCase()
              : 'PHOTO',
            px + pw / 2,
            py + ph / 2 + 1,
            { align: 'center' },
          );
        }
      }

      // Check-In QR
      if (tf.qrCode.enabled && settings.showQrCode) {
        const qs = (tf.qrCode.sizePct / 100) * Math.min(cardW, cardH);
        const qx = x + (tf.qrCode.xPct / 100) * cardW - qs / 2;
        const qy = y + (tf.qrCode.yPct / 100) * cardH - qs / 2;
        doc.setFillColor(255, 255, 255);
        doc.roundedRect(qx - 1, qy - 1, qs + 2, qs + 2, 1, 1, 'F');
        doc.addImage(qrDataUrl, 'PNG', qx, qy, qs, qs);
      }

      const textValues: Record<IdTemplateTextFieldKey, string> = {
        tournamentTitle: settings.tournamentTitle,
        subtitle: settings.subtitle,
        roleBadge: settings.defaultRole,
        athleteName: athlete.name,
        dojo: athlete.dojo || 'Independent',
        divisionName: divisionText,
        ageWeight: `${athlete.gender} · ${age !== null ? `${age}y` : '—'} · ${athlete.weight}kg`,
        passCode,
      };

      (Object.keys(textValues) as IdTemplateTextFieldKey[]).forEach((key) => {
        const cfg = tf[key];
        if (!cfg || !cfg.enabled) return;
        const raw = textValues[key].trim();
        if (!raw) return;
        const val = cfg.uppercase ? raw.toUpperCase() : raw;
        const tx = x + (cfg.xPct / 100) * cardW;
        const ty = y + (cfg.yPct / 100) * cardH;
        doc.setTextColor(...hexToRgb(cfg.color));
        doc.setFont('helvetica', cfg.bold ? 'bold' : 'normal');
        doc.setFontSize(cfg.fontSize);
        doc.text(val, tx, ty, { align: cfg.align });
      });

      if (tf.accessZones.enabled && settings.showAccessZones && activeZones.length > 0) {
        const zxCenter = x + (tf.accessZones.xPct / 100) * cardW;
        const zy = y + (tf.accessZones.yPct / 100) * cardH;
        const pillW = 14;
        const gap = 1.5;
        const totalW = activeZones.length * pillW + (activeZones.length - 1) * gap;
        let curX = zxCenter - totalW / 2;
        activeZones.forEach((zone) => {
          doc.setFillColor(...hexToRgb(zone.color));
          doc.roundedRect(curX, zy - 3, pillW, 5.2, 1, 1, 'F');
          doc.setTextColor(255, 255, 255);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(6.5);
          doc.text(zone.code.slice(0, 6), curX + pillW / 2, zy + 0.4, { align: 'center' });
          curX += pillW + gap;
        });
      }

      if (tf.signatures.enabled && settings.showSignatureBox && settings.signatories.length > 0) {
        const sigY = y + (tf.signatures.yPct / 100) * cardH;
        drawPdfSignatureBlanks(
          doc,
          settings.signatories,
          x + 6,
          cardW - 12,
          sigY,
          hexToRgb(tf.signatures.color),
        );
      }
      continue;
    }

    // BUILT-IN ACCREDITATION PASS DESIGN
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x, y, cardW, cardH, 3, 3, 'F');

    if (isPortraitCard) {
      // Portrait Lanyard (90 x 128mm)
      const headerH = 22;
      doc.setFillColor(...themeColors.headerBg);
      doc.roundedRect(x, y, cardW, headerH, 3, 3, 'F');
      doc.rect(x, y + headerH - 4, cardW, 4, 'F');

      // Lanyard slot hole indicator
      doc.setFillColor(226, 232, 240);
      doc.roundedRect(x + cardW / 2 - 7, y + 2.2, 14, 2.2, 1, 1, 'F');

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.text(settings.tournamentTitle.toUpperCase().slice(0, 34), x + cardW / 2, y + 9.5, {
        align: 'center',
      });
      doc.setTextColor(203, 213, 225);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.5);
      doc.text(
        `${settings.subtitle} · ${settings.venueDates}`.slice(0, 48),
        x + cardW / 2,
        y + 13.8,
        { align: 'center' },
      );

      // Role banner strip
      doc.setFillColor(...themeColors.roleBg);
      doc.roundedRect(x + 12, y + 16.2, cardW - 24, 5.2, 1, 1, 'F');
      doc.setTextColor(...themeColors.roleText);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.text(settings.defaultRole.toUpperCase(), x + cardW / 2, y + 19.7, { align: 'center' });

      // Photo Box (left) & Check-In QR (right)
      const topRowY = y + 25.5;
      const photoW = 32;
      const photoH = 38;
      const photoX = x + 6;

      if (photoUrl) {
        doc.addImage(photoUrl, 'JPEG', photoX, topRowY, photoW, photoH);
        doc.setDrawColor(...themeColors.accent);
        doc.setLineWidth(0.5);
        doc.roundedRect(photoX, topRowY, photoW, photoH, 1.5, 1.5, 'S');
      } else {
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(148, 163, 184);
        doc.setLineWidth(0.4);
        doc.roundedRect(photoX, topRowY, photoW, photoH, 1.5, 1.5, 'FD');
        doc.setTextColor(148, 163, 184);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(settings.photoMode === 'initials' ? 14 : 6.5);
        doc.text(
          settings.photoMode === 'initials'
            ? athlete.name.slice(0, 2).toUpperCase()
            : 'AFFIX PHOTO',
          photoX + photoW / 2,
          topRowY + photoH / 2 + 1.5,
          { align: 'center' },
        );
      }

      if (settings.showQrCode) {
        const qrSize = 35;
        const qrX = x + cardW - qrSize - 6;
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.35);
        doc.roundedRect(qrX - 1, topRowY, qrSize + 2, qrSize + 5.5, 1.5, 1.5, 'S');
        doc.addImage(qrDataUrl, 'PNG', qrX, topRowY + 0.8, qrSize, qrSize);
        doc.setTextColor(71, 85, 105);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.8);
        doc.text(`CHECK-IN QR · ${passCode}`, qrX + qrSize / 2, topRowY + qrSize + 3.8, {
          align: 'center',
        });
      }

      // Athlete Name & Details
      let infoY = y + 71;
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      const nameLines = doc.splitTextToSize(athlete.name.toUpperCase(), cardW - 12) as string[];
      doc.text(nameLines.slice(0, 2), x + cardW / 2, infoY, { align: 'center' });
      infoY += nameLines.length > 1 ? 10 : 6;

      if (settings.showDojo) {
        doc.setTextColor(71, 85, 105);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.text((athlete.dojo || 'Independent').slice(0, 38), x + cardW / 2, infoY, {
          align: 'center',
        });
        infoY += 5;
      }

      if (settings.showDivision) {
        doc.setTextColor(...themeColors.accent);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.8);
        doc.text(
          `${divisionText}${stats.kataTatami || stats.kumiteTatami ? ` · ${stats.kataTatami || stats.kumiteTatami}` : ''}`.slice(
            0,
            46,
          ),
          x + cardW / 2,
          infoY,
          { align: 'center' },
        );
        infoY += 4.5;
      }

      if (settings.showAgeWeight) {
        doc.setTextColor(100, 116, 139);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.text(
          `${athlete.gender} · ${age !== null ? `${age} yrs` : '—'} · ${athlete.weight} kg${
            settings.showPassCode ? ` · ${passCode}` : ''
          }`,
          x + cardW / 2,
          infoY,
          { align: 'center' },
        );
      }

      // Manual Access Areas row
      if (settings.showAccessZones && activeZones.length > 0) {
        const zoneBoxY = y + 93;
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.roundedRect(x + 5, zoneBoxY, cardW - 10, 12, 1.5, 1.5, 'FD');

        doc.setTextColor(71, 85, 105);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.5);
        doc.text('AUTHORIZED ACCESS AREAS', x + 7.5, zoneBoxY + 3.5);

        let zx = x + 7.5;
        activeZones.slice(0, 6).forEach((z) => {
          const badgeW = Math.min(24, Math.max(11, z.code.length * 2.5 + 6));
          if (zx + badgeW > x + cardW - 6) return;
          doc.setFillColor(...hexToRgb(z.color));
          doc.roundedRect(zx, zoneBoxY + 5.2, badgeW, 5, 1, 1, 'F');
          doc.setTextColor(255, 255, 255);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(6.2);
          doc.text(z.code, zx + badgeW / 2, zoneBoxY + 8.6, { align: 'center' });
          zx += badgeW + 1.8;
        });
      }

      // Signature Blanks Row (exact Certificate Studio style)
      if (settings.showSignatureBox && settings.signatories.length > 0) {
        drawPdfSignatureBlanks(
          doc,
          settings.signatories,
          x + 6,
          cardW - 12,
          y + 118,
          [15, 23, 42],
        );
      }
    } else {
      // Landscape Pass (92 x 62mm)
      const headerH = 11.5;
      doc.setFillColor(...themeColors.headerBg);
      doc.roundedRect(x, y, cardW, headerH, 2.5, 2.5, 'F');
      doc.rect(x, y + headerH - 3, cardW, 3, 'F');

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.text(settings.tournamentTitle.toUpperCase().slice(0, 32), x + 3.5, y + 5);
      doc.setTextColor(203, 213, 225);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.5);
      doc.text(settings.subtitle.slice(0, 34), x + 3.5, y + 8.8);

      doc.setFillColor(...themeColors.roleBg);
      doc.roundedRect(x + cardW - 22, y + 2.5, 18.5, 5.5, 1, 1, 'F');
      doc.setTextColor(...themeColors.roleText);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      doc.text(settings.defaultRole.toUpperCase().slice(0, 10), x + cardW - 12.75, y + 6.2, {
        align: 'center',
      });

      // Photo on Left
      const photoX = x + 3.5;
      const photoY = y + 14;
      const photoW = 20;
      const photoH = 25;
      if (photoUrl) {
        doc.addImage(photoUrl, 'JPEG', photoX, photoY, photoW, photoH);
      } else {
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(148, 163, 184);
        doc.roundedRect(photoX, photoY, photoW, photoH, 1.2, 1.2, 'FD');
        doc.setTextColor(148, 163, 184);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.5);
        doc.text(
          settings.photoMode === 'initials'
            ? athlete.name.slice(0, 2).toUpperCase()
            : 'PHOTO',
          photoX + photoW / 2,
          photoY + photoH / 2 + 1,
          { align: 'center' },
        );
      }

      // Check-In QR on Right
      if (settings.showQrCode) {
        const qrSize = 21;
        const qrX = x + cardW - qrSize - 3.5;
        doc.addImage(qrDataUrl, 'PNG', qrX, photoY, qrSize, qrSize);
        doc.setTextColor(71, 85, 105);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5);
        doc.text(passCode, qrX + qrSize / 2, photoY + qrSize + 2.8, { align: 'center' });
      }

      // Center Text Info
      const infoX = photoX + photoW + 3;
      const infoW = cardW - photoW - (settings.showQrCode ? 28 : 8) - 4;
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      const nameLines = doc.splitTextToSize(athlete.name, infoW) as string[];
      doc.text(nameLines.slice(0, 2), infoX, photoY + 4);
      let cy = photoY + (nameLines.length > 1 ? 11.5 : 8);

      if (settings.showDojo) {
        doc.setTextColor(71, 85, 105);
        doc.setFontSize(6.8);
        doc.text((athlete.dojo || 'Independent').slice(0, 26), infoX, cy);
        cy += 4;
      }
      if (settings.showDivision) {
        doc.setTextColor(...themeColors.accent);
        doc.setFontSize(6.2);
        doc.text(divisionText.slice(0, 28), infoX, cy);
        cy += 3.8;
      }
      if (settings.showAgeWeight) {
        doc.setTextColor(100, 116, 139);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.8);
        doc.text(`${athlete.gender} · ${age ?? '—'}y · ${athlete.weight}kg`, infoX, cy);
      }

      // Bottom left: Access Zones
      if (settings.showAccessZones && activeZones.length > 0) {
        let zx = x + 3.5;
        const zy = y + 43;
        activeZones.slice(0, 5).forEach((z) => {
          const bw = Math.min(13, Math.max(8, z.code.length * 2 + 4));
          doc.setFillColor(...hexToRgb(z.color));
          doc.roundedRect(zx, zy, bw, 4.2, 0.8, 0.8, 'F');
          doc.setTextColor(255, 255, 255);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(5.2);
          doc.text(z.code, zx + bw / 2, zy + 2.9, { align: 'center' });
          zx += bw + 1.2;
        });
      }

      // Bottom right / full: Signature Blanks
      if (settings.showSignatureBox && settings.signatories.length > 0) {
        drawPdfSignatureBlanks(
          doc,
          settings.signatories,
          x + 3.5,
          cardW - 7,
          y + 54,
          [15, 23, 42],
        );
      }
    }
  }

  const slug = (fileName || 'passes')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  doc.save(`kaai-id-passes-${slug || 'all'}.pdf`);
}

export async function generateStaffQrDataUrl(
  staff: StaffMember,
  tournamentTitle: string,
): Promise<string> {
  const passCode = getStaffPassCode(staff);
  const roleLabel = staff.role === 'referee' ? 'OFFICIAL REFEREE' : 'TOURNAMENT VOLUNTEER';
  const lines = [
    tournamentTitle.trim() || 'KAAI CHAMPIONSHIP',
    `ROLE: ${roleLabel}`,
    `NAME: ${staff.name}`,
    `ID: ${passCode}`,
    staff.designation ? `TITLE: ${staff.designation}` : null,
    staff.dojo ? `ORG: ${staff.dojo}` : null,
    staff.assignedMat ? `MAT: ${staff.assignedMat}` : null,
    staff.phone ? `PHONE: ${staff.phone}` : null,
  ].filter(Boolean);
  return await QRCode.toDataURL(lines.join('\n'), {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: 280,
    color: { dark: '#0F172A', light: '#FFFFFF' },
  });
}

function getStaffRolePalette(role: StaffMember['role']): {
  headerBg: Rgb;
  accent: Rgb;
  badgeBg: Rgb;
  badgeText: Rgb;
} {
  if (role === 'referee') {
    return {
      headerBg: [15, 23, 42], // Royal Navy
      accent: [185, 149, 77], // Championship Gold
      badgeBg: [212, 175, 55],
      badgeText: [15, 23, 42],
    };
  }
  return {
    headerBg: [69, 10, 10], // Deep Crimson
    accent: [200, 62, 53],
    badgeBg: [251, 191, 36],
    badgeText: [15, 23, 42],
  };
}

export async function downloadStaffIdCardsPdf(
  staffList: StaffMember[],
  settings: IdCardSettings,
  photos: Record<string, string>,
  fileName?: string,
): Promise<void> {
  if (staffList.length === 0) return;

  const isPortraitCard = settings.orientation === 'portrait';
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const cardW = isPortraitCard ? 90 : 92;
  const cardH = isPortraitCard ? 128 : 62;
  const cols = 2;
  const rows = isPortraitCard ? 2 : 4;
  const perPage = cols * rows;
  const gapX = 8;
  const gapY = isPortraitCard ? 12 : 9;
  const startX = (210 - (cardW * cols + gapX)) / 2;
  const startY = (297 - (cardH * rows + gapY * (rows - 1))) / 2;

  for (let idx = 0; idx < staffList.length; idx++) {
    const member = staffList[idx];
    const slot = idx % perPage;
    if (idx > 0 && slot === 0) {
      doc.addPage();
    }

    const col = slot % cols;
    const row = Math.floor(slot / cols);
    const x = startX + col * (cardW + gapX);
    const y = startY + row * (cardH + gapY);

    const palette = getStaffRolePalette(member.role);
    const roleLabel = member.role === 'referee' ? 'REFEREE' : 'VOLUNTEER';
    const passCode = getStaffPassCode(member);
    const photoUrl = photos[member.id];
    const qrDataUrl = await generateStaffQrDataUrl(member, settings.tournamentTitle);
    const activeZones = settings.accessAreas.filter((z) => z.enabled);

    // Light cut guide border
    doc.setDrawColor(180, 190, 205);
    doc.setLineWidth(0.25);
    doc.roundedRect(x, y, cardW, cardH, 3, 3, 'S');

    // Card background
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(x, y, cardW, cardH, 3, 3, 'F');

    if (isPortraitCard) {
      const headerH = 22.5;
      doc.setFillColor(...palette.headerBg);
      doc.roundedRect(x, y, cardW, headerH, 3, 3, 'F');
      doc.rect(x, y + headerH - 4, cardW, 4, 'F');

      // Lanyard slot
      doc.setFillColor(226, 232, 240);
      doc.roundedRect(x + cardW / 2 - 7, y + 2.2, 14, 2.2, 1, 1, 'F');

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.text(settings.tournamentTitle.toUpperCase().slice(0, 34), x + cardW / 2, y + 9.5, {
        align: 'center',
      });
      doc.setTextColor(203, 213, 225);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.4);
      doc.text(
        `${settings.subtitle} · ${settings.venueDates}`.slice(0, 48),
        x + cardW / 2,
        y + 13.8,
        { align: 'center' },
      );

      // Role banner strip
      doc.setFillColor(...palette.badgeBg);
      doc.roundedRect(x + 11, y + 16.2, cardW - 22, 5.4, 1, 1, 'F');
      doc.setTextColor(...palette.badgeText);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);
      doc.text(
        member.role === 'referee' ? 'OFFICIAL REFEREE' : 'TOURNAMENT VOLUNTEER',
        x + cardW / 2,
        y + 19.9,
        { align: 'center' },
      );

      // Photo Box (left) & QR (right)
      const topRowY = y + 26;
      const photoW = 32;
      const photoH = 38;
      const photoX = x + 6;

      if (photoUrl) {
        doc.addImage(photoUrl, 'JPEG', photoX, topRowY, photoW, photoH);
        doc.setDrawColor(...palette.accent);
        doc.setLineWidth(0.5);
        doc.roundedRect(photoX, topRowY, photoW, photoH, 1.5, 1.5, 'S');
      } else {
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(148, 163, 184);
        doc.setLineWidth(0.4);
        doc.roundedRect(photoX, topRowY, photoW, photoH, 1.5, 1.5, 'FD');
        doc.setTextColor(148, 163, 184);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(settings.photoMode === 'initials' ? 14 : 6.5);
        doc.text(
          settings.photoMode === 'initials' ? member.name.slice(0, 2).toUpperCase() : 'AFFIX PHOTO',
          photoX + photoW / 2,
          topRowY + photoH / 2 + 1.5,
          { align: 'center' },
        );
      }

      if (settings.showQrCode) {
        const qrSize = 35;
        const qrX = x + cardW - qrSize - 6;
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.35);
        doc.roundedRect(qrX - 1, topRowY, qrSize + 2, qrSize + 5.5, 1.5, 1.5, 'S');
        doc.addImage(qrDataUrl, 'PNG', qrX, topRowY + 0.8, qrSize, qrSize);
        doc.setTextColor(71, 85, 105);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.8);
        doc.text(`ID · ${passCode}`, qrX + qrSize / 2, topRowY + qrSize + 3.8, {
          align: 'center',
        });
      }

      // Name & Staff Details
      let infoY = y + 71;
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      const nameLines = doc.splitTextToSize(member.name.toUpperCase(), cardW - 12) as string[];
      doc.text(nameLines.slice(0, 2), x + cardW / 2, infoY, { align: 'center' });
      infoY += nameLines.length > 1 ? 10 : 6;

      doc.setTextColor(...palette.accent);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      const desig =
        member.designation ||
        (member.role === 'referee' ? 'Official Referee & Judge' : 'Event Operations Crew');
      doc.text(desig.slice(0, 40), x + cardW / 2, infoY, { align: 'center' });
      infoY += 5;

      if (member.dojo && settings.showDojo) {
        doc.setTextColor(71, 85, 105);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.8);
        doc.text(member.dojo.slice(0, 40), x + cardW / 2, infoY, { align: 'center' });
        infoY += 4.5;
      }

      const metaParts = [
        member.assignedMat ? `Station: ${member.assignedMat}` : null,
        settings.showPassCode ? passCode : null,
      ].filter(Boolean);
      if (metaParts.length > 0) {
        doc.setTextColor(100, 116, 139);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7);
        doc.text(metaParts.join(' · '), x + cardW / 2, infoY, { align: 'center' });
        infoY += 4;
      }

      if (member.phone) {
        doc.setTextColor(100, 116, 139);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        doc.text(member.phone.slice(0, 32), x + cardW / 2, infoY, { align: 'center' });
      }

      // Access Zones
      if (settings.showAccessZones && activeZones.length > 0) {
        const zoneBoxY = y + 95;
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(226, 232, 240);
        doc.setLineWidth(0.3);
        doc.roundedRect(x + 5, zoneBoxY, cardW - 10, 12, 1.5, 1.5, 'FD');

        doc.setTextColor(71, 85, 105);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.5);
        doc.text('AUTHORIZED ACCESS AREAS', x + 7.5, zoneBoxY + 3.5);

        let zx = x + 7.5;
        activeZones.slice(0, 6).forEach((z) => {
          const badgeW = Math.min(24, Math.max(11, z.code.length * 2.5 + 6));
          if (zx + badgeW > x + cardW - 6) return;
          doc.setFillColor(...hexToRgb(z.color));
          doc.roundedRect(zx, zoneBoxY + 5.2, badgeW, 5, 1, 1, 'F');
          doc.setTextColor(255, 255, 255);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(6.2);
          doc.text(z.code, zx + badgeW / 2, zoneBoxY + 8.6, { align: 'center' });
          zx += badgeW + 1.8;
        });
      }

      // Signature row
      if (settings.showSignatureBox && settings.signatories.length > 0) {
        drawPdfSignatureBlanks(
          doc,
          settings.signatories,
          x + 6,
          cardW - 12,
          y + 118,
          [15, 23, 42],
        );
      }
    } else {
      // Landscape Pass (92 x 62mm)
      const headerH = 11.5;
      doc.setFillColor(...palette.headerBg);
      doc.roundedRect(x, y, cardW, headerH, 2.5, 2.5, 'F');
      doc.rect(x, y + headerH - 3, cardW, 3, 'F');

      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.text(settings.tournamentTitle.toUpperCase().slice(0, 32), x + 3.5, y + 5);
      doc.setTextColor(203, 213, 225);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.5);
      doc.text(settings.subtitle.slice(0, 34), x + 3.5, y + 8.8);

      doc.setFillColor(...palette.badgeBg);
      doc.roundedRect(x + cardW - 23, y + 2.5, 19.5, 5.5, 1, 1, 'F');
      doc.setTextColor(...palette.badgeText);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.4);
      doc.text(roleLabel, x + cardW - 13.25, y + 6.2, { align: 'center' });

      // Photo left
      const photoX = x + 3.5;
      const photoY = y + 14;
      const photoW = 20;
      const photoH = 25;
      if (photoUrl) {
        doc.addImage(photoUrl, 'JPEG', photoX, photoY, photoW, photoH);
      } else {
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(148, 163, 184);
        doc.roundedRect(photoX, photoY, photoW, photoH, 1.2, 1.2, 'FD');
        doc.setTextColor(148, 163, 184);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.5);
        doc.text(
          settings.photoMode === 'initials' ? member.name.slice(0, 2).toUpperCase() : 'PHOTO',
          photoX + photoW / 2,
          photoY + photoH / 2 + 1,
          { align: 'center' },
        );
      }

      // QR right
      if (settings.showQrCode) {
        const qrSize = 21;
        const qrX = x + cardW - qrSize - 3.5;
        doc.addImage(qrDataUrl, 'PNG', qrX, photoY, qrSize, qrSize);
        doc.setTextColor(71, 85, 105);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5);
        doc.text(passCode, qrX + qrSize / 2, photoY + qrSize + 2.8, { align: 'center' });
      }

      // Center details
      const infoX = photoX + photoW + 3;
      const infoW = cardW - photoW - (settings.showQrCode ? 28 : 8) - 4;
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      const nameLines = doc.splitTextToSize(member.name, infoW) as string[];
      doc.text(nameLines.slice(0, 2), infoX, photoY + 4);
      let cy = photoY + (nameLines.length > 1 ? 11.5 : 8);

      doc.setTextColor(...palette.accent);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      const desig =
        member.designation || (member.role === 'referee' ? 'Official Referee' : 'Volunteer Crew');
      doc.text(desig.slice(0, 28), infoX, cy);
      cy += 4;

      if (member.dojo && settings.showDojo) {
        doc.setTextColor(71, 85, 105);
        doc.setFontSize(6.2);
        doc.text(member.dojo.slice(0, 28), infoX, cy);
        cy += 3.8;
      }

      const subParts = [member.assignedMat, member.phone].filter(Boolean);
      if (subParts.length > 0) {
        doc.setTextColor(100, 116, 139);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(5.6);
        doc.text(subParts.join(' · ').slice(0, 30), infoX, cy);
      }

      if (settings.showAccessZones && activeZones.length > 0) {
        let zx = x + 3.5;
        const zy = y + 43;
        activeZones.slice(0, 5).forEach((z) => {
          const bw = Math.min(13, Math.max(8, z.code.length * 2 + 4));
          doc.setFillColor(...hexToRgb(z.color));
          doc.roundedRect(zx, zy, bw, 4.2, 0.8, 0.8, 'F');
          doc.setTextColor(255, 255, 255);
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(5.2);
          doc.text(z.code, zx + bw / 2, zy + 2.9, { align: 'center' });
          zx += bw + 1.2;
        });
      }

      if (settings.showSignatureBox && settings.signatories.length > 0) {
        drawPdfSignatureBlanks(
          doc,
          settings.signatories,
          x + 3.5,
          cardW - 7,
          y + 54,
          [15, 23, 42],
        );
      }
    }
  }

  const slug = (fileName || 'staff-passes')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  doc.save(`kaai-staff-id-passes-${slug || 'all'}.pdf`);
}
