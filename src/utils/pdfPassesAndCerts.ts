import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import type { Athlete, TournamentState } from '../types';
import {
  buildOfflinePassQrText,
  computeAthleteProfileStats,
  getAthletePassCode,
  getAthleteProfileQrUrl,
  type MedalPlaceKey,
} from './athleteStats';
import { calcAge } from './tournament';
import {
  buildCertificateVerificationUrl,
  deriveCertificateSerial,
} from './certVerification';

export type CertificateMode = 'designed' | 'template';
export type CertificateTheme =
  | 'medal-adaptive'
  | 'navy-gold'
  | 'crimson-gold'
  | 'obsidian-gold';

export interface CertificateSignatory {
  id: string;
  roleTitle: string;
  printedName: string;
}

export type TemplateFieldKey =
  | 'tournamentTitle'
  | 'athleteName'
  | 'awardTitle'
  | 'divisionName'
  | 'dojo'
  | 'eventDate';

export interface TemplateFieldPlacement {
  enabled: boolean;
  xPct: number;
  yPct: number;
  fontSize: number;
  color: string;
  align: 'left' | 'center' | 'right';
  bold: boolean;
  uppercase: boolean;
}

export interface CertificateTemplateFields {
  tournamentTitle: TemplateFieldPlacement;
  athleteName: TemplateFieldPlacement;
  awardTitle: TemplateFieldPlacement;
  divisionName: TemplateFieldPlacement;
  dojo: TemplateFieldPlacement;
  eventDate: TemplateFieldPlacement;
  signatures: {
    enabled: boolean;
    yPct: number;
    color: string;
  };
}

export type CertificateCategory = 'winner' | 'referee' | 'volunteer';

export interface CertificateStaffProfile {
  headline: string;
  subtitle: string;
  ribbonTitle: string;
  citationText: string;
  serviceHighlight: string;
  sealLabel: string;
  theme: CertificateTheme;
  showDojoOnCert: boolean;
  showDateOnCert: boolean;
  showSealOnCert: boolean;
  signatories: CertificateSignatory[];
  templateFields: CertificateTemplateFields;
}

export interface CertificateSettings {
  mode: CertificateMode;
  theme: CertificateTheme;
  tournamentTitle: string;
  subtitle: string;
  organizer: string;
  eventDate: string;
  showDateOnCert: boolean;
  showDojoOnCert: boolean;
  showSealOnCert: boolean;
  showVerificationQr: boolean;
  signatories: CertificateSignatory[];
  templateFileName: string | null;
  templateFields: CertificateTemplateFields;
  staffProfiles: {
    referee: CertificateStaffProfile;
    volunteer: CertificateStaffProfile;
  };
}

export const SIGNATORY_PRESETS: string[] = [
  'Chief Referee',
  'Tournament Director',
  'Federation President',
  'Organizing Secretary',
  'Chief Instructor / Sensei',
  'Technical Director',
  'Guest of Honour',
];

const CERT_SETTINGS_STORAGE_KEY = 'kaai_certificate_settings_v1';
const CERT_TEMPLATE_IMG_STORAGE_KEY = 'kaai_certificate_template_img_v1';

export function getDefaultTemplateFields(): CertificateTemplateFields {
  return {
    tournamentTitle: {
      enabled: false,
      xPct: 50,
      yPct: 18,
      fontSize: 16,
      color: '#0F172A',
      align: 'center',
      bold: true,
      uppercase: true,
    },
    athleteName: {
      enabled: true,
      xPct: 50,
      yPct: 48,
      fontSize: 28,
      color: '#0F172A',
      align: 'center',
      bold: true,
      uppercase: true,
    },
    awardTitle: {
      enabled: true,
      xPct: 50,
      yPct: 58,
      fontSize: 14,
      color: '#B45309',
      align: 'center',
      bold: true,
      uppercase: true,
    },
    divisionName: {
      enabled: true,
      xPct: 50,
      yPct: 66,
      fontSize: 13,
      color: '#1E293B',
      align: 'center',
      bold: true,
      uppercase: false,
    },
    dojo: {
      enabled: true,
      xPct: 50,
      yPct: 73,
      fontSize: 11,
      color: '#475569',
      align: 'center',
      bold: false,
      uppercase: false,
    },
    eventDate: {
      enabled: true,
      xPct: 50,
      yPct: 80,
      fontSize: 10,
      color: '#64748B',
      align: 'center',
      bold: false,
      uppercase: false,
    },
    signatures: {
      enabled: false,
      yPct: 88,
      color: '#0F172A',
    },
  };
}

export function getDefaultStaffProfile(role: 'referee' | 'volunteer'): CertificateStaffProfile {
  const defaultFields = getDefaultTemplateFields();
  if (role === 'referee') {
    return {
      headline: 'CERTIFICATE OF APPRECIATION',
      subtitle: 'Official Technical & Officiating Recognition',
      ribbonTitle: 'OFFICIAL REFEREE  ·  CHAMPIONSHIP SERVICE',
      citationText:
        'in sincere recognition of their valued officiating, fairness, and integrity on the tatami during',
      serviceHighlight: 'Officiating Panel · Referee & Judge Corps',
      sealLabel: 'REF',
      theme: 'navy-gold',
      showDojoOnCert: true,
      showDateOnCert: true,
      showSealOnCert: true,
      signatories: [
        { id: 'ref-sig-1', roleTitle: 'Chief Referee', printedName: '' },
        { id: 'ref-sig-2', roleTitle: 'Tournament Director', printedName: '' },
      ],
      templateFields: {
        ...defaultFields,
        awardTitle: { ...defaultFields.awardTitle, color: '#1E3A8A' },
      },
    };
  }
  return {
    headline: 'CERTIFICATE OF APPRECIATION',
    subtitle: 'Official Championship Service & Support Recognition',
    ribbonTitle: 'TOURNAMENT VOLUNTEER  ·  DEDICATED SERVICE',
    citationText:
      'in grateful recognition of their dedicated time, commitment, and support throughout',
    serviceHighlight: 'Tournament Operations & Event Support',
    sealLabel: 'VOL',
    theme: 'crimson-gold',
    showDojoOnCert: true,
    showDateOnCert: true,
    showSealOnCert: true,
    signatories: [
      { id: 'vol-sig-1', roleTitle: 'Organizing Secretary', printedName: '' },
      { id: 'vol-sig-2', roleTitle: 'Tournament Director', printedName: '' },
    ],
    templateFields: {
      ...defaultFields,
      awardTitle: { ...defaultFields.awardTitle, color: '#7F1D1D' },
    },
  };
}

