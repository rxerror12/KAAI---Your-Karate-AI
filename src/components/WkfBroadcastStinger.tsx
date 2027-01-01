import type { CSSProperties } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';

export type WkfStingerKind =
  | 'ippon'
  | 'wazaari'
  | 'yuko'
  | 'score'
  | 'penalty'
  | 'senshu'
  | 'winner'
  | 'vr_upheld'
  | 'vr_rejected';

export interface BroadcastSponsorDisplay {
  id?: string;
  name: string;
  tagline?: string;
  accentColor?: string;
  logoDataUrl?: string;
}

export interface WkfStingerEvent {
  id: number;
  side: 'aka' | 'ao';
  kind: WkfStingerKind;
  title: string;
  subtitle?: string;
  fighterName?: string;
  fighterDojo?: string;
  points?: number;
  penaltyLevel?: number;
}

const PENALTY_LADDER = ['C1', 'C2', 'C3', 'HC', 'H'] as const;

const KANJI_WATERMARK: Record<string, string> = {
  IPPON: '一本',
  'WAZA-ARI': '技あり',
  YUKO: '有効',
  SENSHU: '先取',
  KACHI: '勝ち',
  WINNER: '勝ち',
  'CHUI 1': '注意',
  'CHUI 2': '注意',
  'CHUI 3': '注意',
  CHUKOKU: '忠告',
  KEIKOKU: '警告',
  'HANSOKU-CHUI': '反則注意',
  HANSOKU: '反則',
  SHIKKAKU: '失格',
  CONFIRMED: '確認',
  OVERTURNED: '覆審',
};

export function getWkfStingerDuration(kind: WkfStingerKind): number {
  switch (kind) {
    case 'yuko':
    case 'score':
      return 1200;
    case 'wazaari':
      return 1400;
    case 'penalty':
      return 1450;
    case 'senshu':
      return 1350;
    case 'vr_upheld':
    case 'vr_rejected':
      return 1550;
    case 'ippon':
      return 1700;
    case 'winner':
      return 2050;
  }
}

function getKanjiWatermark(title: string): string {
  return KANJI_WATERMARK[title.toUpperCase()] ?? '';
}

export function deriveClubCode(dojo: string | undefined, fallback: string): string {
  const cleaned = (dojo ?? '').trim().toUpperCase().replace(/[^A-Z0-9\s]/g, '');
  if (!cleaned) return fallback;
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 3) {
    return `${words[0][0]}${words[1][0]}${words[2][0]}`;
  }
  if (words.length === 2) {
    const a = words[0];
    const b = words[1];
    return `${a.slice(0, 2)}${b[0]}`.slice(0, 3);
  }
  return words[0].slice(0, 3).padEnd(3, words[0][0] ?? 'X');
}

function extractSurname(fullName: string | undefined): string {
  const cleaned = (fullName ?? '').trim();
  if (!cleaned) return '';
  const parts = cleaned.split(/\s+/);
  return parts[parts.length - 1].toUpperCase();
}

/**
 * Official WKF / Karate 1-Premier League Broadcast Stinger.
 */
