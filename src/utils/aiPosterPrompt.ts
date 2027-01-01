import type { SocialCardData, SocialCardFormat, SocialCardTemplate, SocialCardTheme } from './socialCardGenerator';

export type PromptTargetPlatform = 'chatgpt' | 'midjourney' | 'gemini';

const STYLE_DESC: Record<SocialCardTheme, string> = {
  'ppv-crimson':
    'dark obsidian arena backdrop, fiery crimson-red left rim lighting vs electric cobalt-blue right rim lighting, molten gold spark embers, dramatic diagonal shockwave dividing the two corners, overhead stadium spotlights piercing dense atmospheric haze',
  'wkf-royal':
    'deep midnight navy championship arena, razor-sharp scarlet AKA red vs royal AO blue side lighting, sleek platinum-silver and metallic gold architectural beams, crisp broadcast sports photography polish',
  'gold-gala':
    'velvet jet-black Grand Championship gala stage, towering champagne-gold volumetric light shafts, floating golden dust particles, warm amber rim light highlighting muscle tone and gi texture, prestige luxury title-fight mood',
  'editorial-ivory':
    'high-fashion sports magazine cover aesthetic on warm textured ivory archival paper, stark sumi-ink black shadows, bold vermilion red brush accents, subtle halftone print grain, minimalist Japanese tournament poster elegance',
};

function formatFighterLine(label: string, slot: SocialCardData['aka']): string {
  if (!slot) return '';
  const bits: string[] = [`${label}: ${slot.name}`];
  if (slot.dojo) bits.push(`Dojo: ${slot.dojo}`);
  if (slot.statsSummary) bits.push(slot.statsSummary);
  if (slot.ageWeightLine) bits.push(slot.ageWeightLine);
  if (slot.dojoMedalsText) bits.push(`Club Medals: ${slot.dojoMedalsText}`);
  return bits.join(' | ');
}

export function buildAiPosterPrompt(
  data: SocialCardData,
  options: {
    template: SocialCardTemplate;
    format: SocialCardFormat;
    theme: SocialCardTheme;
    platform: PromptTargetPlatform;
    backdropOnly: boolean;
    customNotes?: string;
  },
): string {
  const ratio =
    options.format === 'story' ? '9:16 vertical' : options.format === 'portrait' ? '4:5 portrait' : '1:1 square';
  const arFlag = options.format === 'story' ? '9:16' : options.format === 'portrait' ? '4:5' : '1:1';
  const discipline = data.discipline === 'kata' ? 'WKF Karate Kata' : 'WKF Karate Kumite';
  const styleDesc = STYLE_DESC[options.theme];
  const eventLine = [data.tournamentTitle, data.divisionName, data.roundLabel].filter(Boolean).join(' — ');
  const venueLine = [data.venueOrRing, data.eventDate, data.scheduledTime].filter(Boolean).join(' • ');

  const textRule = options.backdropOnly
    ? 'IMPORTANT: Leave clean negative space near the bottom third and top edge and DO NOT render any text, letters, logos, or watermarks — I will overlay crisp official typography, real athlete stats, sponsors, and QR code inside KAAI Studio.'
    : 'Include bold condensed athletic headline typography with exact spelling, zero typos, clean ESPN/UFC Pay-Per-View layout hierarchy, and high legibility.';

  let subject = '';
  if (options.template === 'fight-poster' || options.template === 'match-result') {
    const akaLine = formatFighterLine('RED CORNER (AKA)', data.aka);
    const aoLine = formatFighterLine('BLUE CORNER (AO)', data.ao);
    subject =
      options.template === 'match-result'
        ? `Epic post-fight victory sports poster celebrating ${data.aka?.isWinner ? data.aka.name : data.ao?.isWinner ? data.ao.name : 'the champion'} defeating their opponent in ${discipline}. Dramatic hero framing with winner elevated in golden light and defeated corner faded into moody depth. Final score context: ${data.aka?.name ?? 'AKA'} ${data.aka?.score ?? 0} vs ${data.ao?.name ?? 'AO'} ${data.ao?.score ?? 0}${data.winReason ? ` (${data.winReason})` : ''}.`
        : `Blockbuster UFC / ONE Championship / WKF style head-to-head "${discipline}" fight poster featuring two karate athletes in crisp white karate gi with red (AKA) and blue (AO) belts locked in intense face-off energy across a jagged diagonal slash divider.\n- ${akaLine}\n- ${aoLine}`;
  } else if (options.template === 'champion-podium') {
    const place =
      data.medalPlace === 'silver'
        ? 'Silver Medalist (2nd Place)'
        : data.medalPlace === 'bronze'
          ? 'Bronze Medalist (3rd Place)'
          : 'Gold Medal Champion (1st Place)';
    subject = `Iconic magazine-cover sports portrait celebrating ${data.champion?.name || 'the Champion'} from ${data.champion?.dojo || 'their Dojo'} as ${place} in ${data.divisionName || discipline}. Heroic low-angle silhouette in crisp white karate gi, dramatic championship backlight aura, flying dust and golden confetti sparks.${data.champion?.statsSummary ? ` Athlete stats: ${data.champion.statsSummary}.` : ''}`;
  } else {
    const topClubs = (data.dojoRows ?? [])
      .slice(0, 5)
      .map((r, i) => `#${i + 1} ${r.dojo} (${r.gold}G ${r.silver}S ${r.bronze}B, ${r.points}pts)`)
      .join(', ');
    subject = `Sleek stadium broadcast championship leaderboard backdrop for a premier karate tournament featuring top clubs: ${topClubs || 'Elite Dojos'}. Dark geometric arena architecture, dramatic gold trophy rim glow, ultra-clean uncluttered central space for standings rows.`;
  }

  const lines = [
    `Create an ultra-premium, cinematic ${ratio} professional sports poster artwork.`,
    `Event: ${eventLine || 'Karate Championship Finals'}.`,
    venueLine ? `Venue / Schedule: ${venueLine}.` : '',
    subject,
    `Visual Style & Lighting: ${styleDesc}. Shot on 85mm cinema lens, dramatic chiaroscuro contrast, ultra-sharp fabric folds on karate gi, realistic volumetric smoke, lens flare, subtle film grain, editorial sports graphic design quality.`,
    options.customNotes?.trim() ? `Extra Art Direction: ${options.customNotes.trim()}` : '',
    textRule,
    data.aka?.photoDataUrl || data.ao?.photoDataUrl || data.champion?.photoDataUrl
      ? 'Tip: Attach the fighter(s) ID Studio photo(s) alongside this prompt so the generator matches their real likeness.'
      : '',
  ].filter(Boolean);

  let prompt = lines.join('\n\n');
  if (options.platform === 'midjourney') {
    prompt += `\n\n--ar ${arFlag} --style raw --v 6.1 --q 2${options.backdropOnly ? ' --no text letters watermark logo' : ''}`;
  } else if (options.platform === 'gemini') {
    prompt = `[Editorial Sports Poster Request]\n\n${prompt}`;
  }
  return prompt;
}