export function resolveStaffProfile(
  settings: CertificateSettings,
  role: 'referee' | 'volunteer',
): CertificateStaffProfile {
  const defaults = getDefaultStaffProfile(role);
  const raw = settings.staffProfiles?.[role];
  if (!raw) return defaults;
  return {
    headline: raw.headline ?? defaults.headline,
    subtitle: raw.subtitle ?? defaults.subtitle,
    ribbonTitle: raw.ribbonTitle ?? defaults.ribbonTitle,
    citationText: raw.citationText ?? defaults.citationText,
    serviceHighlight: raw.serviceHighlight ?? defaults.serviceHighlight,
    sealLabel: raw.sealLabel ?? defaults.sealLabel,
    theme:
      raw.theme === 'navy-gold' ||
      raw.theme === 'crimson-gold' ||
      raw.theme === 'obsidian-gold' ||
      raw.theme === 'medal-adaptive'
        ? raw.theme
        : defaults.theme,
    showDojoOnCert:
      typeof raw.showDojoOnCert === 'boolean' ? raw.showDojoOnCert : defaults.showDojoOnCert,
    showDateOnCert:
      typeof raw.showDateOnCert === 'boolean' ? raw.showDateOnCert : defaults.showDateOnCert,
    showSealOnCert:
      typeof raw.showSealOnCert === 'boolean' ? raw.showSealOnCert : defaults.showSealOnCert,
    signatories: Array.isArray(raw.signatories)
      ? raw.signatories
          .filter((s) => s && typeof s.roleTitle === 'string')
          .slice(0, 4)
          .map((s, idx) => ({
            id: s.id || `${role}-sig-${idx + 1}`,
            roleTitle: s.roleTitle,
            printedName: typeof s.printedName === 'string' ? s.printedName : '',
          }))
      : defaults.signatories,
    templateFields: {
      tournamentTitle: { ...defaults.templateFields.tournamentTitle, ...raw.templateFields?.tournamentTitle },
      athleteName: { ...defaults.templateFields.athleteName, ...raw.templateFields?.athleteName },
      awardTitle: { ...defaults.templateFields.awardTitle, ...raw.templateFields?.awardTitle },
      divisionName: { ...defaults.templateFields.divisionName, ...raw.templateFields?.divisionName },
      dojo: { ...defaults.templateFields.dojo, ...raw.templateFields?.dojo },
      eventDate: { ...defaults.templateFields.eventDate, ...raw.templateFields?.eventDate },
      signatures: { ...defaults.templateFields.signatures, ...raw.templateFields?.signatures },
    },
  };
}

export function getDefaultCertificateSettings(): CertificateSettings {
  const today = new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  return {
    mode: 'designed',
    theme: 'medal-adaptive',
    tournamentTitle: 'KAAI OPEN KARATE CHAMPIONSHIP',
    subtitle: 'Official Championship Merit & Podium Award',
    organizer: 'Karate Association & Tournament Committee',
    eventDate: today,
    showDateOnCert: true,
    showDojoOnCert: true,
    showSealOnCert: true,
    showVerificationQr: true,
    signatories: [
      { id: 'sig-1', roleTitle: 'Chief Referee', printedName: '' },
      { id: 'sig-2', roleTitle: 'Tournament Director', printedName: '' },
    ],
    templateFileName: null,
    templateFields: getDefaultTemplateFields(),
    staffProfiles: {
      referee: getDefaultStaffProfile('referee'),
      volunteer: getDefaultStaffProfile('volunteer'),
    },
  };
}

export function loadCertificateTemplateImage(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(CERT_TEMPLATE_IMG_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function saveCertificateTemplateImage(dataUrl: string | null): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (!dataUrl) {
      window.localStorage.removeItem(CERT_TEMPLATE_IMG_STORAGE_KEY);
    } else {
      window.localStorage.setItem(CERT_TEMPLATE_IMG_STORAGE_KEY, dataUrl);
    }
    return true;
  } catch {
    return false;
  }
}

