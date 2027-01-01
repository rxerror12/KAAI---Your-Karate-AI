import QRCode from 'qrcode';
import type { Athlete, Bout, Bracket } from '../types';
import type { DojoMedalRow } from './tournament';
import { calcAge } from './tournament';
import type { GalaSponsor } from './grandChampionship';
import { computeFighterTournamentStats } from './taleOfTheTape';

export type SocialCardTemplate =
  | 'fight-poster'
  | 'match-result'
  | 'champion-podium'
  | 'dojo-tally';

export type SocialCardFormat = 'portrait' | 'square' | 'story';

export type SocialCardTheme =
  | 'ppv-crimson'
  | 'wkf-royal'
  | 'gold-gala'
  | 'editorial-ivory';

export interface SocialCardPreset {
  template: SocialCardTemplate;
  bracketId?: string;
  boutId?: string;
  place?: 'gold' | 'silver' | 'bronze';
}

export interface SocialCardAthleteSlot {
  id?: string;
  name: string;
  dojo: string;
  score?: string | number;
  photoDataUrl?: string | null;
  isWinner?: boolean;
  statsSummary?: string;
  ageWeightLine?: string;
  dojoMedalsText?: string;
  wins?: number;
  losses?: number;
  points?: number;
  ippons?: number;
  senshu?: number;
}

export interface SocialCardData {
  tournamentTitle: string;
  subtitle?: string;
  eventDate?: string;
  venueOrRing?: string;
  divisionName?: string;
  discipline?: 'kata' | 'kumite';
  roundLabel?: string;
  medalPlace?: 'gold' | 'silver' | 'bronze';
  winReason?: string;
  scheduledTime?: string;
  aka?: SocialCardAthleteSlot;
  ao?: SocialCardAthleteSlot;
  champion?: SocialCardAthleteSlot;
  dojoRows?: DojoMedalRow[];
  sponsors?: GalaSponsor[];
  qrUrl?: string | null;
  customBgDataUrl?: string | null;
}

export interface SocialCardRenderOptions {
  template: SocialCardTemplate;
  format: SocialCardFormat;
  theme: SocialCardTheme;
  showQr: boolean;
  showPhotos: boolean;
  showSponsors: boolean;
  showStats: boolean;
  backdropStrength?: number; // 0-100 when customBgDataUrl is attached
}

interface PosterPalette {
  isLight: boolean;
  bgBase: string;
  bgTop: string;
  bgBottom: string;
  akaPrimary: string;
  akaGlow: string;
  aoPrimary: string;
  aoGlow: string;
  accent: string;
  accentBright: string;
  ink: string;
  inkMuted: string;
  panel: string;
  panelBorder: string;
  slashColor: string;
  kanjiColor: string;
  qrDark: string;
  qrLight: string;
}

const POSTER_PALETTES: Record<SocialCardTheme, PosterPalette> = {
  'ppv-crimson': {
    isLight: false,
    bgBase: '#070709',
    bgTop: '#160B0E',
    bgBottom: '#040406',
    akaPrimary: '#E11D48',
    akaGlow: 'rgba(225, 29, 72, 0.55)',
    aoPrimary: '#2563EB',
    aoGlow: 'rgba(37, 99, 235, 0.52)',
    accent: '#D4AF37',
    accentBright: '#FCE08B',
    ink: '#FFFFFF',
    inkMuted: '#CBD5E1',
    panel: 'rgba(8, 9, 13, 0.86)',
    panelBorder: 'rgba(255, 255, 255, 0.16)',
    slashColor: '#FCE08B',
    kanjiColor: 'rgba(255, 255, 255, 0.055)',
    qrDark: '#070709',
    qrLight: '#FFFFFF',
  },
  'wkf-royal': {
    isLight: false,
    bgBase: '#060B18',
    bgTop: '#0F1C3A',
    bgBottom: '#03060E',
    akaPrimary: '#EF4444',
    akaGlow: 'rgba(239, 68, 68, 0.52)',
    aoPrimary: '#3B82F6',
    aoGlow: 'rgba(59, 130, 246, 0.55)',
    accent: '#F59E0B',
    accentBright: '#FDE68A',
    ink: '#FFFFFF',
    inkMuted: '#CBD5E1',
    panel: 'rgba(6, 11, 24, 0.88)',
    panelBorder: 'rgba(245, 158, 11, 0.35)',
    slashColor: '#FFFFFF',
    kanjiColor: 'rgba(147, 197, 253, 0.06)',
    qrDark: '#060B18',
    qrLight: '#FFFFFF',
  },
  'gold-gala': {
    isLight: false,
    bgBase: '#080706',
    bgTop: '#1A140A',
    bgBottom: '#030302',
    akaPrimary: '#DC2626',
    akaGlow: 'rgba(212, 175, 55, 0.45)',
    aoPrimary: '#1D4ED8',
    aoGlow: 'rgba(245, 158, 11, 0.38)',
    accent: '#D4AF37',
    accentBright: '#FFF0B8',
    ink: '#FFFDF7',
    inkMuted: '#D6CBB8',
    panel: 'rgba(14, 11, 8, 0.88)',
    panelBorder: 'rgba(212, 175, 55, 0.48)',
    slashColor: '#FFF0B8',
    kanjiColor: 'rgba(212, 175, 55, 0.07)',
    qrDark: '#0C0A06',
    qrLight: '#FFFFFF',
  },
  'editorial-ivory': {
    isLight: true,
    bgBase: '#F4EFE4',
    bgTop: '#FCF9F2',
    bgBottom: '#E6DEC9',
    akaPrimary: '#C81E1E',
    akaGlow: 'rgba(200, 30, 30, 0.25)',
    aoPrimary: '#1D4ED8',
    aoGlow: 'rgba(29, 78, 216, 0.24)',
    accent: '#181612',
    accentBright: '#C81E1E',
    ink: '#15130F',
    inkMuted: '#57524A',
    panel: 'rgba(252, 249, 242, 0.94)',
    panelBorder: 'rgba(21, 19, 15, 0.22)',
    slashColor: '#C81E1E',
    kanjiColor: 'rgba(200, 30, 30, 0.08)',
    qrDark: '#15130F',
    qrLight: '#FFFFFF',
  },
};

export function getSocialCardDimensions(format: SocialCardFormat): { w: number; h: number } {
  if (format === 'story') return { w: 1080, h: 1920 };
  if (format === 'portrait') return { w: 1080, h: 1350 };
  return { w: 1080, h: 1080 };
}

