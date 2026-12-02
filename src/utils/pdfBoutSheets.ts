import { jsPDF } from 'jspdf';
import type { PrintableBoutItem } from '../components/BoutSheetsModal';
import type { Bout, Bracket } from '../types';

const PENALTY_LABELS = ['C1', 'C2', 'C3', 'HC', 'H'] as const;

export interface PdfBoutSheetsOptions {
  perPage: 1 | 2 | 4;
  tatamiLabel: string;
  kataJudgingSystem: 'scoring' | 'flags';
  flagJudgeCount: 3 | 5;
  includeFlowcharts: boolean;
  flowchartsOnly: boolean;
}

export function downloadBoutSheetsPdf(
  items: PrintableBoutItem[],
  options: PdfBoutSheetsOptions,
): void {
  const {
    perPage = 2,
    tatamiLabel = '',
    kataJudgingSystem = 'scoring',
    flagJudgeCount = 5,
    includeFlowcharts = true,
    flowchartsOnly = false,
  } = options;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const margin = 10;
  const contentWidth = pageWidth - margin * 2; // 190mm
  const contentHeight = pageHeight - margin * 2; // 277mm

  // Group items category-wise (by bracket)
  const categoryMap = new Map<string, { bracket: Bracket; items: PrintableBoutItem[] }>();
  for (const item of items) {
    const bId = item.bracket.id;
    if (!categoryMap.has(bId)) {
      categoryMap.set(bId, { bracket: item.bracket, items: [] });
    }
    categoryMap.get(bId)!.items.push(item);
  }

  let isFirstPage = true;

  categoryMap.forEach(({ bracket, items: catItems }) => {
    // 1. Flowchart for this category
    if (includeFlowcharts) {
      if (!isFirstPage) doc.addPage();
      isFirstPage = false;
      drawCategoryFlowchartPage(doc, bracket, {
        tatamiLabel,
        kataJudgingSystem,
        flagJudgeCount,
      });
    }

    // 2. Bout sheets for this category
    if (!flowchartsOnly && catItems.length > 0) {
      if (!isFirstPage) doc.addPage();
      isFirstPage = false;

      if (perPage === 4) {
        // 2x2 grid (saves 50% more paper)
        const colWidth = (contentWidth - 6) / 2; // 92mm
        const cardHeight = (contentHeight - 8) / 2; // 134.5mm
        const gapX = 6;
        const gapY = 8;

        catItems.forEach((item, index) => {
          const slot = index % 4;
          if (index > 0 && slot === 0) {
            doc.addPage();
          }

          const col = slot % 2;
          const row = Math.floor(slot / 2);
          const startX = margin + col * (colWidth + gapX);
          const startY = margin + row * (cardHeight + gapY);

          drawBoutSheetCard(doc, item, {
            tatamiLabel,
            kataJudgingSystem,
            flagJudgeCount,
            compact: true,
            x: startX,
            y: startY,
            w: colWidth,
            h: cardHeight,
          });

          // Horizontal cut line between rows
          if (row === 0 && (slot === 0 || slot === 1) && index + 2 < catItems.length) {
            const cutY = margin + cardHeight + gapY / 2;
            doc.setDrawColor(200, 200, 200);
            doc.setLineDashPattern([2, 2], 0);
            doc.line(margin, cutY, pageWidth - margin, cutY);
            doc.setLineDashPattern([], 0);
          }
          // Vertical cut line between columns
          if (col === 0 && index + 1 < catItems.length) {
            const cutX = margin + colWidth + gapX / 2;
            doc.setDrawColor(200, 200, 200);
            doc.setLineDashPattern([2, 2], 0);
            doc.line(cutX, startY, cutX, startY + cardHeight);
            doc.setLineDashPattern([], 0);
          }
        });
      } else if (perPage === 2) {
        // 2 per page
        const cardHeight = 130;
        const gapY = 8;

        catItems.forEach((item, index) => {
          const slot = index % 2;
          if (index > 0 && slot === 0) {
            doc.addPage();
          }

          const startY = margin + slot * (cardHeight + gapY);
          drawBoutSheetCard(doc, item, {
            tatamiLabel,
            kataJudgingSystem,
            flagJudgeCount,
            compact: false,
            x: margin,
            y: startY,
            w: contentWidth,
            h: cardHeight,
          });

          if (slot === 0 && index < catItems.length - 1) {
            const cutY = startY + cardHeight + gapY / 2;
            doc.setDrawColor(180, 180, 180);
            doc.setLineDashPattern([2, 2], 0);
            doc.line(margin, cutY, pageWidth - margin, cutY);
            doc.setLineDashPattern([], 0);
          }
        });
      } else {
        // 1 per page
        const cardHeight = contentHeight;
        catItems.forEach((item, index) => {
          if (index > 0) doc.addPage();
          drawBoutSheetCard(doc, item, {
            tatamiLabel,
            kataJudgingSystem,
            flagJudgeCount,
            compact: false,
            x: margin,
            y: margin,
            w: contentWidth,
            h: cardHeight,
          });
        });
      }
    }
  });

  const dateStamp = new Date().toISOString().split('T')[0];
  doc.save(`kaai-bout-sheets-${dateStamp}.pdf`);
}