export function loadCertificateSettings(): CertificateSettings {
  const defaults = getDefaultCertificateSettings();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(CERT_SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<CertificateSettings> & {
      chiefReferee?: string;
      directorName?: string;
    };

    let signatories = defaults.signatories;
    if (Array.isArray(parsed.signatories)) {
      signatories = parsed.signatories
        .filter((s) => s && typeof s.roleTitle === 'string')
        .slice(0, 4)
        .map((s, idx) => ({
          id: s.id || `sig-${idx + 1}`,
          roleTitle: s.roleTitle,
          printedName: typeof s.printedName === 'string' ? s.printedName : '',
        }));
    } else if (parsed.chiefReferee || parsed.directorName) {
      // Migrate legacy settings cleanly without auto-filling placeholder names
      signatories = [
        {
          id: 'sig-1',
          roleTitle: 'Chief Referee',
          printedName:
            parsed.chiefReferee && parsed.chiefReferee !== 'Chief Referee'
              ? parsed.chiefReferee
              : '',
        },
        {
          id: 'sig-2',
          roleTitle: 'Tournament Director',
          printedName:
            parsed.directorName && parsed.directorName !== 'Tournament Director'
              ? parsed.directorName
              : '',
        },
      ];
    }

    const defaultFields = getDefaultTemplateFields();
    const rawFields = parsed.templateFields as Partial<CertificateTemplateFields> | undefined;

    const baseSettings: CertificateSettings = {
      mode: parsed.mode === 'template' ? 'template' : 'designed',
      theme:
        parsed.theme === 'navy-gold' ||
        parsed.theme === 'crimson-gold' ||
        parsed.theme === 'obsidian-gold' ||
        parsed.theme === 'medal-adaptive'
          ? parsed.theme
          : defaults.theme,
      tournamentTitle: parsed.tournamentTitle || defaults.tournamentTitle,
      subtitle: parsed.subtitle || defaults.subtitle,
      organizer: parsed.organizer || defaults.organizer,
      eventDate: parsed.eventDate || defaults.eventDate,
      showDateOnCert:
        typeof parsed.showDateOnCert === 'boolean'
          ? parsed.showDateOnCert
          : defaults.showDateOnCert,
      showDojoOnCert:
        typeof parsed.showDojoOnCert === 'boolean'
          ? parsed.showDojoOnCert
          : defaults.showDojoOnCert,
      showSealOnCert:
        typeof parsed.showSealOnCert === 'boolean'
          ? parsed.showSealOnCert
          : defaults.showSealOnCert,
      showVerificationQr:
        typeof parsed.showVerificationQr === 'boolean'
          ? parsed.showVerificationQr
          : defaults.showVerificationQr,
      signatories,
      templateFileName:
        typeof parsed.templateFileName === 'string' ? parsed.templateFileName : null,
      templateFields: {
        tournamentTitle: { ...defaultFields.tournamentTitle, ...rawFields?.tournamentTitle },
        athleteName: { ...defaultFields.athleteName, ...rawFields?.athleteName },
        awardTitle: { ...defaultFields.awardTitle, ...rawFields?.awardTitle },
        divisionName: { ...defaultFields.divisionName, ...rawFields?.divisionName },
        dojo: { ...defaultFields.dojo, ...rawFields?.dojo },
        eventDate: { ...defaultFields.eventDate, ...rawFields?.eventDate },
        signatures: { ...defaultFields.signatures, ...rawFields?.signatures },
      },
      staffProfiles: defaults.staffProfiles,
    };
    const mergedForStaff: CertificateSettings = {
      ...baseSettings,
      staffProfiles: {
        referee: (parsed.staffProfiles?.referee ?? defaults.staffProfiles.referee) as CertificateStaffProfile,
        volunteer: (parsed.staffProfiles?.volunteer ?? defaults.staffProfiles.volunteer) as CertificateStaffProfile,
      },
    };
    return {
      ...baseSettings,
      staffProfiles: {
        referee: resolveStaffProfile(mergedForStaff, 'referee'),
        volunteer: resolveStaffProfile(mergedForStaff, 'volunteer'),
      },
    };
  } catch {
    return defaults;
  }
}

export function saveCertificateSettings(settings: CertificateSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CERT_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export async function processCertificateTemplateFile(
  file: File,
): Promise<{ dataUrl: string; fileName: string }> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read template image file.'));
    reader.readAsDataURL(file);
  });

  // Normalize image via canvas to guarantee clean JPEG/PNG format for jsPDF & keep storage compact
  return await new Promise<{ dataUrl: string; fileName: string }>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxW = 2100;
      const scale = img.width > maxW ? maxW / img.width : 1;
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Could not process certificate template image.'));
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      let outUrl = canvas.toDataURL('image/jpeg', 0.9);
      if (outUrl.length > 2_400_000) {
        outUrl = canvas.toDataURL('image/jpeg', 0.78);
      }
      resolve({ dataUrl: outUrl, fileName: file.name });
    };
    img.onerror = () => reject(new Error('Unsupported template image. Please upload PNG, JPG, WebP, or SVG.'));
    img.src = rawDataUrl;
  });
}