export function WkfBroadcastStinger({
  event,
  sponsor,
}: {
  event: WkfStingerEvent | null;
  sponsor?: BroadcastSponsorDisplay | null;
}) {
  if (!event) return null;

  const isRight = event.side === 'ao';
  const durationMs = getWkfStingerDuration(event.kind);
  const isFlagship = event.kind === 'ippon' || event.kind === 'winner';
  const isGold =
    event.kind === 'senshu' || event.kind === 'winner' || event.kind === 'vr_upheld';
  const isVr = event.kind === 'vr_upheld' || event.kind === 'vr_rejected';
  const isPenalty = event.kind === 'penalty';
  const penaltyLevel = event.penaltyLevel ?? 1;
  const isFinalWarning = isPenalty && penaltyLevel === 4;
  const isSeverePenalty = isPenalty && penaltyLevel >= 5;
  const isYuko = event.kind === 'yuko' || event.kind === 'score';

  const displayTitle = event.kind === 'winner' ? 'KACHI' : event.title.toUpperCase();
  const kanji = getKanjiWatermark(displayTitle);
  const clubCode = deriveClubCode(event.fighterDojo, isRight ? 'AO' : 'AKA');
  const surname = extractSurname(event.fighterName) || (isRight ? 'AO' : 'AKA');
  const pointVal = event.points ?? (event.kind === 'ippon' ? 3 : event.kind === 'wazaari' ? 2 : 1);

  const plateGradient = isVr
    ? event.kind === 'vr_upheld'
      ? 'linear-gradient(110deg, #0B0E14 0%, #143326 55%, #0B0E14 100%)'
      : 'linear-gradient(110deg, #2A0808 0%, #0B0E14 55%, #2A0808 100%)'
    : isPenalty
      ? isSeverePenalty
        ? 'linear-gradient(110deg, #E10600 0%, #990400 55%, #5C0000 100%)'
        : isFinalWarning
          ? 'linear-gradient(110deg, #231407 0%, #7C2D12 60%, #1C1006 100%)'
          : 'linear-gradient(110deg, #0B0E14 0%, #161B26 60%, #0B0E14 100%)'
      : isRight
        ? 'linear-gradient(110deg, #0055D4 0%, #003EA0 58%, #002663 100%)'
        : 'linear-gradient(110deg, #E10600 0%, #B40400 58%, #8A0000 100%)';

  const accentHex = isGold
    ? '#F5B800'
    : isVr
      ? '#E10600'
      : isPenalty
        ? isSeverePenalty
          ? '#FFFFFF'
          : isFinalWarning
            ? '#F97316'
            : '#F5B800'
        : '#FFFFFF';
  const sideSquareBg = isRight ? '#0055D4' : '#E10600';
  const wipeClass = isRight ? 'wkf-wipe-right' : 'wkf-wipe-left';
  const dockClass = isRight ? 'wkf-strip-dock-right' : 'wkf-strip-dock';
  const heroSheenClass =
    isGold || event.kind === 'ippon' ? 'wkf-hero-sheen' : 'wkf-hero-sheen-white';

  const stripTag = isVr
    ? event.kind === 'vr_upheld'
      ? 'VIDEO REVIEW · UPHELD'
      : 'VIDEO REVIEW · OVERTURNED'
    : isPenalty
      ? isSeverePenalty
        ? 'DISQUALIFICATION'
        : isFinalWarning
          ? 'FINAL WARNING'
          : `WARNING ${penaltyLevel}`
      : isGold
        ? event.kind === 'senshu'
          ? 'FIRST POINT ADVANTAGE'
          : event.subtitle || 'OFFICIAL WINNER'
        : `+${pointVal} ${pointVal === 1 ? 'PT' : 'PTS'}`;

  const styleVars = { '--wkf-dur': `${durationMs}ms` } as CSSProperties;

  return (
    <div
      key={event.id}
      style={styleVars}
      className={`fixed inset-0 z-40 pointer-events-none flex flex-col justify-center overflow-hidden ${
        isYuko ? 'items-center justify-end pb-24 sm:pb-28' : 'items-center justify-center'
      }`}
      aria-live="polite"
    >
      <div
        className={`relative flex flex-col ${
          isRight ? 'items-end' : 'items-start'
        } ${
          isFlagship
            ? 'w-[94%] max-w-[980px]'
            : isYuko
              ? 'w-[86%] max-w-[680px]'
              : 'w-[90%] max-w-[820px]'
        }`}
      >
        {/* MAIN COLORED BROADCAST PLATE — 0px radius, 16deg diagonal cut, 2px solid white border */}
        <div
          className={`${wipeClass} relative w-full overflow-hidden border-2 border-white shadow-[0_24px_64px_rgba(0,0,0,0.72)]`}
          style={{ background: plateGradient, borderRadius: 0 }}
        >
          <div className="wkf-chevron-tex pointer-events-none absolute inset-0" aria-hidden="true" />

          <div
            className={`pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full border-2 border-white/12 ${
              isRight ? '-left-20' : '-right-20'
            } ${isFlagship ? 'w-80 h-80' : 'w-56 h-56'}`}
            aria-hidden="true"
          />
          <div
            className={`pointer-events-none absolute top-1/2 -translate-y-1/2 rounded-full border border-white/8 ${
              isRight ? '-left-10' : '-right-10'
            } ${isFlagship ? 'w-60 h-60' : 'w-40 h-40'}`}
            aria-hidden="true"
          />

          <div
            className="wkf-plate-sheen pointer-events-none absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/30 to-transparent"
            aria-hidden="true"
          />

          {(isGold || isPenalty || isVr) && (
            <div
              className="wkf-rail-lock absolute top-0 inset-x-0 h-[5px] origin-left"
              style={{ backgroundColor: accentHex }}
            />
          )}

          <div
            className={`relative flex items-center justify-between gap-6 ${
              isRight ? 'flex-row-reverse -skew-x-[16deg]' : 'flex-row skew-x-[16deg]'
            } ${
              isFlagship
                ? 'px-10 sm:px-16 py-6 sm:py-8'
                : isYuko
                  ? 'px-8 sm:px-12 py-3.5 sm:py-4.5'
                  : 'px-9 sm:px-14 py-4.5 sm:py-6'
            }`}
          >
            {kanji && (
              <span
                className={`font-wkf-kanji pointer-events-none select-none absolute top-1/2 -translate-y-1/2 font-black leading-none text-white opacity-[0.12] whitespace-nowrap ${
                  isRight ? 'left-8 sm:left-14' : 'right-8 sm:right-14'
                } ${
                  isFlagship
                    ? 'text-[96px] sm:text-[138px]'
                    : isYuko
                      ? 'text-[64px] sm:text-[86px]'
                      : 'text-[76px] sm:text-[112px]'
                }`}
                aria-hidden="true"
              >
                {kanji}
              </span>
            )}

            <div
              className={`relative flex flex-col ${
                isRight ? 'items-end text-right' : 'items-start text-left'
              }`}
            >
              <div className="flex items-center gap-2.5 mb-1">
                <span
                  className="inline-block w-2.5 h-2.5"
                  style={{ backgroundColor: isGold ? '#F5B800' : isPenalty || isVr ? accentHex : '#FFFFFF' }}
                />
                <span className="font-wkf-display text-[11px] sm:text-xs font-semibold uppercase tracking-[0.26em] text-white/90">
                  {isVr
                    ? 'VIDEO REVIEW DECISION'
                    : isPenalty
                      ? 'WKF PENALTY'
                      : isGold
                        ? event.kind === 'senshu'
                          ? 'ADVANTAGE'
                          : 'WINNER'
                        : `${event.side.toUpperCase()} SCORE`}
                </span>
              </div>

              <div
                className={`font-wkf-display font-bold uppercase tracking-[-0.02em] leading-[0.88] drop-shadow-[0_4px_16px_rgba(0,0,0,0.45)] ${heroSheenClass} ${
                  isFlagship
                    ? 'text-6xl sm:text-8xl'
                    : isYuko
                      ? 'text-4xl sm:text-6xl'
                      : 'text-5xl sm:text-7xl'
                }`}
              >
                {displayTitle}
              </div>
            </div>

            {isPenalty ? (
              <div className="relative hidden sm:flex items-center gap-0 border-2 border-white bg-[#0B0E14]">
                {PENALTY_LADDER.map((code, idx) => {
                  const active = idx < penaltyLevel;
                  const isDq = idx === 4;
                  const isHc = idx === 3;
                  return (
                    <span
                      key={code}
                      className={`font-wkf-display px-3 py-2 text-xs font-bold tracking-wider ${
                        idx > 0 ? 'border-l-2 border-white/25' : ''
                      } ${
                        active
                          ? isDq
                            ? 'bg-[#E10600] text-white'
                            : isHc
                              ? 'bg-[#F97316] text-white'
                              : 'bg-[#F5B800] text-[#0B0E14]'
                          : 'bg-[#0B0E14] text-white/30'
                      }`}
                    >
                      {code}
                    </span>
                  );
                })}
              </div>
            ) : isVr ? (
              <div
                className="relative shrink-0 border-2 border-white px-4 sm:px-5 py-2 sm:py-3 flex flex-col items-center justify-center min-w-[82px]"
                style={{
                  backgroundColor: event.kind === 'vr_upheld' ? '#F5B800' : '#E10600',
                  color: event.kind === 'vr_upheld' ? '#0B0E14' : '#FFFFFF',
                }}
              >
                <span className="font-wkf-display text-2xl sm:text-3xl font-bold leading-none tracking-tight">
                  VR
                </span>
              </div>
            ) : !isGold ? (
              <div
                className={`relative shrink-0 border-2 border-white bg-[#0B0E14] px-4 sm:px-6 py-2 sm:py-3 flex flex-col items-center justify-center ${
                  isFlagship ? 'min-w-[96px] sm:min-w-[116px]' : 'min-w-[72px] sm:min-w-[88px]'
                }`}
              >
                <span
                  className={`font-wkf-display font-bold leading-none text-white ${
                    isFlagship ? 'text-4xl sm:text-5xl' : 'text-3xl sm:text-4xl'
                  }`}
                >
                  +{pointVal}
                </span>
                <span className="font-wkf-display text-[9px] font-semibold uppercase tracking-[0.22em] text-white/75 mt-0.5">
                  {pointVal === 1 ? 'PT' : 'PTS'}
                </span>
              </div>
            ) : (
              <div
                className="relative shrink-0 border-2 border-white px-4 sm:px-5 py-2 sm:py-3 flex flex-col items-center justify-center min-w-[78px]"
                style={{ backgroundColor: '#F5B800', color: '#0B0E14' }}
              >
                <span className="font-wkf-display text-2xl sm:text-3xl font-bold leading-none tracking-tight">
                  {event.kind === 'senshu' ? 'S' : 'WIN'}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* DOCKED OBSIDIAN BROADCAST ATHLETE METADATA STRIP (#0B0E14, 0px radius) */}
        <div
          className={`${dockClass} relative -mt-[2px] flex items-stretch bg-[#0B0E14] border-2 border-white shadow-[0_12px_32px_rgba(0,0,0,0.7)] ${
            isRight ? 'flex-row-reverse mr-4 sm:mr-8' : 'flex-row ml-4 sm:ml-8'
          }`}
          style={{ borderRadius: 0 }}
        >
          <div
            className="w-10 sm:w-12 flex items-center justify-center font-wkf-display text-xs font-bold tracking-[0.14em] text-white shrink-0"
            style={{ backgroundColor: sideSquareBg }}
          >
            {event.side.toUpperCase()}
          </div>

          <div
            className={`px-3.5 sm:px-4 py-1.5 sm:py-2 flex items-center font-wkf-display text-sm sm:text-base font-bold tracking-[0.14em] text-[#F5B800] ${
              isRight ? 'border-r-2 border-white' : 'border-l-2 border-white'
            }`}
          >
            {clubCode}
          </div>

          <div
            className={`px-4 sm:px-5 py-1.5 sm:py-2 flex items-center font-wkf-display text-sm sm:text-base font-bold uppercase tracking-[0.06em] text-white ${
              isRight ? 'border-r-2 border-white' : 'border-l-2 border-white'
            }`}
          >
            {surname}
          </div>

          <div
            className={`hidden sm:flex px-4 py-2 items-center font-wkf-display text-xs font-semibold uppercase tracking-[0.18em] text-white/80 ${
              isRight ? 'border-r-2 border-white' : 'border-l-2 border-white'
            }`}
          >
            {stripTag}
          </div>

          {sponsor && (
            <div
              className={`hidden md:flex items-center gap-2 px-3.5 py-1.5 bg-[#0B0E14] ${
                isRight ? 'border-r-2 border-[#F5B800]/75' : 'border-l-2 border-[#F5B800]/75'
              }`}
            >
              {sponsor.logoDataUrl && (
                <img
                  src={sponsor.logoDataUrl}
                  alt={sponsor.name}
                  className="w-5 h-5 object-contain bg-white p-0.5 shrink-0"
                />
              )}
              <div className="leading-none">
                <div className="font-wkf-display text-[7px] font-bold uppercase tracking-[0.2em] text-[#F5B800]">
                  Presented By
                </div>
                <div className="font-wkf-display text-[11px] font-bold uppercase tracking-[0.08em] text-white whitespace-nowrap max-w-[140px] truncate">
                  {sponsor.name}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Persistent top-center WKF Video Review ('VR') bug locked onto the broadcast stream
 * while officials review an appeal.
 */
export function WkfVideoReviewBug({ side }: { side: 'aka' | 'ao' }) {
  const isAo = side === 'ao';
  return (
    <div
      className="fixed top-6 left-1/2 -translate-x-1/2 z-30 pointer-events-none"
      aria-live="polite"
    >
      <div
        className="wkf-vr-pulse flex items-stretch bg-[#0B0E14] border-2 border-[#F5B800] shadow-[0_14px_38px_rgba(0,0,0,0.75)]"
        style={{ borderRadius: 0 }}
      >
        <div
          className="px-3.5 py-2 flex items-center gap-2 font-wkf-display text-xs font-bold uppercase tracking-[0.2em]"
          style={{ backgroundColor: '#F5B800', color: '#0B0E14' }}
        >
          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
          VIDEO REVIEW
        </div>
        <div
          className="px-3 py-2 flex items-center font-wkf-display text-xs font-bold uppercase tracking-[0.18em] text-white border-l-2 border-white"
          style={{ backgroundColor: isAo ? '#0055D4' : '#E10600' }}
        >
          {side.toUpperCase()} APPEAL
        </div>
        <div className="px-3.5 py-2 flex items-center gap-1.5 font-wkf-display text-xs font-semibold uppercase tracking-[0.14em] text-white/85 border-l-2 border-white/25">
          <ShieldCheck className="w-3.5 h-3.5 text-[#F5B800]" />
          OFFICIALS CHECKING
        </div>
      </div>
    </div>
  );
}

/**
 * Full-Screen WKF Karate 1-Premier League Fighter Walkout / Match Intro Clash Card.
 */
export function WkfMatchIntroOverlay({
  matLabel,
  divisionName,
  roundLabel,
  akaName,
  aoName,
  akaDojo,
  aoDojo,
  akaRecord,
  aoRecord,
  sponsor,
}: {
  matLabel: string;
  divisionName: string;
  roundLabel?: string;
  akaName: string;
  aoName: string;
  akaDojo?: string;
  aoDojo?: string;
  akaRecord?: string;
  aoRecord?: string;
  sponsor?: BroadcastSponsorDisplay | null;
}) {
  const akaCode = deriveClubCode(akaDojo, 'AKA');
  const aoCode = deriveClubCode(aoDojo, 'AO');

  return (
    <div
      className="fixed inset-0 z-40 pointer-events-none flex flex-col justify-center items-center p-4 sm:p-10 bg-black/55 backdrop-blur-sm"
      aria-live="polite"
    >
      {/* Top Broadcast Division Strip */}
      <div
        className="wkf-intro-vs mb-3 flex items-stretch bg-[#0B0E14] border-2 border-white shadow-[0_14px_40px_rgba(0,0,0,0.75)] max-w-[1060px] w-full justify-between"
        style={{ borderRadius: 0 }}
      >
        <div className="px-4 py-2 bg-[#F5B800] text-[#0B0E14] font-wkf-display text-xs sm:text-sm font-bold uppercase tracking-[0.22em]">
          {matLabel}
        </div>
        <div className="px-4 py-2 font-wkf-display text-xs sm:text-sm font-bold uppercase tracking-[0.18em] text-white truncate">
          {divisionName}
        </div>
        <div className="px-4 py-2 border-l-2 border-white font-wkf-display text-xs sm:text-sm font-bold uppercase tracking-[0.2em] text-[#F5B800]">
          {roundLabel || 'MAIN BOUT'}
        </div>
      </div>

      {/* Split-Screen AKA vs AO Plates */}
      <div className="relative w-full max-w-[1060px] grid grid-cols-1 md:grid-cols-2 border-2 border-white shadow-[0_28px_80px_rgba(0,0,0,0.82)] overflow-hidden">
        {/* AKA LEFT PLATE */}
        <div
          className="wkf-intro-aka relative overflow-hidden p-7 sm:p-10 flex flex-col justify-between min-h-[220px] sm:min-h-[270px] border-b-2 md:border-b-0 md:border-r-2 border-white"
          style={{
            background: 'linear-gradient(125deg, #E10600 0%, #B40400 58%, #8A0000 100%)',
          }}
        >
          <div className="wkf-chevron-tex pointer-events-none absolute inset-0" aria-hidden="true" />
          <div
            className="pointer-events-none absolute -right-14 -bottom-14 w-56 h-56 rounded-full border-2 border-white/12"
            aria-hidden="true"
          />

          <div className="relative flex items-center justify-between gap-3">
            <div className="flex items-stretch border-2 border-white bg-[#0B0E14]">
              <span className="px-3 py-1 bg-[#E10600] font-wkf-display text-xs font-bold tracking-[0.18em] text-white">
                AKA
              </span>
              <span className="px-3 py-1 font-wkf-display text-xs font-bold tracking-[0.16em] text-[#F5B800] border-l-2 border-white">
                {akaCode}
              </span>
            </div>
            {akaRecord && (
              <span className="px-2.5 py-1 bg-[#0B0E14]/85 border border-white/50 font-mono-tabular text-[11px] font-bold text-white">
                {akaRecord}
              </span>
            )}
          </div>

          <div className="relative mt-6">
            <div className="font-wkf-display text-4xl sm:text-6xl font-bold uppercase tracking-[-0.02em] leading-[0.94] text-white drop-shadow-[0_4px_16px_rgba(0,0,0,0.45)]">
              {akaName || 'AKA FIGHTER'}
            </div>
            {akaDojo && (
              <div className="mt-2 font-wkf-display text-sm sm:text-base font-semibold uppercase tracking-[0.14em] text-white/85">
                {akaDojo}
              </div>
            )}
          </div>
        </div>

        {/* AO RIGHT PLATE */}
        <div
          className="wkf-intro-ao relative overflow-hidden p-7 sm:p-10 flex flex-col justify-between min-h-[220px] sm:min-h-[270px]"
          style={{
            background: 'linear-gradient(235deg, #0055D4 0%, #003EA0 58%, #002663 100%)',
          }}
        >
          <div className="wkf-chevron-tex pointer-events-none absolute inset-0" aria-hidden="true" />
          <div
            className="pointer-events-none absolute -left-14 -bottom-14 w-56 h-56 rounded-full border-2 border-white/12"
            aria-hidden="true"
          />

          <div className="relative flex items-center justify-between gap-3 flex-row-reverse">
            <div className="flex items-stretch border-2 border-white bg-[#0B0E14]">
              <span className="px-3 py-1 font-wkf-display text-xs font-bold tracking-[0.16em] text-[#F5B800] border-r-2 border-white">
                {aoCode}
              </span>
              <span className="px-3 py-1 bg-[#0055D4] font-wkf-display text-xs font-bold tracking-[0.18em] text-white">
                AO
              </span>
            </div>
            {aoRecord && (
              <span className="px-2.5 py-1 bg-[#0B0E14]/85 border border-white/50 font-mono-tabular text-[11px] font-bold text-white">
                {aoRecord}
              </span>
            )}
          </div>

          <div className="relative mt-6 text-right">
            <div className="font-wkf-display text-4xl sm:text-6xl font-bold uppercase tracking-[-0.02em] leading-[0.94] text-white drop-shadow-[0_4px_16px_rgba(0,0,0,0.45)]">
              {aoName || 'AO FIGHTER'}
            </div>
            {aoDojo && (
              <div className="mt-2 font-wkf-display text-sm sm:text-base font-semibold uppercase tracking-[0.14em] text-white/85">
                {aoDojo}
              </div>
            )}
          </div>
        </div>

        {/* CENTER VS BADGE */}
        <div
          className="wkf-intro-vs hidden md:flex absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-16 h-16 bg-[#0B0E14] border-2 border-white items-center justify-center shadow-[0_12px_32px_rgba(0,0,0,0.8)]"
          style={{ borderRadius: 0 }}
        >
          <span className="font-wkf-display text-2xl font-bold tracking-tight text-[#F5B800]">
            VS
          </span>
        </div>
      </div>

      {/* Bottom HAJIME Broadcast Prompt */}
      <div
        className="wkf-intro-vs -mt-[2px] flex items-center bg-[#0B0E14] border-2 border-white"
        style={{ borderRadius: 0 }}
      >
        <div className="px-6 py-1.5 font-wkf-display text-xs font-bold uppercase tracking-[0.28em] text-white">
          SHOBU HAJIME · KARATE 1 BROADCAST FEED
        </div>
        {sponsor && (
          <div className="px-4 py-1.5 border-l-2 border-white flex items-center gap-2 bg-[#141923]">
            {sponsor.logoDataUrl && (
              <img
                src={sponsor.logoDataUrl}
                alt={sponsor.name}
                className="w-4 h-4 object-contain bg-white p-0.5 shrink-0"
              />
            )}
            <span className="font-wkf-display text-[10px] font-bold uppercase tracking-[0.18em] text-[#F5B800]">
              Presented By {sponsor.name}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Full-screen OBS / Broadcast Sponsor Bumper Stinger transition (auto-wipes cleanly after ~3.2s).
 */
export function WkfSponsorStinger({
  sponsor,
  eventId,
  durationMs = 3200,
}: {
  sponsor: BroadcastSponsorDisplay | null;
  eventId: number;
  durationMs?: number;
}) {
  if (!sponsor) return null;
  const accent = sponsor.accentColor || '#F5B800';
  const styleVars = { '--wkf-dur': `${durationMs}ms` } as CSSProperties;

  return (
    <div
      key={eventId}
      style={styleVars}
      className="fixed inset-0 z-40 pointer-events-none flex items-center justify-center overflow-hidden p-6"
      aria-live="polite"
    >
      <div className="relative w-[92%] max-w-[920px] flex flex-col items-center">
        <div
          className="wkf-wipe-left relative w-full overflow-hidden border-2 border-white shadow-[0_28px_76px_rgba(0,0,0,0.85)]"
          style={{
            background: 'linear-gradient(115deg, #0B0E14 0%, #171B24 52%, #0B0E14 100%)',
            borderRadius: 0,
          }}
        >
          <div className="wkf-chevron-tex pointer-events-none absolute inset-0" aria-hidden="true" />
          <div
            className="wkf-plate-sheen pointer-events-none absolute inset-y-0 w-1/3 bg-gradient-to-r from-transparent via-white/25 to-transparent"
            aria-hidden="true"
          />
          <div
            className="wkf-rail-lock absolute top-0 inset-x-0 h-[6px] origin-left"
            style={{ backgroundColor: accent }}
          />
          <div
            className="wkf-rail-lock absolute bottom-0 inset-x-0 h-[4px] origin-right"
            style={{ backgroundColor: accent }}
          />

          <span
            className="font-wkf-kanji pointer-events-none select-none absolute right-8 top-1/2 -translate-y-1/2 text-[110px] sm:text-[152px] font-black leading-none text-white opacity-[0.07]"
            aria-hidden="true"
          >
            協賛
          </span>

          <div className="relative flex flex-col sm:flex-row items-center justify-center gap-6 sm:gap-9 px-8 sm:px-14 py-8 sm:py-11">
            {sponsor.logoDataUrl ? (
              <div className="w-24 h-24 sm:w-28 sm:h-28 bg-white border-2 border-white p-2 flex items-center justify-center shadow-[0_12px_32px_rgba(0,0,0,0.6)] shrink-0">
                <img
                  src={sponsor.logoDataUrl}
                  alt={sponsor.name}
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <div
                className="w-20 h-20 sm:w-24 sm:h-24 border-2 border-white flex items-center justify-center font-wkf-display text-5xl font-bold text-[#0B0E14] shadow-[0_12px_32px_rgba(0,0,0,0.6)] shrink-0"
                style={{ backgroundColor: accent }}
              >
                {sponsor.name.slice(0, 1).toUpperCase()}
              </div>
            )}

            <div className="text-center sm:text-left min-w-0">
              <div className="inline-flex items-center gap-2 mb-1.5">
                <span className="inline-block w-2.5 h-2.5" style={{ backgroundColor: accent }} />
                <span
                  className="font-wkf-display text-xs font-bold uppercase tracking-[0.26em]"
                  style={{ color: accent }}
                >
                  Official Championship Partner
                </span>
              </div>
              <div className="font-wkf-display text-4xl sm:text-6xl font-bold uppercase tracking-[-0.02em] leading-[0.94] text-white drop-shadow-[0_4px_16px_rgba(0,0,0,0.5)]">
                {sponsor.name}
              </div>
              {sponsor.tagline && (
                <div className="mt-2 font-wkf-display text-sm sm:text-base font-semibold uppercase tracking-[0.14em] text-white/80">
                  {sponsor.tagline}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export type SponsorBugPosition = 'top-right' | 'bottom-right' | 'bottom-left';

/**
 * Sleek rotating corner partner bug for OBS / YouTube Live feeds.
 * Automatically shifts clear of the Match QR card when both are active.
 */
export function WkfSponsorCornerBug({
  sponsors,
  activeIndex,
  position = 'top-right',
  avoidQr = false,
}: {
  sponsors: BroadcastSponsorDisplay[];
  activeIndex: number;
  position?: SponsorBugPosition;
  avoidQr?: boolean;
}) {
  if (sponsors.length === 0) return null;
  const sp = sponsors[activeIndex % sponsors.length];
  if (!sp) return null;
  const accent = sp.accentColor || '#F5B800';

  const posClass =
    position === 'bottom-left'
      ? 'fixed bottom-6 left-6'
      : position === 'bottom-right'
        ? 'fixed bottom-6 right-6'
        : avoidQr
          ? 'fixed top-[158px] right-6'
          : 'fixed top-6 right-6';

  return (
    <div className={`${posClass} z-20 pointer-events-none`}>
      <div
        key={`${sp.id ?? sp.name}-${activeIndex}`}
        className="obs-digit-roll flex items-stretch bg-[#0B0E14]/94 border-2 border-white/85 shadow-[0_12px_32px_rgba(0,0,0,0.72)] max-w-[260px]"
        style={{ borderRadius: 0 }}
      >
        <div className="w-1.5 shrink-0" style={{ backgroundColor: accent }} />
        {sp.logoDataUrl ? (
          <div className="w-11 bg-white p-1 flex items-center justify-center shrink-0">
            <img src={sp.logoDataUrl} alt={sp.name} className="w-full h-full object-contain max-h-9" />
          </div>
        ) : (
          <div
            className="w-9 flex items-center justify-center font-wkf-display text-base font-bold text-[#0B0E14] shrink-0"
            style={{ backgroundColor: accent }}
          >
            {sp.name.slice(0, 1).toUpperCase()}
          </div>
        )}
        <div className="px-3 py-1.5 min-w-0 flex flex-col justify-center">
          <div
            className="font-wkf-display text-[8px] font-bold uppercase tracking-[0.22em] leading-none"
            style={{ color: accent }}
          >
            Official Partner
          </div>
          <div className="font-wkf-display text-xs font-bold uppercase tracking-[0.06em] text-white truncate mt-0.5 leading-tight">
            {sp.name}
          </div>
          {sp.tagline && (
            <div className="text-[9px] text-white/65 truncate leading-tight">
              {sp.tagline}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