/**
 * Draws a tournament bracket flowchart page for a given category in the PDF.
 */
function drawCategoryFlowchartPage(
  doc: jsPDF,
  bracket: Bracket,
  options: {
    tatamiLabel: string;
    kataJudgingSystem: 'scoring' | 'flags';
    flagJudgeCount: 3 | 5;
  },
): void {
  const { tatamiLabel, kataJudgingSystem, flagJudgeCount } = options;
  const isKata = bracket.discipline === 'kata';
  const isFlags = isKata && kataJudgingSystem === 'flags';

  // Page Header
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(10, 10, 190, 18, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(255, 255, 255);
  doc.text(bracket.divisionName, 14, 18);

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(203, 213, 225);
  const sysLabel = isKata
    ? isFlags
      ? `KATA · WKF FLAG SYSTEM (${flagJudgeCount} JUDGES)`
      : 'KATA · POINT SCORING SYSTEM'
    : 'KUMITE · OFFICIAL WKF RULES';
  const tatamiPart = tatamiLabel ? ` · ${tatamiLabel.toUpperCase()}` : '';
  doc.text(`CATEGORY FLOWCHART · ${sysLabel}${tatamiPart}`, 14, 24);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(251, 191, 36); // amber-400
  if (bracket.champion) {
    doc.text(`CHAMPION: ${bracket.champion.name}`, 196, 18, { align: 'right' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(203, 213, 225);
    doc.text(bracket.champion.dojo || '', 196, 24, { align: 'right' });
  } else {
    doc.text('ELIMINATION FLOWCHART', 196, 20, { align: 'right' });
  }

  // Draw rounds as columns
  const rounds = bracket.rounds;
  const roundCount = Math.min(rounds.length, 4); // Up to 4 columns fit on portrait
  if (roundCount === 0) return;

  const colGap = 4;
  const startY = 34;
  const availableWidth = 190;
  const colWidth = (availableWidth - (roundCount - 1) * colGap) / roundCount;
  const availableHeight = 240;

  rounds.slice(0, roundCount).forEach((roundBouts, rIdx) => {
    const colX = 10 + rIdx * (colWidth + colGap);

    // Round Column Header
    const remaining = rounds.length - rIdx;
    let roundTitle = `ROUND ${rIdx + 1}`;
    if (remaining === 1) roundTitle = 'FINALS';
    else if (remaining === 2) roundTitle = 'SEMIFINALS';
    else if (remaining === 3) roundTitle = 'QUARTERFINALS';

    doc.setFillColor(241, 245, 249); // slate-100
    doc.setDrawColor(203, 213, 225);
    doc.rect(colX, startY, colWidth, 7, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(30, 41, 59);
    doc.text(roundTitle, colX + colWidth / 2, startY + 4.8, { align: 'center' });

    // Filter non-bye bouts or keep bye for tree flow
    const visibleBouts = roundBouts.filter((b) => !b.isThirdPlace);
    const boutHeight = Math.min(26, (availableHeight - 14) / Math.max(visibleBouts.length, 1) - 4);
    const spacingY = (availableHeight - 14 - visibleBouts.length * boutHeight) / (visibleBouts.length + 1);

    visibleBouts.forEach((bout, bIdx) => {
      const boutY = startY + 11 + spacingY + bIdx * (boutHeight + Math.max(spacingY, 4));
      drawFlowchartBoutNode(doc, bout, {
        x: colX,
        y: boutY,
        w: colWidth,
        h: boutHeight,
        isFlags,
        isKata,
      });

      // Flow connector line to next round if available
      if (rIdx < roundCount - 1) {
        const nextX = colX + colWidth;
        const lineMidX = nextX + colGap / 2;
        const lineY = boutY + boutHeight / 2;
        doc.setDrawColor(148, 163, 184);
        doc.setLineWidth(0.3);
        doc.line(nextX, lineY, lineMidX, lineY);
      }
    });

    // 3rd Place match in finals column if present
    const thirdPlaceBout = roundBouts.find((b) => b.isThirdPlace);
    if (thirdPlaceBout) {
      const tpY = startY + availableHeight - 30;
      doc.setFillColor(254, 243, 199); // amber-100
      doc.setDrawColor(245, 158, 11);
      doc.rect(colX, tpY - 6, colWidth, 5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      doc.setTextColor(180, 83, 9);
      doc.text('3RD / 4TH BRONZE MATCH', colX + colWidth / 2, tpY - 2.5, { align: 'center' });

      drawFlowchartBoutNode(doc, thirdPlaceBout, {
        x: colX,
        y: tpY,
        w: colWidth,
        h: 24,
        isFlags,
        isKata,
      });
    }
  });

  // Footer legend / notes
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);
  const legendText = isFlags
    ? 'WKF Flag System: Odd-number majority vote decides winner (🔴 Red Flag AKA / 🔵 Blue Flag AO).'
    : isKata
      ? 'Kata Scoring System: 0.0 - 10.0 scale, high and low dropped, trimmed total decides.'
      : 'Kumite System: Yuko (1), Waza-ari (2), Ippon (3), 8-point gap or time expires.';
  doc.text(`Official Bracket Sheet · ${legendText}`, 10, 287);
}

/**
 * Draws a single bout box in the PDF tournament flowchart.
 */
function drawFlowchartBoutNode(
  doc: jsPDF,
  bout: Bout,
  opts: {
    x: number;
    y: number;
    w: number;
    h: number;
    isFlags: boolean;
    isKata: boolean;
  },
): void {
  const { x, y, w, h, isFlags, isKata } = opts;
  const isCompleted = bout.status === 'completed';
  const akaWon = Boolean(
    isCompleted &&
      bout.winner &&
      bout.aka &&
      (bout.winner.id ? bout.winner.id === bout.aka.id : bout.winner.name === bout.aka.name),
  );
  const aoWon = Boolean(
    isCompleted &&
      bout.winner &&
      bout.ao &&
      (bout.winner.id ? bout.winner.id === bout.ao.id : bout.winner.name === bout.ao.name),
  );
  const winnerSideLabel = akaWon ? 'AKA' : aoWon ? 'AO' : 'WIN';

  // Box background
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.roundedRect(x, y, w, h, 1, 1, 'FD');

  // Top header with Bout number
  doc.setFillColor(248, 250, 252);
  doc.rect(x, y, w, 4.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`BOUT #${bout.number}`, x + 2, y + 3.2);

  if (isCompleted && bout.winner) {
    const isKiken = /kiken/i.test(bout.winReason || '');
    if (isKiken) {
      doc.setTextColor(180, 83, 9);
      doc.text(`W: ${winnerSideLabel} (KIKEN)`, x + w - 2, y + 3.2, { align: 'right' });
    } else {
      doc.setTextColor(16, 185, 129); // emerald-600
      doc.text(`W: ${winnerSideLabel}`, x + w - 2, y + 3.2, { align: 'right' });
    }
  }

  // Row heights
  const rowH = (h - 4.5) / 2;
  const akaY = y + 4.5;
  const aoY = akaY + rowH;

  // AKA row
  if (akaWon) {
    doc.setFillColor(254, 226, 226); // red-100 highlight
    doc.rect(x + 0.3, akaY, w - 0.6, rowH, 'F');
  }
  doc.setFont('helvetica', akaWon ? 'bold' : 'normal');
  doc.setFontSize(7);
  doc.setTextColor(185, 28, 28);
  doc.text('RED', x + 2, akaY + rowH * 0.6);

  doc.setFont('helvetica', akaWon ? 'bold' : 'normal');
  doc.setTextColor(15, 23, 42);
  const akaName = bout.aka ? bout.aka.name : bout.isBye ? 'BYE' : 'TBD';
  doc.text(akaName, x + 9, akaY + rowH * 0.6, { maxWidth: w - 24 });

  // AKA score/flags indicator
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  if (isCompleted) {
    if (isFlags) {
      const akaF = bout.kataScores?.aka.totalScore ?? (akaWon ? 3 : 2);
      doc.setTextColor(185, 28, 28);
      doc.text(`${akaF}F`, x + w - 2, akaY + rowH * 0.6, { align: 'right' });
    } else if (isKata) {
      const akaScore = bout.kataScores ? bout.kataScores.aka.totalScore.toFixed(1) : '-';
      doc.setTextColor(15, 23, 42);
      doc.text(akaScore, x + w - 2, akaY + rowH * 0.6, { align: 'right' });
    } else {
      doc.setTextColor(15, 23, 42);
      doc.text(String(bout.akaScore ?? 0), x + w - 2, akaY + rowH * 0.6, { align: 'right' });
    }
  } else {
    doc.setTextColor(148, 163, 184);
    doc.text(isFlags ? '[ ]' : '-', x + w - 2, akaY + rowH * 0.6, { align: 'right' });
  }

  // AO row
  if (aoWon) {
    doc.setFillColor(219, 234, 254); // blue-100 highlight
    doc.rect(x + 0.3, aoY, w - 0.6, rowH, 'F');
  }
  doc.setFont('helvetica', aoWon ? 'bold' : 'normal');
  doc.setFontSize(7);
  doc.setTextColor(29, 78, 216);
  doc.text('BLU', x + 2, aoY + rowH * 0.6);

  doc.setFont('helvetica', aoWon ? 'bold' : 'normal');
  doc.setTextColor(15, 23, 42);
  const aoName = bout.ao ? bout.ao.name : bout.isBye ? 'BYE' : 'TBD';
  doc.text(aoName, x + 9, aoY + rowH * 0.6, { maxWidth: w - 24 });

  // AO score/flags indicator
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  if (isCompleted) {
    if (isFlags) {
      const aoF = bout.kataScores?.ao.totalScore ?? (aoWon ? 3 : 2);
      doc.setTextColor(29, 78, 216);
      doc.text(`${aoF}F`, x + w - 2, aoY + rowH * 0.6, { align: 'right' });
    } else if (isKata) {
      const aoScore = bout.kataScores ? bout.kataScores.ao.totalScore.toFixed(1) : '-';
      doc.setTextColor(15, 23, 42);
      doc.text(aoScore, x + w - 2, aoY + rowH * 0.6, { align: 'right' });
    } else {
      doc.setTextColor(15, 23, 42);
      doc.text(String(bout.aoScore ?? 0), x + w - 2, aoY + rowH * 0.6, { align: 'right' });
    }
  } else {
    doc.setTextColor(148, 163, 184);
    doc.text(isFlags ? '[ ]' : '-', x + w - 2, aoY + rowH * 0.6, { align: 'right' });
  }
}

/**
 * Draws an individual bout sheet card on the PDF.
 */
function drawBoutSheetCard(
  doc: jsPDF,
  item: PrintableBoutItem,
  opts: {
    tatamiLabel: string;
    kataJudgingSystem: 'scoring' | 'flags';
    flagJudgeCount: 3 | 5;
    compact: boolean;
    x: number;
    y: number;
    w: number;
    h: number;
  },
): void {
  const { tatamiLabel, kataJudgingSystem, flagJudgeCount, compact, x, y, w, h } = opts;
  const { bout, bracket, roundLabel } = item;
  const isKata = bracket.discipline === 'kata';
  const isFlags = isKata && kataJudgingSystem === 'flags';
  const durationMin = Math.floor((bout.durationSeconds || 120) / 60);
  const durationSec = String((bout.durationSeconds || 120) % 60).padStart(2, '0');

  // Outer card frame
  doc.setDrawColor(51, 65, 85);
  doc.setLineWidth(compact ? 0.35 : 0.5);
  doc.roundedRect(x, y, w, h, 1.5, 1.5);

  // Header
  const headerTop = y + (compact ? 5 : 7);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(compact ? 7 : 8.5);
  doc.setTextColor(71, 85, 105);

  const metaParts = [
    isKata ? (isFlags ? `KATA [FLAGS ${flagJudgeCount}J]` : 'KATA [POINTS]') : 'KUMITE',
    roundLabel.toUpperCase(),
    !isKata ? `${durationMin}:${durationSec}` : null,
    tatamiLabel.trim() ? tatamiLabel.trim().toUpperCase() : null,
  ].filter(Boolean);
  doc.text(metaParts.join('  ·  '), x + 4, headerTop);

  doc.setFontSize(compact ? 9.5 : 12);
  doc.setTextColor(15, 23, 42);
  doc.text(bracket.divisionName, x + 4, headerTop + (compact ? 4.5 : 6), {
    maxWidth: w - (compact ? 28 : 42),
  });

  // Bout number badge on top-right
  doc.setFontSize(compact ? 6.5 : 8);
  doc.setTextColor(100, 116, 139);
  doc.text('BOUT', x + w - 4, headerTop, { align: 'right' });
  doc.setFontSize(compact ? 12 : 16);
  doc.setTextColor(15, 23, 42);
  doc.text(`#${bout.number}`, x + w - 4, headerTop + (compact ? 5 : 6.5), { align: 'right' });

  // Divider below header
  const bodyTop = y + (compact ? 14 : 18);
  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(0.4);
  doc.line(x + 3, bodyTop, x + w - 3, bodyTop);

  // Competitor columns
  const colGap = compact ? 2.5 : 4;
  const colWidth = (w - (compact ? 6 : 8) - colGap) / 2;
  const colHeight = h - (compact ? 26 : 38);
  const colY = bodyTop + (compact ? 2.5 : 3.5);

  drawCompetitorColumn(doc, {
    side: 'aka',
    bout,
    isKata,
    isFlags,
    flagJudgeCount,
    compact,
    x: x + (compact ? 3 : 4),
    y: colY,
    w: colWidth,
    h: colHeight,
  });

  drawCompetitorColumn(doc, {
    side: 'ao',
    bout,
    isKata,
    isFlags,
    flagJudgeCount,
    compact,
    x: x + (compact ? 3 : 4) + colWidth + colGap,
    y: colY,
    w: colWidth,
    h: colHeight,
  });

  // Footer sign-off row
  const footerY = y + h - (compact ? 6 : 10);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.3);
  doc.line(x + 3, footerY - (compact ? 2.5 : 4), x + w - 3, footerY - (compact ? 2.5 : 4));

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(compact ? 7 : 8.5);
  doc.setTextColor(15, 23, 42);

  const winnerLine = bout.winner
    ? `Winner: ${bout.winner.name} (${bout.winReason || 'Decision'})`
    : isFlags
      ? 'Winner: [  ] AKA   [  ] AO   Flags: ___ - ___'
      : 'Winner: [  ] AKA    [  ] AO    Method: ______________';
  doc.text(winnerLine, x + 4, footerY);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(compact ? 6.5 : 8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    compact
      ? 'Ref: _________  Table: _________'
      : 'Referee: __________________   Table: __________________',
    x + w - 4,
    footerY,
    { align: 'right' },
  );
}

function drawCompetitorColumn(
  doc: jsPDF,
  opts: {
    side: 'aka' | 'ao';
    bout: PrintableBoutItem['bout'];
    isKata: boolean;
    isFlags: boolean;
    flagJudgeCount: 3 | 5;
    compact: boolean;
    x: number;
    y: number;
    w: number;
    h: number;
  },
): void {
  const { side, bout, isKata, isFlags, flagJudgeCount, compact, x, y, w, h } = opts;
  const isAka = side === 'aka';
  const competitor = isAka ? bout.aka : bout.ao;
  const isSenshu = isAka ? bout.akaSenshu : bout.aoSenshu;
  const penalties = isAka ? bout.akaPenalties : bout.aoPenalties;
  const score = isAka ? bout.akaScore : bout.aoScore;
  const kataSide = isAka ? bout.kataScores?.aka : bout.kataScores?.ao;

  if (isAka) {
    doc.setDrawColor(185, 28, 28);
  } else {
    doc.setDrawColor(29, 78, 216);
  }
  doc.setLineWidth(compact ? 0.4 : 0.6);
  doc.roundedRect(x, y, w, h, 1, 1);

  // Corner header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(compact ? 7.5 : 8.5);
  if (isAka) doc.setTextColor(185, 28, 28);
  else doc.setTextColor(29, 78, 216);
  doc.text(isAka ? 'AKA (RED)' : 'AO (BLUE)', x + 3, y + (compact ? 4 : 5.5));

  if (!isKata) {
    doc.setFontSize(compact ? 6.5 : 7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(isSenshu ? '[X] S' : '[  ] S', x + w - 3, y + (compact ? 4 : 5.5), {
      align: 'right',
    });
  }

  // Name & Dojo
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(compact ? 9 : 11);
  doc.setTextColor(15, 23, 42);
  doc.text(competitor ? competitor.name : 'TBD', x + 3, y + (compact ? 9 : 12), {
    maxWidth: w - 6,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(compact ? 7 : 8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(competitor?.dojo || 'Dojo: __________________', x + 3, y + (compact ? 13 : 17), {
    maxWidth: w - 6,
  });

  const innerTop = y + (compact ? 16 : 22);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.line(x + 2.5, innerTop, x + w - 2.5, innerTop);

  if (isKata) {
    if (isFlags) {
      // WKF Flag ballot boxes
      const numJudges = flagJudgeCount;
      const boxGap = 1.2;
      const boxW = (w - 5 - boxGap * (numJudges - 1)) / numJudges;
      const boxY = innerTop + (compact ? 2 : 3.5);
      const boxH = compact ? 8.5 : 11;

      for (let i = 0; i < numJudges; i++) {
        const bx = x + 2.5 + i * (boxW + boxGap);
        doc.setDrawColor(148, 163, 184);
        doc.rect(bx, boxY, boxW, boxH);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(compact ? 5.5 : 6.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`J${i + 1}`, bx + boxW / 2, boxY + (compact ? 2.8 : 3.5), { align: 'center' });

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(compact ? 6.5 : 7.5);
        const hasFlag = kataSide?.judgeScores[i] === 1;
        doc.setTextColor(isAka ? 185 : 29, isAka ? 28 : 78, isAka ? 28 : 216);
        doc.text(hasFlag ? 'FLAG' : '[  ]', bx + boxW / 2, boxY + (compact ? 6.8 : 8.5), {
          align: 'center',
        });
      }

      // Total Flags
      const majorityReq = Math.ceil(numJudges / 2);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(compact ? 7.5 : 9);
      doc.setTextColor(15, 23, 42);
      doc.text('Flags Awarded:', x + 3, y + h - (compact ? 3.5 : 5));
      const flagVal = kataSide && Number.isInteger(kataSide.totalScore)
        ? `${kataSide.totalScore} / ${numJudges}`
        : '____ / ' + numJudges;
      doc.text(flagVal, x + w - 3, y + h - (compact ? 3.5 : 5), { align: 'right' });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(compact ? 5.5 : 6.5);
      doc.setTextColor(100, 116, 139);
      doc.text(`(Majority: ${majorityReq}+)`, x + 3, y + h - (compact ? 7.5 : 9.5));
    } else {
      // 5 judge decimal boxes (Default Point Scoring)
      const boxGap = 1.2;
      const boxW = (w - 5 - boxGap * 4) / 5;
      const boxY = innerTop + (compact ? 2 : 3.5);
      const boxH = compact ? 8.5 : 11;

      for (let i = 0; i < 5; i++) {
        const bx = x + 2.5 + i * (boxW + boxGap);
        doc.setDrawColor(148, 163, 184);
        doc.rect(bx, boxY, boxW, boxH);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(compact ? 5.5 : 6.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`J${i + 1}`, bx + boxW / 2, boxY + (compact ? 2.8 : 3.5), { align: 'center' });

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(compact ? 7 : 8);
        doc.setTextColor(15, 23, 42);
        const val = kataSide?.judgeScores[i];
        doc.text(
          val !== null && val !== undefined ? String(val) : '___',
          bx + boxW / 2,
          boxY + (compact ? 6.8 : 8.8),
          { align: 'center' },
        );
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(compact ? 7.5 : 9.5);
      doc.setTextColor(15, 23, 42);
      doc.text('Trimmed Total:', x + 3, y + h - (compact ? 3.5 : 5));
      doc.text(
        kataSide ? kataSide.totalScore.toFixed(1) : '________',
        x + w - 3,
        y + h - (compact ? 3.5 : 5),
        { align: 'right' },
      );
    }
  } else {
    // Kumite tally
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(compact ? 6.5 : 8);
    doc.setTextColor(51, 65, 85);
    doc.text('Points: 1s: ____  2s: ____  3s: ____', x + 3, innerTop + (compact ? 4.5 : 6));

    // Penalties C1 C2 C3 HC H
    doc.text('Penalties:', x + 3, innerTop + (compact ? 9.5 : 14));
    const pStartX = x + (compact ? 16 : 20);
    const pW = compact ? 7 : 9;
    const pGap = 1.2;
    PENALTY_LABELS.forEach((label, idx) => {
      const px = pStartX + idx * (pW + pGap);
      const py = innerTop + (compact ? 7.5 : 11);
      const active = idx < penalties;
      if (active) {
        doc.setFillColor(15, 23, 42);
        doc.rect(px, py, pW, compact ? 4.5 : 5.5, 'FD');
        doc.setTextColor(255, 255, 255);
      } else {
        doc.setDrawColor(148, 163, 184);
        doc.rect(px, py, pW, compact ? 4.5 : 5.5);
        doc.setTextColor(71, 85, 105);
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(compact ? 5.5 : 7);
      doc.text(label, px + pW / 2, py + (compact ? 3.2 : 3.9), { align: 'center' });
    });

    // Final Score
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(compact ? 7.5 : 9.5);
    doc.setTextColor(15, 23, 42);
    doc.text('Final Score:', x + 3, y + h - (compact ? 3.5 : 5));
    doc.text(
      bout.status === 'completed' ? String(score) : '________',
      x + w - 3,
      y + h - (compact ? 3.5 : 5),
      { align: 'right' },
    );
  }
}