export interface CertificateRecipient {
  athleteName: string;
  dojo: string;
  divisionName: string;
  discipline: 'kata' | 'kumite';
  placeKey: MedalPlaceKey;
  placeLabel: string;
  tatami?: string | null;
  serialNumber?: string;
  recipientType?: CertificateCategory;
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

function getPlaceVisuals(
  placeKey: MedalPlaceKey,
  theme: CertificateTheme,
): {
  title: string;
  badgeText: string;
  primaryRgb: Rgb;
  accentRgb: Rgb;
  darkAccentRgb: Rgb;
  ribbonRgb: Rgb;
  ribbonFoldRgb: Rgb;
} {
  const medalInfo = (() => {
    switch (placeKey) {
      case 'gold':
        return {
          title: 'FIRST PLACE  ·  GOLD MEDAL',
          badgeText: '1ST',
          medalAccent: [201, 151, 26] as Rgb,
          medalDark: [133, 91, 11] as Rgb,
          ribbonFold: [110, 74, 8] as Rgb,
        };
      case 'silver':
        return {
          title: 'SECOND PLACE  ·  SILVER MEDAL',
          badgeText: '2ND',
          medalAccent: [100, 116, 139] as Rgb,
          medalDark: [51, 65, 85] as Rgb,
          ribbonFold: [38, 49, 64] as Rgb,
        };
      case 'bronze':
        return {
          title: 'THIRD PLACE  ·  BRONZE MEDAL',
          badgeText: '3RD',
          medalAccent: [180, 95, 32] as Rgb,
          medalDark: [120, 56, 16] as Rgb,
          ribbonFold: [92, 42, 12] as Rgb,
        };
      default:
        return {
          title: 'FOURTH PLACE  ·  CERTIFICATE OF MERIT',
          badgeText: '4TH',
          medalAccent: [37, 99, 235] as Rgb,
          medalDark: [30, 64, 175] as Rgb,
          ribbonFold: [23, 49, 136] as Rgb,
        };
    }
  })();

  if (theme === 'crimson-gold') {
    return {
      title: medalInfo.title,
      badgeText: medalInfo.badgeText,
      primaryRgb: [69, 10, 10],
      accentRgb: [198, 146, 28],
      darkAccentRgb: [127, 29, 29],
      ribbonRgb: medalInfo.medalAccent,
      ribbonFoldRgb: medalInfo.ribbonFold,
    };
  }
  if (theme === 'obsidian-gold') {
    return {
      title: medalInfo.title,
      badgeText: medalInfo.badgeText,
      primaryRgb: [24, 24, 27],
      accentRgb: [202, 154, 34],
      darkAccentRgb: [82, 82, 91],
      ribbonRgb: medalInfo.medalAccent,
      ribbonFoldRgb: medalInfo.ribbonFold,
    };
  }
  if (theme === 'navy-gold') {
    return {
      title: medalInfo.title,
      badgeText: medalInfo.badgeText,
      primaryRgb: [15, 23, 42],
      accentRgb: [201, 151, 26],
      darkAccentRgb: [30, 58, 138],
      ribbonRgb: medalInfo.medalAccent,
      ribbonFoldRgb: medalInfo.ribbonFold,
    };
  }

  // medal-adaptive
  return {
    title: medalInfo.title,
    badgeText: medalInfo.badgeText,
    primaryRgb: [15, 23, 42],
    accentRgb: medalInfo.medalAccent,
    darkAccentRgb: medalInfo.medalDark,
    ribbonRgb: medalInfo.medalAccent,
    ribbonFoldRgb: medalInfo.ribbonFold,
  };
}

function drawCornerOrnament(
  doc: jsPDF,
  cornerX: number,
  cornerY: number,
  dirX: 1 | -1,
  dirY: 1 | -1,
  primaryRgb: Rgb,
  accentRgb: Rgb,
): void {
  // Outer heavy L-corner bracket
  doc.setDrawColor(...primaryRgb);
  doc.setLineWidth(1.2);
  doc.line(cornerX, cornerY, cornerX + dirX * 16, cornerY);
  doc.line(cornerX, cornerY, cornerX, cornerY + dirY * 16);

  // Inner metallic L-corner filigree
  const inX = cornerX + dirX * 3.2;
  const inY = cornerY + dirY * 3.2;
  doc.setDrawColor(...accentRgb);
  doc.setLineWidth(0.75);
  doc.line(inX, inY, inX + dirX * 10, inY);
  doc.line(inX, inY, inX, inY + dirY * 10);

  // Small miter diamond
  doc.setFillColor(...accentRgb);
  const dX = cornerX + dirX * 5.2;
  const dY = cornerY + dirY * 5.2;
  const r = 1.4;
  doc.triangle(dX, dY - r, dX + r, dY, dX, dY + r, 'F');
  doc.triangle(dX, dY - r, dX - r, dY, dX, dY + r, 'F');
}

function drawScallopedSeal(
  doc: jsPDF,
  cx: number,
  cy: number,
  radius: number,
  accentRgb: Rgb,
  darkAccentRgb: Rgb,
  badgeText: string,
): void {
  // Subtle ribbon tails under seal
  doc.setFillColor(...darkAccentRgb);
  doc.triangle(cx - 5.5, cy + radius - 2, cx - 8.5, cy + radius + 8.5, cx - 2, cy + radius + 4.5, 'F');
  doc.triangle(cx + 5.5, cy + radius - 2, cx + 8.5, cy + radius + 8.5, cx + 2, cy + radius + 4.5, 'F');

  // 16-point starburst serrated outer seal ring
  const points = 32;
  doc.setFillColor(...accentRgb);
  for (let i = 0; i < points; i++) {
    const a1 = (i * 2 * Math.PI) / points;
    const a2 = ((i + 1) * 2 * Math.PI) / points;
    const aMid = (a1 + a2) / 2;
    const rOuter = radius + 1.5;
    const rInner = radius - 0.6;
    doc.triangle(
      cx + Math.cos(a1) * rInner,
      cy + Math.sin(a1) * rInner,
      cx + Math.cos(aMid) * rOuter,
      cy + Math.sin(aMid) * rOuter,
      cx + Math.cos(a2) * rInner,
      cy + Math.sin(a2) * rInner,
      'F',
    );
  }
  doc.circle(cx, cy, radius - 0.5, 'F');

  // Inner concentric foil rings
  doc.setDrawColor(255, 251, 235);
  doc.setLineWidth(0.6);
  doc.circle(cx, cy, radius - 2.2, 'S');
  doc.setLineWidth(0.25);
  doc.circle(cx, cy, radius - 3.6, 'S');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(radius >= 11 ? 10.5 : 8.5);
  doc.text(badgeText, cx, cy + 1.2, { align: 'center' });
  doc.setFontSize(radius >= 11 ? 5 : 4.2);
  doc.text('OFFICIAL', cx, cy + 5.2, { align: 'center' });
}

function drawSignatureRow(
  doc: jsPDF,
  signatories: CertificateSignatory[],
  lineY: number,
  lineColor: Rgb,
  textColor: Rgb,
  centerGapForSeal: boolean,
): void {
  if (signatories.length === 0) return;

  const W = 297;
  const usableLeft = 28;
  const usableRight = W - 28;
  const usableW = usableRight - usableLeft;

  const positions: Array<{ cx: number; lineW: number }> = [];

  if (signatories.length === 1) {
    if (centerGapForSeal) {
      positions.push({ cx: 205, lineW: 68 });
    } else {
      positions.push({ cx: W / 2, lineW: 72 });
    }
  } else if (signatories.length === 2) {
    if (centerGapForSeal) {
      positions.push({ cx: 68, lineW: 62 });
      positions.push({ cx: W - 68, lineW: 62 });
    } else {
      positions.push({ cx: 88, lineW: 66 });
      positions.push({ cx: W - 88, lineW: 66 });
    }
  } else {
    const count = Math.min(4, signatories.length);
    const step = usableW / count;
    const lineW = count === 3 ? 58 : 48;
    for (let i = 0; i < count; i++) {
      positions.push({
        cx: usableLeft + step * (i + 0.5),
        lineW,
      });
    }
  }

  positions.forEach((pos, idx) => {
    const sig = signatories[idx];
    if (!sig) return;

    // Clean blank area above lineY reserved intentionally for handwritten / stamped signature
    doc.setDrawColor(...lineColor);
    doc.setLineWidth(0.45);
    doc.line(pos.cx - pos.lineW / 2, lineY, pos.cx + pos.lineW / 2, lineY);

    const role = sig.roleTitle.trim() || 'Official Signatory';
    const printed = sig.printedName.trim();

    if (printed) {
      doc.setTextColor(...textColor);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.text(printed, pos.cx, lineY + 5.2, { align: 'center' });

      doc.setTextColor(100, 116, 139);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.text(role, pos.cx, lineY + 9.6, { align: 'center' });
    } else {
      doc.setTextColor(...textColor);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.text(role, pos.cx, lineY + 5.2, { align: 'center' });

      doc.setTextColor(148, 163, 184);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.text('Signature', pos.cx, lineY + 9.4, { align: 'center' });
    }
  });
}

function getStaffVisuals(
  profile: CertificateStaffProfile,
): {
  title: string;
  badgeText: string;
  primaryRgb: Rgb;
  accentRgb: Rgb;
  darkAccentRgb: Rgb;
  ribbonRgb: Rgb;
  ribbonFoldRgb: Rgb;
} {
  const badgeText = (profile.sealLabel.trim() || 'OFFICIAL').slice(0, 6).toUpperCase();
  const title = profile.ribbonTitle.trim().toUpperCase() || 'CERTIFICATE OF APPRECIATION';
  if (profile.theme === 'crimson-gold') {
    return {
      title,
      badgeText,
      primaryRgb: [69, 10, 10],
      accentRgb: [198, 146, 28],
      darkAccentRgb: [127, 29, 29],
      ribbonRgb: [127, 29, 29],
      ribbonFoldRgb: [69, 10, 10],
    };
  }
  if (profile.theme === 'obsidian-gold') {
    return {
      title,
      badgeText,
      primaryRgb: [24, 24, 27],
      accentRgb: [202, 154, 34],
      darkAccentRgb: [82, 82, 91],
      ribbonRgb: [39, 39, 42],
      ribbonFoldRgb: [24, 24, 27],
    };
  }
  // navy-gold or medal-adaptive -> dignified navy & gold ceremonial look (no placement colors)
  return {
    title,
    badgeText,
    primaryRgb: [15, 23, 42],
    accentRgb: [201, 151, 26],
    darkAccentRgb: [30, 58, 138],
    ribbonRgb: [30, 58, 138],
    ribbonFoldRgb: [15, 23, 42],
  };
}

function drawDesignedCertificatePage(
  doc: jsPDF,
  recipient: CertificateRecipient,
  settings: CertificateSettings,
): void {
  const W = 297;
  const H = 210;
  const isStaff = recipient.recipientType === 'referee' || recipient.recipientType === 'volunteer';
  const staffProfile = isStaff
    ? resolveStaffProfile(settings, recipient.recipientType as 'referee' | 'volunteer')
    : null;
  const visuals = staffProfile
    ? getStaffVisuals(staffProfile)
    : getPlaceVisuals(recipient.placeKey, settings.theme);

  const showDojo = staffProfile ? staffProfile.showDojoOnCert : settings.showDojoOnCert;
  const showDate = staffProfile ? staffProfile.showDateOnCert : settings.showDateOnCert;
  const showSeal = staffProfile ? staffProfile.showSealOnCert : settings.showSealOnCert;
  const activeSignatories = (staffProfile ? staffProfile.signatories : settings.signatories).slice(0, 4);

  // 1. Warm ivory parchment canvas
  doc.setFillColor(252, 250, 244);
  doc.rect(0, 0, W, H, 'F');

  // Crisp inner lighter panel
  doc.setFillColor(255, 254, 250);
  doc.rect(14, 14, W - 28, H - 28, 'F');

  // Subtle geometric diamond watermark lattice in center background
  doc.setDrawColor(244, 239, 226);
  doc.setLineWidth(0.25);
  for (let gx = 44; gx <= W - 44; gx += 30) {
    doc.line(gx, 48, gx + 14, 62);
    doc.line(gx + 14, 62, gx, 76);
    doc.line(gx, 128, gx + 14, 142);
    doc.line(gx + 14, 142, gx, 156);
  }

  // 2. Triple ceremonial borders + ornate corners
  doc.setDrawColor(...visuals.primaryRgb);
  doc.setLineWidth(1.7);
  doc.rect(8, 8, W - 16, H - 16);

  doc.setDrawColor(...visuals.accentRgb);
  doc.setLineWidth(0.95);
  doc.rect(11.5, 11.5, W - 23, H - 23);

  doc.setDrawColor(214, 206, 188);
  doc.setLineWidth(0.3);
  doc.rect(14, 14, W - 28, H - 28);

  drawCornerOrnament(doc, 16, 16, 1, 1, visuals.primaryRgb, visuals.accentRgb);
  drawCornerOrnament(doc, W - 16, 16, -1, 1, visuals.primaryRgb, visuals.accentRgb);
  drawCornerOrnament(doc, 16, H - 16, 1, -1, visuals.primaryRgb, visuals.accentRgb);
  drawCornerOrnament(doc, W - 16, H - 16, -1, -1, visuals.primaryRgb, visuals.accentRgb);

  // 3. Top Federation Crest & Flanking Rules
  const crestY = 24;
  doc.setDrawColor(...visuals.accentRgb);
  doc.setLineWidth(0.5);
  doc.line(W / 2 - 84, crestY, W / 2 - 12, crestY);
  doc.line(W / 2 + 12, crestY, W / 2 + 84, crestY);
  doc.setLineWidth(0.22);
  doc.line(W / 2 - 70, crestY + 1.5, W / 2 - 12, crestY + 1.5);
  doc.line(W / 2 + 12, crestY + 1.5, W / 2 + 70, crestY + 1.5);

  // Central crest medallion
  doc.setFillColor(...visuals.primaryRgb);
  doc.circle(W / 2, crestY, 6.4, 'F');
  doc.setDrawColor(...visuals.accentRgb);
  doc.setLineWidth(0.65);
  doc.circle(W / 2, crestY, 5.2, 'S');
  doc.setFillColor(...visuals.accentRgb);
  doc.triangle(W / 2, crestY - 3.2, W / 2 + 2.8, crestY, W / 2, crestY + 3.2, 'F');
  doc.triangle(W / 2, crestY - 3.2, W / 2 - 2.8, crestY, W / 2, crestY + 3.2, 'F');

  // Organizer / Association
  doc.setTextColor(...visuals.darkAccentRgb);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.text(settings.organizer.toUpperCase(), W / 2, 35.5, { align: 'center' });

  // Tournament Title
  doc.setTextColor(...visuals.primaryRgb);
  doc.setFont('helvetica', 'bold');
  const titleUpper = settings.tournamentTitle.toUpperCase();
  doc.setFontSize(titleUpper.length > 36 ? 14 : 17);
  doc.text(titleUpper, W / 2, 43.2, { align: 'center' });

  // Fine gold separator under header
  doc.setDrawColor(...visuals.accentRgb);
  doc.setLineWidth(0.45);
  doc.line(W / 2 - 52, 46.8, W / 2 + 52, 46.8);

  // 4. Ceremonial Headline
  doc.setTextColor(...visuals.primaryRgb);
  doc.setFont('times', 'bold');
  const headlineText = (
    staffProfile ? staffProfile.headline : 'CERTIFICATE OF ACHIEVEMENT'
  ).toUpperCase();
  doc.setFontSize(headlineText.length > 28 ? 22 : 26);
  doc.text(headlineText, W / 2, 58.5, { align: 'center' });

  doc.setTextColor(100, 116, 139);
  doc.setFont('times', 'italic');
  doc.setFontSize(11.5);
  doc.text(
    staffProfile ? staffProfile.subtitle : settings.subtitle,
    W / 2,
    65.5,
    { align: 'center' },
  );

  // 5. Ribbon Placement / Recognition Banner
  const ribW = visuals.title.length > 34 ? 148 : 126;
  const ribH = 10.5;
  const ribX = W / 2 - ribW / 2;
  const ribY = 71;

  // Ribbon side tails
  doc.setFillColor(...visuals.ribbonFoldRgb);
  doc.triangle(ribX - 6, ribY + 2, ribX, ribY + 2, ribX, ribY + ribH + 1.5, 'F');
  doc.triangle(
    ribX + ribW + 6,
    ribY + 2,
    ribX + ribW,
    ribY + 2,
    ribX + ribW,
    ribY + ribH + 1.5,
    'F',
  );

  doc.setFillColor(...visuals.ribbonRgb);
  doc.roundedRect(ribX, ribY, ribW, ribH, 1.5, 1.5, 'F');
  doc.setDrawColor(255, 251, 235);
  doc.setLineWidth(0.35);
  doc.roundedRect(ribX + 1.2, ribY + 1.2, ribW - 2.4, ribH - 2.4, 1, 1, 'S');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(visuals.title.length > 38 ? 9 : 10.5);
  doc.text(visuals.title, W / 2, ribY + 6.9, { align: 'center' });

  // 6. Recipient Name & Citation
  doc.setTextColor(100, 116, 139);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.text('THIS CERTIFICATE IS PROUDLY PRESENTED TO', W / 2, 92, { align: 'center' });

  doc.setTextColor(...visuals.primaryRgb);
  doc.setFont('times', 'bold');
  const cleanName = recipient.athleteName.trim() || (staffProfile ? 'Recipient Name' : 'Athlete Name');
  const nameSize = cleanName.length > 28 ? 22 : cleanName.length > 21 ? 26 : 31;
  doc.setFontSize(nameSize);
  doc.text(cleanName, W / 2, 106.5, { align: 'center' });

  // Elegant underline with center jewel
  doc.setDrawColor(...visuals.accentRgb);
  doc.setLineWidth(0.75);
  doc.line(W / 2 - 80, 111, W / 2 - 4, 111);
  doc.line(W / 2 + 4, 111, W / 2 + 80, 111);
  doc.setFillColor(...visuals.accentRgb);
  doc.triangle(W / 2, 109.4, W / 2 + 1.6, 111, W / 2, 112.6, 'F');
  doc.triangle(W / 2, 109.4, W / 2 - 1.6, 111, W / 2, 112.6, 'F');

  let cursorY = 120;
  if (showDojo) {
    doc.setTextColor(71, 85, 105);
    doc.setFont('times', 'italic');
    doc.setFontSize(12);
    const dojoText = staffProfile
      ? `Affiliated with  ${recipient.dojo || settings.organizer || 'Organizing Committee'}`
      : `Representing  ${recipient.dojo || 'Independent'}`;
    doc.text(dojoText, W / 2, cursorY, { align: 'center' });
    cursorY += 10;
  } else {
    cursorY += 3;
  }

  if (staffProfile) {
    doc.setTextColor(71, 85, 105);
    doc.setFont('times', 'normal');
    doc.setFontSize(11.5);
    const wrappedCitation = (doc.splitTextToSize(
      staffProfile.citationText.trim() ||
        'in sincere recognition of their valued service and dedication during',
      215,
    ) as string[]).slice(0, 2);
    doc.text(wrappedCitation, W / 2, cursorY, { align: 'center' });
    const citationStep = wrappedCitation.length > 1 ? 13.5 : 8.5;

    doc.setTextColor(...visuals.darkAccentRgb);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    const highlightLine =
      staffProfile.serviceHighlight.trim() ||
      recipient.divisionName ||
      settings.tournamentTitle;
    doc.text(highlightLine, W / 2, cursorY + citationStep, { align: 'center' });

    const metaParts: string[] = [];
    if (showDate && settings.eventDate.trim()) {
      metaParts.push(settings.eventDate.trim());
    }
    if (metaParts.length > 0) {
      doc.setTextColor(100, 116, 139);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.8);
      doc.text(metaParts.join('   ·   '), W / 2, cursorY + citationStep + 7.5, {
        align: 'center',
      });
    }
  } else {
    doc.setTextColor(71, 85, 105);
    doc.setFont('times', 'normal');
    doc.setFontSize(11.5);
    doc.text(
      `for exemplary martial spirit, discipline, and achieving ${recipient.placeLabel} in`,
      W / 2,
      cursorY,
      { align: 'center' },
    );

    const discLabel = recipient.discipline === 'kata' ? 'Kata' : 'Kumite';
    doc.setTextColor(...visuals.darkAccentRgb);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text(`${recipient.divisionName}  ·  ${discLabel}`, W / 2, cursorY + 9, {
      align: 'center',
    });

    // Optional Date + Tatami metadata line
    const metaParts: string[] = [];
    if (recipient.tatami) metaParts.push(recipient.tatami);
    if (showDate && settings.eventDate.trim()) {
      metaParts.push(settings.eventDate.trim());
    }
    if (metaParts.length > 0) {
      doc.setTextColor(100, 116, 139);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.8);
      doc.text(metaParts.join('   ·   '), W / 2, cursorY + 16.5, { align: 'center' });
    }
  }

  // 7. Seal + Dynamic Blank Signatures
  const sigs = activeSignatories;
  const sealInBottomCenter = showSeal && sigs.length <= 2;

  if (showSeal) {
    if (sigs.length === 0) {
      drawScallopedSeal(
        doc,
        W / 2,
        173,
        12.5,
        visuals.accentRgb,
        visuals.darkAccentRgb,
        visuals.badgeText,
      );
    } else if (sigs.length === 1) {
      drawScallopedSeal(
        doc,
        74,
        173,
        12,
        visuals.accentRgb,
        visuals.darkAccentRgb,
        visuals.badgeText,
      );
    } else if (sigs.length === 2) {
      drawScallopedSeal(
        doc,
        W / 2,
        173,
        12,
        visuals.accentRgb,
        visuals.darkAccentRgb,
        visuals.badgeText,
      );
    } else {
      // 3 or 4 signatures: place seal neatly in upper-right corner inside the frame
      drawScallopedSeal(
        doc,
        W - 35,
        35,
        10.5,
        visuals.accentRgb,
        visuals.darkAccentRgb,
        visuals.badgeText,
      );
    }
  }

  drawSignatureRow(
    doc,
    sigs,
    176,
    [100, 116, 139],
    visuals.primaryRgb,
    sealInBottomCenter,
  );

  const serialText = recipient.serialNumber?.trim()
    ? recipient.serialNumber.trim()
    : settings.showVerificationQr !== false && recipient.athleteName.trim()
      ? deriveCertificateSerial(recipient)
      : '';

  if (serialText) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(120, 120, 120);
    doc.text(`Serial: ${serialText}`, 18, H - 10);
  }

  if (settings.showVerificationQr !== false && recipient.athleteName.trim()) {
    const verifyUrl = buildCertificateVerificationUrl(recipient, settings);
    drawVectorVerificationQr(doc, verifyUrl, W - 36, H - 38.5, 19, visuals.primaryRgb);
  }
}