function hashSeed(input: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function splitName(full: string): { first: string; last: string } {
  const clean = (full || 'FIGHTER').trim().replace(/\s+/g, ' ');
  const parts = clean.split(' ');
  if (parts.length === 1) return { first: '', last: parts[0].toUpperCase() };
  return {
    first: parts.slice(0, -1).join(' ').toUpperCase(),
    last: parts[parts.length - 1].toUpperCase(),
  };
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number,
  biasY = 0.16,
) {
  const imgRatio = img.width / img.height;
  const boxRatio = w / h;
  let drawW = w;
  let drawH = h;
  let ox = x;
  let oy = y;
  if (imgRatio > boxRatio) {
    drawH = h;
    drawW = h * imgRatio;
    ox = x - (drawW - w) / 2;
  } else {
    drawW = w;
    drawH = w / imgRatio;
    oy = y - (drawH - h) * biasY;
  }
  ctx.drawImage(img, ox, oy, drawW, drawH);
}

function drawSkewedBanner(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  skew = 16,
) {
  ctx.beginPath();
  ctx.moveTo(x + skew, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w - skew, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawFittedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  baseSize: number,
  fontFamily: string,
  weight = '700',
  italic = false,
): number {
  let size = baseSize;
  while (size > 16) {
    ctx.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${fontFamily}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  }
  ctx.fillText(text, x, y);
  return size;
}

function fitFontSize(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  baseSize: number,
  fontFamily: string,
  weight = '700',
  italic = false,
): number {
  let size = baseSize;
  while (size > 16) {
    ctx.font = `${italic ? 'italic ' : ''}${weight} ${size}px ${fontFamily}`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  }
  return size;
}

/**
 * Renders a fighter's FIRST NAME stacked cleanly above their giant LAST NAME
 * using actual font ascent metrics so Anton/Oswald display glyphs never overlap.
 * Returns the top Y coordinate of the rendered name block so corner tags can sit cleanly above it.
 */
function drawStackedFighterName(
  ctx: CanvasRenderingContext2D,
  parts: { first: string; last: string },
  opts: {
    x: number;
    baselineY: number;
    maxWidth: number;
    align: CanvasTextAlign;
    firstSize: number;
    lastSize: number;
    firstColor: string;
    lastColor: string;
    shadowBlur: number;
    gap?: number;
  },
): number {
  const lastFont = '"Anton", "Oswald", Impact, sans-serif';
  const firstFont = '"Barlow Condensed", "Inter", sans-serif';
  const gap = opts.gap ?? 14;

  ctx.save();
  ctx.textAlign = opts.align;
  ctx.textBaseline = 'alphabetic';

  const fittedLast = fitFontSize(ctx, parts.last, opts.maxWidth, opts.lastSize, lastFont, '400', false);
  ctx.font = `400 ${fittedLast}px ${lastFont}`;
  const lastMetrics = ctx.measureText(parts.last);
  const lastAscent = Math.max(
    fittedLast * 0.88,
    lastMetrics.actualBoundingBoxAscent || 0,
  );

  ctx.fillStyle = opts.lastColor;
  ctx.shadowColor = 'rgba(0,0,0,0.85)';
  ctx.shadowBlur = opts.shadowBlur;
  ctx.fillText(parts.last, opts.x, opts.baselineY);
  ctx.shadowBlur = 0;

  let blockTopY = opts.baselineY - lastAscent;

  if (parts.first) {
    const fittedFirst = fitFontSize(ctx, parts.first, opts.maxWidth, opts.firstSize, firstFont, '800', true);
    ctx.font = `italic 800 ${fittedFirst}px ${firstFont}`;
    const firstMetrics = ctx.measureText(parts.first);
    const firstAscent = Math.max(
      fittedFirst * 0.78,
      firstMetrics.actualBoundingBoxAscent || 0,
    );
    const firstDescent = Math.max(2, firstMetrics.actualBoundingBoxDescent || 0);
    const firstBaselineY = blockTopY - gap - firstDescent;

    ctx.fillStyle = opts.firstColor;
    ctx.shadowColor = opts.shadowBlur > 0 ? 'rgba(0,0,0,0.75)' : 'rgba(0,0,0,0)';
    ctx.shadowBlur = opts.shadowBlur > 0 ? 10 : 0;
    ctx.fillText(parts.first, opts.x, firstBaselineY);
    ctx.shadowBlur = 0;

    blockTopY = firstBaselineY - firstAscent;
  }

  ctx.restore();
  return blockTopY;
}

function drawFilmGrain(ctx: CanvasRenderingContext2D, w: number, h: number, alpha: number) {
  const tile = document.createElement('canvas');
  tile.width = 140;
  tile.height = 140;
  const tctx = tile.getContext('2d');
  if (!tctx) return;
  const imgData = tctx.createImageData(tile.width, tile.height);
  const rand = hashSeed('kaai-poster-grain');
  for (let i = 0; i < imgData.data.length; i += 4) {
    const v = Math.floor(rand() * 255);
    imgData.data[i] = v;
    imgData.data[i + 1] = v;
    imgData.data[i + 2] = v;
    imgData.data[i + 3] = Math.floor(alpha * 255);
  }
  tctx.putImageData(imgData, 0, 0);
  const pattern = ctx.createPattern(tile, 'repeat');
  if (!pattern) return;
  ctx.save();
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function drawStadiumBeams(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  palette: PosterPalette,
) {
  if (palette.isLight) return;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';

  const beams: Array<{ tx: number; bx: number; spread: number; color: string }> = [
    { tx: w * 0.14, bx: w * 0.28, spread: 240, color: palette.akaGlow },
    { tx: w * 0.86, bx: w * 0.72, spread: 240, color: palette.aoGlow },
    { tx: w * 0.5, bx: w * 0.5, spread: 310, color: 'rgba(255, 226, 138, 0.18)' },
  ];

  for (const b of beams) {
    const g = ctx.createLinearGradient(b.tx, 0, b.bx, h * 0.85);
    g.addColorStop(0, b.color.replace(/0\.\d+\)/, '0.28)'));
    g.addColorStop(0.55, b.color.replace(/0\.\d+\)/, '0.09)'));
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(b.tx - 40, -20);
    ctx.lineTo(b.tx + 40, -20);
    ctx.lineTo(b.bx + b.spread, h * 0.9);
    ctx.lineTo(b.bx - b.spread, h * 0.9);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawEmbersAndSmoke(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: string,
  palette: PosterPalette,
  intensity = 1,
) {
  const rand = hashSeed(seed);
  ctx.save();
  if (!palette.isLight) {
    ctx.globalCompositeOperation = 'screen';
    // Soft smoke plumes near lower & mid arena
    for (let i = 0; i < 6; i++) {
      const sx = rand() * w;
      const sy = h * (0.45 + rand() * 0.5);
      const sr = 220 + rand() * 240;
      const smoke = ctx.createRadialGradient(sx, sy, 20, sx, sy, sr);
      const col = i % 2 === 0 ? palette.akaGlow : palette.aoGlow;
      smoke.addColorStop(0, col.replace(/0\.\d+\)/, `${(0.11 * intensity).toFixed(2)})`));
      smoke.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = smoke;
      ctx.fillRect(0, 0, w, h);
    }

    // Crisp ember sparks rising across poster
    const sparkCount = Math.floor(42 * intensity);
    for (let i = 0; i < sparkCount; i++) {
      const px = rand() * w;
      const py = rand() * h;
      const r = 1.2 + rand() * 3.8;
      const c = rand() > 0.65 ? palette.accentBright : rand() > 0.5 ? palette.akaPrimary : '#FFFFFF';
      const glow = ctx.createRadialGradient(px, py, 0, px, py, r * 3.5);
      glow.addColorStop(0, c);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.globalAlpha = 0.25 + rand() * 0.6;
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(px, py, r * 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Editorial halftone dot texture on bottom edge
    ctx.fillStyle = 'rgba(21, 19, 15, 0.06)';
    for (let y = h * 0.62; y < h; y += 16) {
      const progress = (y - h * 0.62) / (h * 0.38);
      const r = 1 + progress * 2.8;
      for (let x = 8; x < w; x += 16) {
        ctx.beginPath();
        ctx.arc(x + ((Math.floor(y / 16) % 2) * 8), y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

function drawSilhouetteFallback(
  ctx: CanvasRenderingContext2D,
  cx: number,
  bottomY: number,
  height: number,
  tint: string,
  palette: PosterPalette,
  flip = false,
) {
  // Dramatic athletic stance silhouette when fighter has no uploaded ID photo
  ctx.save();
  ctx.translate(cx, bottomY);
  if (flip) ctx.scale(-1, 1);

  const grad = ctx.createLinearGradient(0, -height, 0, 0);
  grad.addColorStop(0, palette.isLight ? 'rgba(24,22,18,0.85)' : 'rgba(255,255,255,0.16)');
  grad.addColorStop(0.5, palette.isLight ? 'rgba(24,22,18,0.65)' : 'rgba(15,17,24,0.82)');
  grad.addColorStop(1, palette.isLight ? 'rgba(24,22,18,0.2)' : 'rgba(0,0,0,0.92)');

  ctx.fillStyle = grad;
  ctx.shadowColor = tint;
  ctx.shadowBlur = palette.isLight ? 0 : 48;

  const s = height / 600;
  ctx.beginPath();
  // Head
  ctx.arc(0, -490 * s, 54 * s, 0, Math.PI * 2);
  ctx.fill();

  // Martial arts gi torso & dynamic fighting shoulders
  ctx.beginPath();
  ctx.moveTo(-42 * s, -420 * s);
  ctx.lineTo(42 * s, -420 * s);
  ctx.lineTo(148 * s, -360 * s);
  ctx.lineTo(175 * s, -220 * s);
  ctx.lineTo(120 * s, -150 * s);
  ctx.lineTo(105 * s, -265 * s);
  ctx.lineTo(92 * s, 0);
  ctx.lineTo(-98 * s, 0);
  ctx.lineTo(-108 * s, -250 * s);
  ctx.lineTo(-142 * s, -165 * s);
  ctx.lineTo(-185 * s, -245 * s);
  ctx.lineTo(-142 * s, -368 * s);
  ctx.closePath();
  ctx.fill();

  // Crisp belt sash accent
  ctx.fillStyle = tint;
  ctx.fillRect(-102 * s, -160 * s, 200 * s, 24 * s);
  ctx.beginPath();
  ctx.moveTo(-18 * s, -138 * s);
  ctx.lineTo(-42 * s, -40 * s);
  ctx.lineTo(-16 * s, -36 * s);
  ctx.lineTo(4 * s, -138 * s);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(12 * s, -138 * s);
  ctx.lineTo(36 * s, -52 * s);
  ctx.lineTo(14 * s, -46 * s);
  ctx.lineTo(-4 * s, -138 * s);
  ctx.fill();

  ctx.restore();
}

function drawCanvasQr(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  size: number,
  palette: PosterPalette,
) {
  try {
    const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    const pad = 7;
    drawRoundedRect(ctx, x, y, size, size, 8);
    ctx.fillStyle = palette.qrLight;
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 2;
    ctx.stroke();

    const inner = size - pad * 2;
    const cell = inner / count;
    ctx.fillStyle = palette.qrDark;
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.modules.get(r, c)) {
          ctx.fillRect(
            x + pad + c * cell,
            y + pad + r * cell,
            Math.ceil(cell),
            Math.ceil(cell),
          );
        }
      }
    }
  } catch {
    // skip invalid QR
  }
}

async function drawPosterFooter(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  data: SocialCardData,
  palette: PosterPalette,
  options: SocialCardRenderOptions,
) {
  const footH = 124;
  const footY = h - footH;
  ctx.save();
  ctx.fillStyle = palette.isLight ? 'rgba(21, 19, 15, 0.96)' : 'rgba(5, 6, 9, 0.94)';
  ctx.fillRect(0, footY, w, footH);
  ctx.fillStyle = palette.accent;
  ctx.fillRect(0, footY, w, 4);

  const hasQr = options.showQr && Boolean(data.qrUrl);
  if (hasQr && data.qrUrl) {
    drawCanvasQr(ctx, data.qrUrl, w - 116, footY + 14, 88, palette);
    ctx.fillStyle = palette.isLight ? '#FCE08B' : palette.accentBright;
    ctx.font = '800 10px "Barlow Condensed", "Inter", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('SCAN VERIFY', w - 72, footY + 104);
  }

  const maxLeft = hasQr ? w - 170 : w - 84;
  const sponsors = options.showSponsors ? (data.sponsors ?? []).slice(0, 4) : [];
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  if (sponsors.length > 0) {
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.font = '700 13px "Barlow Condensed", "Inter", sans-serif';
    ctx.fillText('OFFICIAL CHAMPIONSHIP PARTNERS', 42, footY + 28);

    let sx = 42;
    const itemW = Math.min(200, Math.floor((maxLeft - (sponsors.length - 1) * 14) / sponsors.length));
    for (const sp of sponsors) {
      drawRoundedRect(ctx, sx, footY + 46, itemW, 54, 8);
      ctx.fillStyle = 'rgba(255,255,255,0.07)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.16)';
      ctx.lineWidth = 1;
      ctx.stroke();

      if (sp.logoDataUrl) {
        const logoImg = await loadImage(sp.logoDataUrl);
        if (logoImg) {
          ctx.drawImage(logoImg, sx + 10, footY + 53, 40, 40);
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '800 18px "Barlow Condensed", "Inter", sans-serif';
          ctx.fillText(sp.name.toUpperCase().slice(0, 14), sx + 58, footY + 74);
        } else {
          ctx.fillStyle = '#FFFFFF';
          ctx.font = '800 20px "Barlow Condensed", "Inter", sans-serif';
          ctx.fillText(sp.name.toUpperCase().slice(0, 16), sx + 14, footY + 74);
        }
      } else {
        ctx.fillStyle = sp.accentColor || '#D4AF37';
        ctx.fillRect(sx + 10, footY + 58, 5, 30);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = '800 20px "Barlow Condensed", "Inter", sans-serif';
        ctx.fillText(sp.name.toUpperCase().slice(0, 15), sx + 22, footY + 74);
      }
      sx += itemW + 14;
    }
  } else {
    ctx.fillStyle = palette.isLight ? '#FCE08B' : palette.accentBright;
    ctx.font = '800 28px "Barlow Condensed", "Oswald", sans-serif';
    ctx.fillText((data.venueOrRing || 'CENTER RING · FINALS GALA').toUpperCase(), 42, footY + 46);
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.font = '700 20px "Barlow Condensed", "Inter", sans-serif';
    const meta = [data.eventDate, data.scheduledTime ? `BOUT ${data.scheduledTime}` : '', data.divisionName]
      .filter(Boolean)
      .join('   •   ');
    ctx.fillText(meta.toUpperCase().slice(0, 56), 42, footY + 82);
  }
  ctx.restore();
}

function drawTopMasthead(
  ctx: CanvasRenderingContext2D,
  w: number,
  topY: number,
  eyebrow: string,
  title: string,
  palette: PosterPalette,
) {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Angled event ribbon
  ctx.font = '800 22px "Barlow Condensed", "Oswald", sans-serif';
  const rw = Math.min(w - 140, ctx.measureText(eyebrow.toUpperCase()).width + 64);
  const rh = 40;
  drawSkewedBanner(ctx, w / 2 - rw / 2, topY, rw, rh, 14);
  ctx.fillStyle = palette.isLight ? '#C81E1E' : palette.accent;
  ctx.fill();

  ctx.fillStyle = palette.isLight ? '#FFFFFF' : '#09090B';
  ctx.fillText(eyebrow.toUpperCase(), w / 2, topY + rh / 2 + 1);

  // Heavy tournament title
  ctx.fillStyle = palette.ink;
  ctx.shadowColor = palette.isLight ? 'rgba(0,0,0,0)' : 'rgba(0,0,0,0.85)';
  ctx.shadowBlur = 18;
  drawFittedText(
    ctx,
    (title || 'KARATE CHAMPIONSHIP').toUpperCase(),
    w / 2,
    topY + 72,
    w - 96,
    46,
    '"Anton", "Oswald", Impact, sans-serif',
    '400',
  );
  ctx.restore();
}

function drawKanjiWatermark(
  ctx: CanvasRenderingContext2D,
  w: number,
  y: number,
  text: string,
  size: number,
  palette: PosterPalette,
) {
  ctx.save();
  ctx.font = `900 ${size}px "Noto Sans JP", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.kanjiColor;
  ctx.fillText(text, w / 2, y);
  ctx.restore();
}

export async function renderSocialCardToCanvas(
  canvas: HTMLCanvasElement,
  data: SocialCardData,
  options: SocialCardRenderOptions,
): Promise<void> {
  // Ensure athletic Google Fonts finish loading before painting canvas
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await Promise.race([
        document.fonts.ready,
        new Promise((r) => setTimeout(r, 900)),
      ]);
    } catch {
      // fallback fonts
    }
  }

  const { w, h } = getSocialCardDimensions(options.format);
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const palette = POSTER_PALETTES[options.theme];
  const seed = `${data.aka?.name ?? ''}|${data.ao?.name ?? ''}|${data.champion?.name ?? ''}|${data.divisionName ?? ''}`;
  const hasCustomBg = Boolean(data.customBgDataUrl);
  const bgOpacity = Math.max(0.15, Math.min(1, (options.backdropStrength ?? 82) / 100));

  const [bgImg, akaPhoto, aoPhoto, champPhoto] = await Promise.all([
    data.customBgDataUrl ? loadImage(data.customBgDataUrl) : Promise.resolve(null),
    options.showPhotos && data.aka?.photoDataUrl ? loadImage(data.aka.photoDataUrl) : Promise.resolve(null),
    options.showPhotos && data.ao?.photoDataUrl ? loadImage(data.ao.photoDataUrl) : Promise.resolve(null),
    options.showPhotos && data.champion?.photoDataUrl ? loadImage(data.champion.photoDataUrl) : Promise.resolve(null),
  ]);

  // Base gradient fill
  const baseGrad = ctx.createLinearGradient(0, 0, 0, h);
  baseGrad.addColorStop(0, palette.bgTop);
  baseGrad.addColorStop(0.5, palette.bgBase);
  baseGrad.addColorStop(1, palette.bgBottom);
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);

  // Optional custom AI backdrop artwork
  if (bgImg) {
    ctx.save();
    ctx.globalAlpha = bgOpacity;
    drawCoverImage(ctx, bgImg, 0, 0, w, h, 0.35);
    ctx.restore();
    // Cinematic vignette so typography always pops
    const vig = ctx.createLinearGradient(0, 0, 0, h);
    vig.addColorStop(0, palette.isLight ? 'rgba(252,249,242,0.58)' : 'rgba(5,6,9,0.58)');
    vig.addColorStop(0.35, 'rgba(0,0,0,0.08)');
    vig.addColorStop(0.75, palette.isLight ? 'rgba(244,239,228,0.45)' : 'rgba(5,6,9,0.62)');
    vig.addColorStop(1, palette.isLight ? 'rgba(21,19,15,0.9)' : 'rgba(5,6,9,0.92)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  const footY = h - 124;

  // ==================== TEMPLATE 1 & 2: PPV FIGHT POSTER & MATCH RESULT ====================
  if (options.template === 'fight-poster' || options.template === 'match-result') {
    const isResult = options.template === 'match-result';
    const aka = data.aka ?? { name: 'Red Corner', dojo: 'TBD' };
    const ao = data.ao ?? { name: 'Blue Corner', dojo: 'TBD' };
    const akaWon = isResult && Boolean(aka.isWinner);
    const aoWon = isResult && Boolean(ao.isWinner);

    // Diagonal split coordinates (winner claims wider frame on result posters)
    const topSplitX = akaWon ? w * 0.59 : aoWon ? w * 0.41 : w * 0.55;
    const botSplitX = akaWon ? w * 0.51 : aoWon ? w * 0.33 : w * 0.45;
    const photoBottom = footY - (options.showStats ? 76 : 0);

    if (!hasCustomBg) {
      // LEFT HALF (AKA / RED CORNER) — Full-bleed heroic portrait
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(topSplitX, 0);
      ctx.lineTo(botSplitX, photoBottom);
      ctx.lineTo(0, photoBottom);
      ctx.closePath();
      ctx.clip();

      const leftGrad = ctx.createRadialGradient(w * 0.2, h * 0.38, 40, w * 0.25, h * 0.45, w * 0.72);
      leftGrad.addColorStop(0, akaWon ? palette.accent : palette.akaPrimary);
      leftGrad.addColorStop(0.55, '#2A0810');
      leftGrad.addColorStop(1, palette.bgBase);
      ctx.fillStyle = palette.isLight ? '#EDE5D7' : leftGrad;
      ctx.fillRect(0, 0, w, photoBottom);

      if (akaPhoto) {
        ctx.save();
        if (aoWon) ctx.filter = 'grayscale(70%) brightness(0.62)';
        drawCoverImage(ctx, akaPhoto, 0, 80, Math.max(topSplitX, botSplitX) + 60, photoBottom - 60, 0.14);
        ctx.restore();
      } else {
        drawSilhouetteFallback(ctx, w * 0.24, photoBottom + 10, photoBottom * 0.78, palette.akaPrimary, palette, false);
      }

      // Dramatic red rim lighting & lower-third dark fade
      const redWash = ctx.createLinearGradient(0, 0, w * 0.55, 0);
      redWash.addColorStop(0, palette.isLight ? 'rgba(200,30,30,0.12)' : 'rgba(225,29,72,0.34)');
      redWash.addColorStop(0.75, 'rgba(0,0,0,0)');
      redWash.addColorStop(1, palette.isLight ? 'rgba(200,30,30,0.22)' : 'rgba(225,29,72,0.48)');
      ctx.fillStyle = redWash;
      ctx.fillRect(0, 0, w, photoBottom);
      ctx.restore();

      // RIGHT HALF (AO / BLUE CORNER) — Full-bleed heroic portrait
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(topSplitX, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, photoBottom);
      ctx.lineTo(botSplitX, photoBottom);
      ctx.closePath();
      ctx.clip();

      const rightGrad = ctx.createRadialGradient(w * 0.8, h * 0.38, 40, w * 0.75, h * 0.45, w * 0.72);
      rightGrad.addColorStop(0, aoWon ? palette.accent : palette.aoPrimary);
      rightGrad.addColorStop(0.55, '#0A1735');
      rightGrad.addColorStop(1, palette.bgBase);
      ctx.fillStyle = palette.isLight ? '#E6E0D3' : rightGrad;
      ctx.fillRect(0, 0, w, photoBottom);

      if (aoPhoto) {
        ctx.save();
        if (akaWon) ctx.filter = 'grayscale(70%) brightness(0.62)';
        const rx = Math.min(topSplitX, botSplitX) - 40;
        drawCoverImage(ctx, aoPhoto, rx, 80, w - rx, photoBottom - 60, 0.14);
        ctx.restore();
      } else {
        drawSilhouetteFallback(ctx, w * 0.76, photoBottom + 10, photoBottom * 0.78, palette.aoPrimary, palette, true);
      }

      const blueWash = ctx.createLinearGradient(w, 0, w * 0.45, 0);
      blueWash.addColorStop(0, palette.isLight ? 'rgba(29,78,216,0.12)' : 'rgba(37,99,235,0.34)');
      blueWash.addColorStop(0.75, 'rgba(0,0,0,0)');
      blueWash.addColorStop(1, palette.isLight ? 'rgba(29,78,216,0.22)' : 'rgba(37,99,235,0.48)');
      ctx.fillStyle = blueWash;
      ctx.fillRect(0, 0, w, photoBottom);
      ctx.restore();
    }

    drawKanjiWatermark(ctx, w, h * 0.44, isResult ? '勝敗' : '決勝', Math.round(h * 0.34), palette);
    drawStadiumBeams(ctx, w, h, palette);
    drawEmbersAndSmoke(ctx, w, h, seed, palette, hasCustomBg ? 0.5 : 1);

    // Lower dramatic shadow scrim so names & scores read cleanly
    const scrim = ctx.createLinearGradient(0, photoBottom * 0.48, 0, footY);
    scrim.addColorStop(0, 'rgba(0,0,0,0)');
    scrim.addColorStop(0.45, palette.isLight ? 'rgba(244,239,228,0.82)' : 'rgba(5,6,9,0.72)');
    scrim.addColorStop(1, palette.isLight ? 'rgba(244,239,228,0.98)' : 'rgba(5,6,9,0.98)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, photoBottom * 0.48, w, footY - photoBottom * 0.48);

    // Top fade scrim
    const topScrim = ctx.createLinearGradient(0, 0, 0, 210);
    topScrim.addColorStop(0, palette.isLight ? 'rgba(252,249,242,0.95)' : 'rgba(5,6,9,0.92)');
    topScrim.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = topScrim;
    ctx.fillRect(0, 0, w, 210);

    // Electric diagonal slash separating corners
    ctx.save();
    ctx.shadowColor = palette.slashColor;
    ctx.shadowBlur = palette.isLight ? 0 : 28;
    ctx.strokeStyle = palette.slashColor;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(topSplitX, 0);
    ctx.lineTo(botSplitX, photoBottom);
    ctx.stroke();

    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(topSplitX, 0);
    ctx.lineTo(botSplitX, photoBottom);
    ctx.stroke();
    ctx.restore();

    // Masthead
    const eyebrow = isResult
      ? `OFFICIAL RESULT · ${data.roundLabel || 'FINAL'} · ${data.discipline === 'kata' ? 'KATA' : 'KUMITE'}`
      : `${data.roundLabel || 'MAIN EVENT'} · ${data.divisionName || 'CHAMPIONSHIP FINALS'}`;
    drawTopMasthead(ctx, w, 40, eyebrow, data.tournamentTitle, palette);

    // Glowing VS crest right on the diagonal seam
    const vsY = h * (options.format === 'story' ? 0.47 : 0.48);
    const vsX = topSplitX + (botSplitX - topSplitX) * (vsY / photoBottom);
    if (!palette.isLight) {
      // Anamorphic horizontal flare
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const flare = ctx.createRadialGradient(vsX, vsY, 8, vsX, vsY, 340);
      flare.addColorStop(0, 'rgba(255,255,255,0.65)');
      flare.addColorStop(0.25, palette.akaGlow.replace(/0\.\d+\)/, '0.26)'));
      flare.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = flare;
      ctx.save();
      ctx.translate(vsX, vsY);
      ctx.scale(1.8, 0.2);
      ctx.beginPath();
      ctx.arc(0, 0, 190, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(vsX, vsY);
    ctx.rotate(-0.1);
    const badgeR = 62;
    ctx.fillStyle = palette.isLight ? '#15130F' : '#08090C';
    ctx.beginPath();
    ctx.moveTo(0, -badgeR * 1.15);
    ctx.lineTo(badgeR, 0);
    ctx.lineTo(0, badgeR * 1.15);
    ctx.lineTo(-badgeR, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = palette.accentBright;
    ctx.lineWidth = 5;
    ctx.stroke();

    ctx.fillStyle = palette.isLight ? '#FFFFFF' : palette.accentBright;
    ctx.font = 'italic 400 54px "Anton", "Oswald", Impact, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('VS', 0, 4);
    ctx.restore();

    // Giant fighter surname blocks at lower third (dynamically stacked to prevent overlap)
    const akaParts = splitName(aka.name);
    const aoParts = splitName(ao.name);
    const nameBaseY = photoBottom - (isResult ? 136 : 62);
    const nameMaxW = w * 0.44;
    const shadowBlur = palette.isLight ? 0 : 18;

    // Left Fighter Name
    const akaTopY = drawStackedFighterName(ctx, akaParts, {
      x: 36,
      baselineY: nameBaseY + 2,
      maxWidth: nameMaxW,
      align: 'left',
      firstSize: 28,
      lastSize: 80,
      firstColor: palette.inkMuted,
      lastColor: akaWon ? palette.accentBright : palette.ink,
      shadowBlur,
      gap: 14,
    });

    // Right Fighter Name
    const aoTopY = drawStackedFighterName(ctx, aoParts, {
      x: w - 36,
      baselineY: nameBaseY + 2,
      maxWidth: nameMaxW,
      align: 'right',
      firstSize: 28,
      lastSize: 80,
      firstColor: palette.inkMuted,
      lastColor: aoWon ? palette.accentBright : palette.ink,
      shadowBlur,
      gap: 14,
    });

    // Dojos cleanly below name baselines
    ctx.save();
    ctx.textBaseline = 'alphabetic';
    ctx.font = '800 22px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = palette.akaPrimary;
    ctx.fillText((aka.dojo || 'INDEPENDENT').toUpperCase().slice(0, 24), 38, nameBaseY + 34);
    ctx.textAlign = 'right';
    ctx.fillStyle = palette.aoPrimary;
    ctx.fillText((ao.dojo || 'INDEPENDENT').toUpperCase().slice(0, 24), w - 38, nameBaseY + 34);
    ctx.restore();

    // Corner tags anchored cleanly ABOVE each fighter's actual name top
    ctx.save();
    const tagH = 34;
    const tagGap = 16;
    const akaTagY = akaTopY - tagGap - tagH;
    const aoTagY = aoTopY - tagGap - tagH;
    drawSkewedBanner(ctx, 36, akaTagY, akaWon ? 168 : 112, tagH, 10);
    ctx.fillStyle = akaWon ? palette.accent : palette.akaPrimary;
    ctx.fill();
    ctx.fillStyle = akaWon && !palette.isLight ? '#09090B' : '#FFFFFF';
    ctx.font = '800 20px "Barlow Condensed", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(akaWon ? 'WINNER · AKA' : 'AKA · RED', 36 + (akaWon ? 84 : 56), akaTagY + tagH / 2 + 1);

    drawSkewedBanner(ctx, w - 36 - (aoWon ? 168 : 112), aoTagY, aoWon ? 168 : 112, tagH, 10);
    ctx.fillStyle = aoWon ? palette.accent : palette.aoPrimary;
    ctx.fill();
    ctx.fillStyle = aoWon && !palette.isLight ? '#09090B' : '#FFFFFF';
    ctx.fillText(aoWon ? 'WINNER · AO' : 'AO · BLUE', w - 36 - (aoWon ? 84 : 56), aoTagY + tagH / 2 + 1);
    ctx.restore();

    // Big Match Result scoreboard bar when template === 'match-result'
    if (isResult) {
      const scoreBarY = photoBottom - 80;
      ctx.save();
      drawSkewedBanner(ctx, w / 2 - 220, scoreBarY, 440, 68, 18);
      ctx.fillStyle = palette.panel;
      ctx.fill();
      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.textBaseline = 'middle';
      ctx.font = '400 54px "Anton", "Oswald", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillStyle = akaWon ? palette.accentBright : palette.ink;
      ctx.fillText(String(aka.score ?? 0), w / 2 - 58, scoreBarY + 36);

      ctx.textAlign = 'left';
      ctx.fillStyle = aoWon ? palette.accentBright : palette.ink;
      ctx.fillText(String(ao.score ?? 0), w / 2 + 58, scoreBarY + 36);

      ctx.textAlign = 'center';
      ctx.fillStyle = palette.inkMuted;
      ctx.font = '800 18px "Barlow Condensed", sans-serif';
      ctx.fillText('FINAL', w / 2, scoreBarY + 26);
      ctx.fillStyle = palette.accent;
      ctx.font = '800 14px "Barlow Condensed", sans-serif';
      ctx.fillText((data.winReason || 'OFFICIAL').toUpperCase().slice(0, 14), w / 2, scoreBarY + 46);
      ctx.restore();
    }

    // Tale-of-the-Tape Real Athlete Stats Strip
    if (options.showStats) {
      const barH = 76;
      const barY = footY - barH;
      ctx.fillStyle = palette.panel;
      ctx.fillRect(0, barY, w, barH);
      ctx.fillStyle = palette.panelBorder;
      ctx.fillRect(0, barY, w, 2);

      const cols: Array<{ label: string; left: string; right: string }> = [
        { label: 'RECORD', left: `${aka.wins ?? 0}-${aka.losses ?? 0}`, right: `${ao.wins ?? 0}-${ao.losses ?? 0}` },
        { label: 'POINTS', left: String(aka.points ?? 0), right: String(ao.points ?? 0) },
        { label: 'IPPON', left: String(aka.ippons ?? 0), right: String(ao.ippons ?? 0) },
        { label: 'SENSHU', left: String(aka.senshu ?? 0), right: String(ao.senshu ?? 0) },
      ];
      const cellW = w / cols.length;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      cols.forEach((c, idx) => {
        const cx = idx * cellW + cellW / 2;
        if (idx > 0) {
          ctx.fillStyle = palette.panelBorder;
          ctx.fillRect(idx * cellW, barY + 14, 1, barH - 28);
        }
        ctx.fillStyle = palette.accent;
        ctx.font = '800 14px "Barlow Condensed", sans-serif';
        ctx.fillText(c.label, cx, barY + 21);

        ctx.font = '800 30px "Barlow Condensed", "Oswald", sans-serif';
        ctx.fillStyle = palette.akaPrimary;
        ctx.fillText(c.left, cx - 54, barY + 50);
        ctx.fillStyle = palette.inkMuted;
        ctx.font = '700 18px "Barlow Condensed", sans-serif';
        ctx.fillText('|', cx, barY + 50);
        ctx.font = '800 30px "Barlow Condensed", "Oswald", sans-serif';
        ctx.fillStyle = palette.aoPrimary;
        ctx.fillText(c.right, cx + 54, barY + 50);
      });
    }
  } else if (options.template === 'champion-podium') {
    // ==================== TEMPLATE 3: CHAMPION MAGAZINE COVER ====================
    const place = data.medalPlace ?? 'gold';
    const medalColor = place === 'gold' ? '#D4AF37' : place === 'silver' ? '#CBD5E1' : '#D97736';
    const heroWord = place === 'gold' ? 'CHAMPION' : place === 'silver' ? 'RUNNER-UP' : 'BRONZE';
    const champ = data.champion ?? { name: 'Champion Name', dojo: 'Dojo Name' };
    const parts = splitName(champ.name);

    if (!hasCustomBg) {
      // Sunburst championship rays
      ctx.save();
      ctx.translate(w / 2, h * 0.43);
      for (let i = 0; i < 16; i++) {
        ctx.rotate((Math.PI * 2) / 16);
        ctx.fillStyle =
          i % 2 === 0
            ? palette.isLight
              ? 'rgba(200,30,30,0.045)'
              : 'rgba(212,175,55,0.065)'
            : 'rgba(0,0,0,0)';
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-55, -h);
        ctx.lineTo(55, -h);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    drawKanjiWatermark(ctx, w, h * 0.48, place === 'gold' ? '王者' : '栄冠', Math.round(h * 0.36), palette);
    drawStadiumBeams(ctx, w, h, palette);

    // Giant masthead BEHIND portrait
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = medalColor;
    ctx.globalAlpha = palette.isLight ? 0.25 : 0.92;
    drawFittedText(ctx, heroWord, w / 2, h * 0.25, w - 50, 215, '"Anton", "Oswald", Impact, sans-serif', '400');
    ctx.restore();

    // Heroic portrait framing
    const portraitH = footY - 210;
    const portraitW = w * 0.72;
    const px = (w - portraitW) / 2;
    const py = 215;

    ctx.save();
    if (champPhoto) {
      // Soft side-feathered full-height hero portrait (not a tiny circle!)
      ctx.beginPath();
      drawSkewedBanner(ctx, px, py, portraitW, portraitH, 42);
      ctx.clip();
      drawCoverImage(ctx, champPhoto, px, py, portraitW, portraitH, 0.12);
      const botFade = ctx.createLinearGradient(0, py + portraitH * 0.52, 0, py + portraitH);
      botFade.addColorStop(0, 'rgba(0,0,0,0)');
      botFade.addColorStop(1, palette.isLight ? 'rgba(244,239,228,0.95)' : 'rgba(6,6,9,0.96)');
      ctx.fillStyle = botFade;
      ctx.fillRect(px, py, portraitW, portraitH);
      ctx.restore();

      ctx.save();
      drawSkewedBanner(ctx, px, py, portraitW, portraitH, 42);
      ctx.strokeStyle = medalColor;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.restore();
    } else if (!hasCustomBg) {
      drawSilhouetteFallback(ctx, w / 2, footY - 20, portraitH * 0.9, medalColor, palette, false);
    }

    drawEmbersAndSmoke(ctx, w, h, seed, palette, hasCustomBg ? 0.45 : 0.9);

    drawTopMasthead(
      ctx,
      w,
      36,
      `${place === 'gold' ? '1ST PLACE · GOLD MEDAL' : place === 'silver' ? '2ND PLACE · SILVER MEDAL' : '3RD PLACE · BRONZE MEDAL'} · ${data.discipline === 'kata' ? 'KATA' : 'KUMITE'}`,
      data.tournamentTitle,
      palette,
    );

    // Magazine lower-third nameplate
    const scrim = ctx.createLinearGradient(0, footY - 340, 0, footY);
    scrim.addColorStop(0, 'rgba(0,0,0,0)');
    scrim.addColorStop(0.45, palette.isLight ? 'rgba(244,239,228,0.88)' : 'rgba(5,6,9,0.82)');
    scrim.addColorStop(1, palette.isLight ? 'rgba(244,239,228,0.99)' : 'rgba(5,6,9,0.99)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, footY - 340, w, 340);

    drawStackedFighterName(
      ctx,
      { first: parts.first, last: parts.last || champ.name.toUpperCase() },
      {
        x: w / 2,
        baselineY: footY - 98,
        maxWidth: w - 96,
        align: 'center',
        firstSize: 36,
        lastSize: 124,
        firstColor: palette.inkMuted,
        lastColor: palette.ink,
        shadowBlur: palette.isLight ? 0 : 24,
        gap: 18,
      },
    );

    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = medalColor;
    ctx.font = '800 32px "Barlow Condensed", sans-serif';
    ctx.fillText((champ.dojo || 'INDEPENDENT').toUpperCase(), w / 2, footY - 56);

    ctx.fillStyle = palette.inkMuted;
    ctx.font = '700 22px "Barlow Condensed", sans-serif';
    const sub = [data.divisionName, champ.statsSummary].filter(Boolean).join('   •   ');
    ctx.fillText(sub.toUpperCase().slice(0, 56), w / 2, footY - 22);
  } else {
    // ==================== TEMPLATE 4: BROADCAST DOJO LEADERBOARD ====================
    drawKanjiWatermark(ctx, w, h * 0.5, '道場', Math.round(h * 0.34), palette);
    drawStadiumBeams(ctx, w, h, palette);
    drawEmbersAndSmoke(ctx, w, h, seed, palette, hasCustomBg ? 0.35 : 0.65);

    drawTopMasthead(ctx, w, 40, 'OFFICIAL DOJO MEDAL STANDINGS', data.tournamentTitle, palette);

    const rows = (data.dojoRows ?? []).slice(0, options.format === 'story' ? 10 : options.format === 'portrait' ? 8 : 6);
    const tx = 58;
    const tw = w - 116;
    const startY = 205;
    const availableH = footY - startY - 36;
    const rowStep = Math.min(110, Math.floor((availableH - 54) / Math.max(1, rows.length)));

    // Column Header Bar
    drawSkewedBanner(ctx, tx, startY, tw, 46, 12);
    ctx.fillStyle = palette.accent;
    ctx.fill();
    ctx.fillStyle = palette.isLight ? '#FFFFFF' : '#09090B';
    ctx.font = '800 20px "Barlow Condensed", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText('RK', tx + 26, startY + 23);
    ctx.fillText('DOJO / CLUB', tx + 96, startY + 23);
    ctx.textAlign = 'center';
    ctx.fillText('GOLD', tx + tw - 290, startY + 23);
    ctx.fillText('SLV', tx + tw - 210, startY + 23);
    ctx.fillText('BRZ', tx + tw - 135, startY + 23);
    ctx.fillText('PTS', tx + tw - 54, startY + 23);

    if (rows.length === 0) {
      ctx.fillStyle = palette.inkMuted;
      ctx.font = '700 30px "Barlow Condensed", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('COMPLETE FINALS TO POPULATE OFFICIAL STANDINGS', w / 2, startY + 220);
    } else {
      rows.forEach((row, idx) => {
        const ry = startY + 60 + idx * rowStep;
        const rh = rowStep - 12;
        const isTop = idx === 0;
        drawSkewedBanner(ctx, tx, ry, tw, rh, 12);
        ctx.fillStyle = isTop
          ? palette.isLight
            ? '#15130F'
            : 'rgba(212, 175, 55, 0.22)'
          : palette.panel;
        ctx.fill();
        ctx.strokeStyle = isTop ? palette.accent : palette.panelBorder;
        ctx.lineWidth = isTop ? 3 : 1.5;
        ctx.stroke();

        const cy = ry + rh / 2;
        ctx.textAlign = 'left';
        ctx.fillStyle = isTop ? (palette.isLight ? '#FCE08B' : palette.accentBright) : palette.inkMuted;
        ctx.font = `400 ${Math.min(48, Math.round(rh * 0.56))}px "Anton", "Oswald", sans-serif`;
        ctx.fillText(String(idx + 1).padStart(2, '0'), tx + 22, cy + 2);

        ctx.fillStyle = isTop && palette.isLight ? '#FFFFFF' : palette.ink;
        ctx.font = `800 ${Math.min(34, Math.round(rh * 0.42))}px "Barlow Condensed", sans-serif`;
        ctx.fillText(row.dojo.toUpperCase().slice(0, 26), tx + 96, cy + 1);

        ctx.textAlign = 'center';
        ctx.font = `400 ${Math.min(38, Math.round(rh * 0.46))}px "Anton", "Oswald", sans-serif`;
        ctx.fillStyle = '#FACC15';
        ctx.fillText(String(row.gold), tx + tw - 290, cy + 2);
        ctx.fillStyle = '#CBD5E1';
        ctx.fillText(String(row.silver), tx + tw - 210, cy + 2);
        ctx.fillStyle = '#F97316';
        ctx.fillText(String(row.bronze), tx + tw - 135, cy + 2);
        ctx.fillStyle = isTop && palette.isLight ? '#FCE08B' : palette.ink;
        ctx.fillText(String(row.points), tx + tw - 54, cy + 2);
      });
    }
  }

  // Subtle print grain for rich magazine texture
  drawFilmGrain(ctx, w, h, palette.isLight ? 0.032 : 0.038);

  // Outer sleek hairline border
  ctx.strokeStyle = palette.isLight ? 'rgba(21,19,15,0.16)' : 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 2;
  ctx.strokeRect(14, 14, w - 28, h - 28);

  await drawPosterFooter(ctx, w, h, data, palette, options);
}

export function buildMatchSocialData(
  bracket: Bracket,
  bout: Bout,
  brackets: Bracket[],
  athletes: Athlete[],
  roundLabel: string,
  meta: {
    tournamentTitle: string;
    eventDate?: string;
    venueOrRing?: string;
    scheduledTime?: string;
    photos: Record<string, string>;
    sponsors: GalaSponsor[];
    qrUrl?: string | null;
    customBgDataUrl?: string | null;
    akaPhotoOverride?: string | null;
    aoPhotoOverride?: string | null;
  },
): SocialCardData {
  const akaWinner = Boolean(bout.winner && bout.aka && bout.winner.id === bout.aka.id);
  const aoWinner = Boolean(bout.winner && bout.ao && bout.winner.id === bout.ao.id);
  const akaScore =
    bracket.discipline === 'kata'
      ? bout.kataScores?.aka?.totalScore?.toFixed(1) ?? '—'
      : bout.teamSeries
        ? `${bout.teamSeries.akaTeamWins}W`
        : bout.akaScore;
  const aoScore =
    bracket.discipline === 'kata'
      ? bout.kataScores?.ao?.totalScore?.toFixed(1) ?? '—'
      : bout.teamSeries
        ? `${bout.teamSeries.aoTeamWins}W`
        : bout.aoScore;

  const hydrateSlot = (
    comp: Bout['aka'],
    score: string | number,
    isWinner: boolean,
    photoOverride?: string | null,
  ): SocialCardAthleteSlot | undefined => {
    if (!comp) return undefined;
    const stats = computeFighterTournamentStats(brackets, comp.id, comp.name, comp.dojo);
    const normName = (comp.name || '').trim().toLowerCase();
    const normDojo = (comp.dojo || '').trim().toLowerCase();
    const ath =
      athletes.find((a) => a.id === comp.id) ??
      athletes.find(
        (a) =>
          a.name.trim().toLowerCase() === normName &&
          (!normDojo || a.dojo.trim().toLowerCase() === normDojo),
      );
    const age = ath?.dob ? calcAge(ath.dob) : null;
    const ageWeightLine = [
      age !== null ? `${age} yrs` : '',
      ath?.weight ? `${ath.weight} kg` : '',
      ath?.gender ?? '',
    ]
      .filter(Boolean)
      .join(' · ');
    const statsSummary =
      bracket.discipline === 'kata'
        ? `${stats.wins}-${stats.losses} Record${score !== '—' && score !== 0 ? ` · Score ${score}` : ''}`
        : `${stats.wins}-${stats.losses} Record · ${stats.pointsScored} PTS · ${stats.ippons} Ippons`;

    return {
      id: comp.id,
      name: comp.name,
      dojo: comp.dojo,
      score,
      photoDataUrl: photoOverride ?? meta.photos[comp.id] ?? (ath ? meta.photos[ath.id] : null) ?? null,
      isWinner,
      wins: stats.wins,
      losses: stats.losses,
      points: stats.pointsScored,
      ippons: stats.ippons,
      senshu: stats.senshuCount,
      statsSummary,
      ageWeightLine,
      dojoMedalsText: `${stats.dojoMedals.gold}G/${stats.dojoMedals.silver}S/${stats.dojoMedals.bronze}B`,
    };
  };

  return {
    tournamentTitle: meta.tournamentTitle,
    eventDate: meta.eventDate,
    venueOrRing: meta.venueOrRing || bracket.tatami || 'Center Ring',
    divisionName: bracket.divisionName,
    discipline: bracket.discipline,
    roundLabel,
    winReason: bout.winReason || undefined,
    scheduledTime: meta.scheduledTime,
    aka: hydrateSlot(bout.aka, akaScore, akaWinner, meta.akaPhotoOverride),
    ao: hydrateSlot(bout.ao, aoScore, aoWinner, meta.aoPhotoOverride),
    sponsors: meta.sponsors,
    qrUrl: meta.qrUrl,
    customBgDataUrl: meta.customBgDataUrl,
  };
}

export function downloadCanvasPng(canvas: HTMLCanvasElement, fileName: string): void {
  const link = document.createElement('a');
  link.download = fileName.endsWith('.png') ? fileName : `${fileName}.png`;
  link.href = canvas.toDataURL('image/png');
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function copyCanvasToClipboard(canvas: HTMLCanvasElement): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard || typeof ClipboardItem === 'undefined') {
    return false;
  }
  return await new Promise<boolean>((resolve) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        resolve(false);
        return;
      }
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        resolve(true);
      } catch {
        resolve(false);
      }
    }, 'image/png');
  });
}

export async function shareCanvasPng(
  canvas: HTMLCanvasElement,
  title: string,
  fileName: string,
): Promise<'shared' | 'unsupported'> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) return 'unsupported';
  const file = new File([blob], fileName.endsWith('.png') ? fileName : `${fileName}.png`, {
    type: 'image/png',
  });
  if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
    return 'unsupported';
  }
  await navigator.share({ title, files: [file] });
  return 'shared';
}