function drawVectorVerificationQr(
  doc: jsPDF,
  url: string,
  x: number,
  y: number,
  sizeMm: number,
  darkRgb: Rgb,
): void {
  try {
    const qr = QRCode.create(url, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    const pad = 1.4;
    // Crisp white backing card
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(214, 206, 188);
    doc.setLineWidth(0.25);
    doc.roundedRect(x, y, sizeMm, sizeMm, 0.8, 0.8, 'FD');

    const inner = sizeMm - pad * 2;
    const cell = inner / count;
    doc.setFillColor(...darkRgb);
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.modules.get(r, c)) {
          doc.rect(
            x + pad + c * cell,
            y + pad + r * cell,
            cell + 0.02,
            cell + 0.02,
            'F',
          );
        }
      }
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(4.4);
    doc.setTextColor(100, 116, 139);
    doc.text('SCAN TO VERIFY', x + sizeMm / 2, y + sizeMm + 2.6, { align: 'center' });
  } catch {
    // skip QR if payload cannot be encoded
  }
}

function drawTemplateCertificatePage(
  doc: jsPDF,
  recipient: CertificateRecipient,
  settings: CertificateSettings,
  templateImageDataUrl: string,
): void {
  const W = 297;
  const H = 210;

  const format = templateImageDataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG';
  doc.addImage(templateImageDataUrl, format, 0, 0, W, H);

  const isStaff = recipient.recipientType === 'referee' || recipient.recipientType === 'volunteer';
  const staffProfile = isStaff
    ? resolveStaffProfile(settings, recipient.recipientType as 'referee' | 'volunteer')
    : null;
  const activeFields = staffProfile ? staffProfile.templateFields : settings.templateFields;
  const activeSigs = (staffProfile ? staffProfile.signatories : settings.signatories).slice(0, 4);

  const discLabel = recipient.discipline === 'kata' ? 'Kata' : 'Kumite';
  const values: Record<TemplateFieldKey, string> = {
    tournamentTitle: settings.tournamentTitle,
    athleteName: recipient.athleteName,
    awardTitle: staffProfile
      ? staffProfile.ribbonTitle || recipient.placeLabel
      : recipient.placeLabel,
    divisionName: staffProfile
      ? staffProfile.serviceHighlight || recipient.divisionName
      : `${recipient.divisionName} (${discLabel})`,
    dojo: recipient.dojo || (staffProfile ? settings.organizer : 'Independent'),
    eventDate: settings.eventDate,
  };

  (Object.keys(values) as TemplateFieldKey[]).forEach((key) => {
    const cfg = activeFields[key];
    if (!cfg || !cfg.enabled) return;

    const rawText = values[key].trim();
    if (!rawText) return;
    const text = cfg.uppercase ? rawText.toUpperCase() : rawText;

    const x = (cfg.xPct / 100) * W;
    const y = (cfg.yPct / 100) * H;

    doc.setTextColor(...hexToRgb(cfg.color));
    doc.setFont('helvetica', cfg.bold ? 'bold' : 'normal');
    doc.setFontSize(cfg.fontSize);
    doc.text(text, x, y, { align: cfg.align });
  });

  if (activeFields.signatures.enabled && activeSigs.length > 0) {
    const lineY = (activeFields.signatures.yPct / 100) * H;
    const sigRgb = hexToRgb(activeFields.signatures.color);
    drawSignatureRow(doc, activeSigs, lineY, sigRgb, sigRgb, false);
  }

  const serialText = recipient.serialNumber?.trim()
    ? recipient.serialNumber.trim()
    : settings.showVerificationQr !== false && recipient.athleteName.trim()
      ? deriveCertificateSerial(recipient)
      : '';

  if (serialText) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 100, 100);
    doc.text(`Serial: ${serialText}`, 14, H - 8);
  }

  if (settings.showVerificationQr !== false && recipient.athleteName.trim()) {
    const verifyUrl = buildCertificateVerificationUrl(recipient, settings);
    drawVectorVerificationQr(doc, verifyUrl, W - 32, H - 32, 19, [15, 23, 42]);
  }
}

export function downloadCertificatesPdf(
  recipients: CertificateRecipient[],
  settings: CertificateSettings,
  fileName?: string,
): void {
  if (recipients.length === 0) return;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  const templateDataUrl =
    settings.mode === 'template' ? loadCertificateTemplateImage() : null;

  recipients.forEach((rec, idx) => {
    if (idx > 0) doc.addPage();
    if (settings.mode === 'template' && templateDataUrl) {
      drawTemplateCertificatePage(doc, rec, settings, templateDataUrl);
    } else {
      drawDesignedCertificatePage(doc, rec, settings);
    }
  });

  const safeSlug = (fileName || recipients[0].athleteName || 'certificate')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  doc.save(`kaai-certificate-${safeSlug || 'winner'}.pdf`);
}

export async function downloadAthleteQrPassesPdf(
  athletes: Athlete[],
  state: TournamentState,
  options?: {
    qrMode?: 'smart-link' | 'offline-text';
    baseUrl?: string;
    tournamentTitle?: string;
  },
): Promise<void> {
  if (athletes.length === 0) return;

  const qrMode = options?.qrMode ?? 'smart-link';
  const tournamentTitle =
    options?.tournamentTitle?.trim() || 'KAAI KARATE CHAMPIONSHIP · OFFICIAL PASS';

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  // 2 columns x 3 rows = 6 badges per A4 page
  const marginX = 10;
  const marginY = 10;
  const gapX = 6;
  const gapY = 6;
  const cardW = (210 - marginX * 2 - gapX) / 2; // 92mm
  const cardH = (297 - marginY * 2 - gapY * 2) / 3; // ~88.3mm

  for (let idx = 0; idx < athletes.length; idx++) {
    const athlete = athletes[idx];
    const slot = idx % 6;
    if (idx > 0 && slot === 0) {
      doc.addPage();
    }

    const col = slot % 2;
    const row = Math.floor(slot / 2);
    const x = marginX + col * (cardW + gapX);
    const y = marginY + row * (cardH + gapY);

    const stats = computeAthleteProfileStats(athlete, state);
    const qrPayload =
      qrMode === 'offline-text'
        ? buildOfflinePassQrText(stats)
        : getAthleteProfileQrUrl(athlete, state, options?.baseUrl);

    const qrDataUrl = await QRCode.toDataURL(qrPayload, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 240,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });

    // Card frame
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(30, 41, 59);
    doc.setLineWidth(0.5);
    doc.roundedRect(x, y, cardW, cardH, 2.5, 2.5, 'FD');

    const passCode = getAthletePassCode(athlete.id);

    // Header band
    doc.setFillColor(15, 23, 42);
    doc.rect(x, y, cardW, 12, 'F');
    doc.setTextColor(251, 191, 36);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text(tournamentTitle.slice(0, 34), x + 3.5, y + 5.2);
    doc.setTextColor(255, 255, 255);
    doc.text(passCode, x + cardW - 3.5, y + 5.2, { align: 'right' });

    doc.setTextColor(226, 232, 240);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.text(
      qrMode === 'offline-text'
        ? 'ATHLETE PASS · ZERO-INTERNET QR'
        : 'ATHLETE PASS · LIVE & OFFLINE STATS QR',
      x + 3.5,
      y + 9.5,
    );

    // QR Code on right
    const qrSize = 34;
    const qrX = x + cardW - qrSize - 4;
    const qrY = y + 16;
    doc.addImage(qrDataUrl, 'PNG', qrX, qrY, qrSize, qrSize);

    // Athlete Info on left
    const textW = cardW - qrSize - 11;
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    const nameLines = doc.splitTextToSize(athlete.name, textW) as string[];
    doc.text(nameLines.slice(0, 2), x + 4, y + 19);

    const nameOffset = nameLines.length > 1 ? 8.5 : 4.5;
    doc.setTextColor(71, 85, 105);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.text((athlete.dojo || 'Independent').slice(0, 28), x + 4, y + 19 + nameOffset);

    const age = calcAge(athlete.dob);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text(
      `${athlete.gender} · ${age !== null ? `${age} yrs` : '—'} · ${athlete.weight} kg`,
      x + 4,
      y + 24 + nameOffset,
    );

    // Discipline & Check-in pill
    doc.setFillColor(
      athlete.checkedIn ? 220 : 241,
      athlete.checkedIn ? 252 : 245,
      athlete.checkedIn ? 231 : 249,
    );
    doc.roundedRect(x + 4, y + 27.5 + nameOffset, 32, 6, 1, 1, 'F');
    doc.setTextColor(
      athlete.checkedIn ? 22 : 71,
      athlete.checkedIn ? 101 : 85,
      athlete.checkedIn ? 52 : 105,
    );
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.text(
      athlete.checkedIn ? 'CHECKED IN' : `${athlete.discipline.toUpperCase()} ENTRY`,
      x + 6,
      y + 31.6 + nameOffset,
    );

    // Bottom Divisions & Tatami Box
    const boxY = y + 54;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.roundedRect(x + 3.5, boxY, cardW - 7, 29, 1.5, 1.5, 'FD');

    doc.setTextColor(30, 41, 59);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.text('DIVISIONS & MAT ASSIGNMENTS', x + 6, boxY + 5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.text(
      `Kata: ${athlete.kataDivision}${stats.kataTatami ? ` [${stats.kataTatami}]` : ''}`.slice(
        0,
        52,
      ),
      x + 6,
      boxY + 11.5,
    );
    doc.text(
      `Kumite: ${athlete.kumiteDivision}${stats.kumiteTatami ? ` [${stats.kumiteTatami}]` : ''}`.slice(
        0,
        52,
      ),
      x + 6,
      boxY + 17.5,
    );

    doc.setTextColor(100, 116, 139);
    doc.setFontSize(6.3);
    doc.text(
      'Scan QR to view live bouts, scores, & medals (works offline)',
      x + 6,
      boxY + 25,
    );
  }

  doc.save(`kaai-athlete-qr-passes-${athletes.length}.pdf`);
}
