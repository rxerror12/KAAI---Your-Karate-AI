import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Check,
  Copy,
  Crown,
  Download,
  Flame,
  ImagePlus,
  Share2,
  Sparkles,
  Trash2,
  Trophy,
  Upload,
} from 'lucide-react';
import type { Bout, Bracket, TournamentState } from '../types';
import { getBoutRoundLabel } from '../utils/arenaSync';
import {
  buildAiPosterPrompt,
  type PromptTargetPlatform,
} from '../utils/aiPosterPrompt';
import { buildCertificateVerificationUrl } from '../utils/certVerification';
import {
  computeScheduledSlotTime,
  loadGrandChampionshipConfig,
  subscribeGrandChampionship,
  type GrandChampionshipConfig,
} from '../utils/grandChampionship';
import { SponsorManagerModal } from './SponsorManagerModal';
import { loadAthletePhotos } from '../utils/idCardStudio';
import { loadCertificateSettings } from '../utils/pdfPassesAndCerts';
import {
  buildMatchSocialData,
  copyCanvasToClipboard,
  downloadCanvasPng,
  renderSocialCardToCanvas,
  shareCanvasPng,
  type SocialCardData,
  type SocialCardFormat,
  type SocialCardPreset,
  type SocialCardTemplate,
  type SocialCardTheme,
} from '../utils/socialCardGenerator';
import { computeFighterTournamentStats } from '../utils/taleOfTheTape';
import { calcAge, computeBracketPodium, computeDojoMedalTally } from '../utils/tournament';

interface SocialStudioViewProps {
  state: TournamentState;
  tournamentId?: string | null;
  initialPreset?: SocialCardPreset | null;
  onNotify: (msg: string, type: 'success' | 'error' | 'info') => void;
}

const TEMPLATES: Array<{ id: SocialCardTemplate; label: string; desc: string }> = [
  { id: 'fight-poster', label: 'PPV Fight Poster', desc: 'Split-diagonal red vs blue clash' },
  { id: 'match-result', label: 'Official Result', desc: 'Winner spotlight & final score' },
  { id: 'champion-podium', label: 'Champion Cover', desc: 'Magazine portrait & medal masthead' },
  { id: 'dojo-tally', label: 'Dojo Leaderboard', desc: 'Broadcast medal standings board' },
];

const THEMES: Array<{ id: SocialCardTheme; label: string; swatch: string }> = [
  { id: 'ppv-crimson', label: 'PPV Crimson', swatch: 'bg-[#E11D48] border-[#FCE08B]' },
  { id: 'wkf-royal', label: 'WKF Royal', swatch: 'bg-[#0F1C3A] border-[#F59E0B]' },
  { id: 'gold-gala', label: 'Gold Gala', swatch: 'bg-[#1A140A] border-[#D4AF37]' },
  { id: 'editorial-ivory', label: 'Editorial Ivory', swatch: 'bg-[#F4EFE4] border-[#C81E1E]' },
];

interface BoutOption {
  bout: Bout;
  bracket: Bracket;
  roundLabel: string;
}

export function SocialStudioView({
  state,
  tournamentId,
  initialPreset,
  onNotify,
}: SocialStudioViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgInputRef = useRef<HTMLInputElement>(null);
  const akaPhotoRef = useRef<HTMLInputElement>(null);
  const aoPhotoRef = useRef<HTMLInputElement>(null);
  const champPhotoRef = useRef<HTMLInputElement>(null);

  const [panelTab, setPanelTab] = useState<'design' | 'prompt'>('design');
  const [template, setTemplate] = useState<SocialCardTemplate>(
    initialPreset?.template ?? 'fight-poster',
  );
  const [format, setFormat] = useState<SocialCardFormat>('portrait');
  const [theme, setTheme] = useState<SocialCardTheme>('ppv-crimson');
  const [showQr, setShowQr] = useState(true);
  const [showPhotos, setShowPhotos] = useState(true);
  const [showSponsors, setShowSponsors] = useState(true);
  const [showStats, setShowStats] = useState(true);
  const [backdropStrength, setBackdropStrength] = useState(82);

  const [customBgDataUrl, setCustomBgDataUrl] = useState<string | null>(null);
  const [akaPhotoOverride, setAkaPhotoOverride] = useState<string | null>(null);
  const [aoPhotoOverride, setAoPhotoOverride] = useState<string | null>(null);
  const [champPhotoOverride, setChampPhotoOverride] = useState<string | null>(null);

  const [selectedBoutId, setSelectedBoutId] = useState<string>(initialPreset?.boutId ?? '');
  const [selectedBracketId, setSelectedBracketId] = useState<string>(initialPreset?.bracketId ?? '');
  const [selectedPlace, setSelectedPlace] = useState<'gold' | 'silver' | 'bronze'>(
    initialPreset?.place ?? 'gold',
  );

  // AI Prompt Studio state
  const [promptPlatform, setPromptPlatform] = useState<PromptTargetPlatform>('chatgpt');
  const [backdropOnlyPrompt, setBackdropOnlyPrompt] = useState(true);
  const [extraPromptNotes, setExtraPromptNotes] = useState('');
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  const [rendering, setRendering] = useState(false);
  const [copied, setCopied] = useState(false);
  const [batchExporting, setBatchExporting] = useState(false);

  const [sponsorModalOpen, setSponsorModalOpen] = useState(false);
  const [galaConfig, setGalaConfig] = useState<GrandChampionshipConfig>(() =>
    loadGrandChampionshipConfig(tournamentId),
  );
  const certSettings = useMemo(() => loadCertificateSettings(), []);
  const photos = useMemo(() => loadAthletePhotos(), []);
  const dojoRows = useMemo(() => computeDojoMedalTally(state.brackets), [state.brackets]);

  useEffect(() => {
    setGalaConfig(loadGrandChampionshipConfig(tournamentId));
    return subscribeGrandChampionship(tournamentId, setGalaConfig);
  }, [tournamentId]);

  const boutOptions = useMemo<BoutOption[]>(() => {
    const list: BoutOption[] = [];
    for (const br of state.brackets) {
      const totalRounds = br.rounds.length;
      for (const round of br.rounds) {
        for (const bout of round) {
          if (!bout.isBye && bout.aka && bout.ao) {
            list.push({ bracket: br, bout, roundLabel: getBoutRoundLabel(bout, totalRounds) });
          }
        }
      }
      for (const bout of [...(br.repechageA ?? []), ...(br.repechageB ?? [])]) {
        if (!bout.isBye && bout.aka && bout.ao) {
          list.push({
            bracket: br,
            bout,
            roundLabel: bout.isRepechageBronze ? 'Bronze Medal Match' : 'Repechage',
          });
        }
      }
    }
    return list;
  }, [state.brackets]);

  const podiumBrackets = useMemo(
    () =>
      state.brackets
        .map((br) => ({ bracket: br, podium: computeBracketPodium(br) }))
        .filter((row) => Boolean(row.podium.gold)),
    [state.brackets],
  );

  useEffect(() => {
    if (!initialPreset) return;
    setTemplate(initialPreset.template);
    if (initialPreset.boutId) setSelectedBoutId(initialPreset.boutId);
    if (initialPreset.bracketId) setSelectedBracketId(initialPreset.bracketId);
    if (initialPreset.place) setSelectedPlace(initialPreset.place);
  }, [initialPreset]);

  useEffect(() => {
    if (!selectedBoutId && boutOptions.length > 0) {
      const finalBout = boutOptions.find((b) => /final/i.test(b.roundLabel));
      setSelectedBoutId((finalBout ?? boutOptions[0]).bout.id);
    }
  }, [boutOptions, selectedBoutId]);

  useEffect(() => {
    if (!selectedBracketId && podiumBrackets.length > 0) {
      setSelectedBracketId(podiumBrackets[0].bracket.id);
    }
  }, [podiumBrackets, selectedBracketId]);

  const activeCardData = useMemo<SocialCardData>(() => {
    const baseMeta = {
      tournamentTitle: certSettings.tournamentTitle,
      eventDate: certSettings.eventDate,
      venueOrRing: galaConfig.centerRingName,
      sponsors: galaConfig.sponsors,
      customBgDataUrl,
    };

    if (template === 'match-result' || template === 'fight-poster') {
      const found = boutOptions.find((o) => o.bout.id === selectedBoutId) ?? boutOptions[0];
      if (!found) {
        return {
          ...baseMeta,
          divisionName: 'Generate Brackets to Load Real Bouts',
          discipline: 'kumite',
          roundLabel: 'NO MATCH SELECTED',
          aka: {
            name: 'AKA Fighter',
            dojo: 'Pending Bracket',
            score: 0,
            photoDataUrl: akaPhotoOverride,
          },
          ao: {
            name: 'AO Fighter',
            dojo: 'Pending Bracket',
            score: 0,
            photoDataUrl: aoPhotoOverride,
          },
        };
      }
      const queueIdx = galaConfig.queue.findIndex((q) => q.boutId === found.bout.id);
      const scheduledTime =
        queueIdx >= 0
          ? computeScheduledSlotTime(galaConfig.galaStartTime, queueIdx, galaConfig.avgBoutMinutes)
          : undefined;
      const qrUrl =
        found.bout.winner && found.bracket
          ? buildCertificateVerificationUrl(
              {
                athleteName: found.bout.winner.name,
                dojo: found.bout.winner.dojo,
                divisionName: found.bracket.divisionName,
                discipline: found.bracket.discipline,
                placeKey: 'gold',
                placeLabel: `${found.roundLabel} Winner`,
                recipientType: 'winner',
              },
              certSettings,
            )
          : typeof window !== 'undefined'
            ? window.location.origin
            : null;
      return buildMatchSocialData(
        found.bracket,
        found.bout,
        state.brackets,
        state.athletes,
        found.roundLabel,
        {
          ...baseMeta,
          scheduledTime,
          photos,
          qrUrl,
          akaPhotoOverride,
          aoPhotoOverride,
        },
      );
    }

    if (template === 'champion-podium') {
      const found =
        podiumBrackets.find((p) => p.bracket.id === selectedBracketId) ?? podiumBrackets[0];
      if (!found) {
        return {
          ...baseMeta,
          divisionName: 'Championship Division',
          discipline: 'kata',
          medalPlace: selectedPlace,
          champion: {
            name: 'Champion Name',
            dojo: 'Complete a Final',
            photoDataUrl: champPhotoOverride,
          },
        };
      }
      const competitor =
        selectedPlace === 'gold'
          ? found.podium.gold
          : selectedPlace === 'silver'
            ? found.podium.silver
            : found.podium.bronze1 ?? found.podium.bronze2;
      const placeLabel =
        selectedPlace === 'gold'
          ? '1st Place (Gold Medal)'
          : selectedPlace === 'silver'
            ? '2nd Place (Silver Medal)'
            : '3rd Place (Bronze Medal)';
      const stats = competitor
        ? computeFighterTournamentStats(state.brackets, competitor.id, competitor.name, competitor.dojo)
        : null;
      const ath = competitor ? state.athletes.find((a) => a.id === competitor.id) : undefined;
      const age = ath?.dob ? calcAge(ath.dob) : null;
      const qrUrl = competitor
        ? buildCertificateVerificationUrl(
            {
              athleteName: competitor.name,
              dojo: competitor.dojo,
              divisionName: found.bracket.divisionName,
              discipline: found.bracket.discipline,
              placeKey: selectedPlace,
              placeLabel,
              recipientType: 'winner',
            },
            certSettings,
          )
        : null;
      return {
        ...baseMeta,
        divisionName: found.bracket.divisionName,
        discipline: found.bracket.discipline,
        medalPlace: selectedPlace,
        champion: competitor
          ? {
              id: competitor.id,
              name: competitor.name,
              dojo: competitor.dojo,
              photoDataUrl: champPhotoOverride ?? photos[competitor.id] ?? null,
              wins: stats?.wins,
              losses: stats?.losses,
              points: stats?.pointsScored,
              ippons: stats?.ippons,
              statsSummary: stats
                ? `${stats.wins}-${stats.losses} Record · ${stats.pointsScored} PTS · ${stats.ippons} Ippons`
                : undefined,
              ageWeightLine: [age !== null ? `${age} yrs` : '', ath?.weight ? `${ath.weight} kg` : '']
                .filter(Boolean)
                .join(' · '),
            }
          : { name: 'TBD', dojo: 'Pending' },
        qrUrl,
      };
    }

    return {
      ...baseMeta,
      divisionName: `${dojoRows.length} Participating Clubs`,
      dojoRows,
      qrUrl: typeof window !== 'undefined' ? window.location.origin : null,
    };
  }, [
    template,
    boutOptions,
    selectedBoutId,
    podiumBrackets,
    selectedBracketId,
    selectedPlace,
    dojoRows,
    certSettings,
    galaConfig,
    photos,
    customBgDataUrl,
    akaPhotoOverride,
    aoPhotoOverride,
    champPhotoOverride,
    state.brackets,
    state.athletes,
  ]);

  const generatedPrompt = useMemo(
    () =>
      buildAiPosterPrompt(activeCardData, {
        template,
        format,
        theme,
        platform: promptPlatform,
        backdropOnly: backdropOnlyPrompt,
        customNotes: extraPromptNotes,
      }),
    [activeCardData, template, format, theme, promptPlatform, backdropOnlyPrompt, extraPromptNotes],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    setRendering(true);
    void renderSocialCardToCanvas(canvas, activeCardData, {
      template,
      format,
      theme,
      showQr,
      showPhotos,
      showSponsors,
      showStats,
      backdropStrength,
    }).finally(() => {
      if (!cancelled) setRendering(false);
    });
    return () => {
      cancelled = true;
    };
  }, [activeCardData, template, format, theme, showQr, showPhotos, showSponsors, showStats, backdropStrength]);

  function handleFileToState(
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (val: string | null) => void,
    label: string,
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setter(String(reader.result ?? ''));
      onNotify(`Loaded ${label}.`, 'success');
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  function currentFileName() {
    const slug = (activeCardData.champion?.name || activeCardData.aka?.name || activeCardData.divisionName || template)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    return `kaai-poster-${template}-${format}-${slug || 'event'}.png`;
  }

  function handleDownload() {
    if (!canvasRef.current) return;
    downloadCanvasPng(canvasRef.current, currentFileName());
    onNotify('Downloaded high-DPI sports poster PNG.', 'success');
  }

  async function handleCopy() {
    if (!canvasRef.current) return;
    const ok = await copyCanvasToClipboard(canvasRef.current);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      onNotify('Copied poster PNG to clipboard.', 'success');
    } else {
      onNotify('Clipboard image copy unavailable in this browser. Use Download PNG.', 'info');
    }
  }

  async function handleShare() {
    if (!canvasRef.current) return;
    const res = await shareCanvasPng(
      canvasRef.current,
      certSettings.tournamentTitle,
      currentFileName(),
    );
    if (res === 'unsupported') {
      handleDownload();
      onNotify('Direct share unavailable — downloaded PNG instead.', 'info');
    }
  }

  async function handleCopyPrompt() {
    try {
      await navigator.clipboard.writeText(generatedPrompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 2000);
      onNotify('Copied pre-built sports poster prompt to clipboard!', 'success');
    } catch {
      onNotify('Select and copy the prompt text manually.', 'info');
    }
  }

  async function handleBatchDownloadAllPodiums() {
    if (podiumBrackets.length === 0) {
      onNotify('No completed podiums available yet.', 'info');
      return;
    }
    setBatchExporting(true);
    try {
      const offscreen = document.createElement('canvas');
      let count = 0;
      for (const { bracket, podium } of podiumBrackets) {
        if (!podium.gold) continue;
        const stats = computeFighterTournamentStats(
          state.brackets,
          podium.gold.id,
          podium.gold.name,
          podium.gold.dojo,
        );
        const data: SocialCardData = {
          tournamentTitle: certSettings.tournamentTitle,
          eventDate: certSettings.eventDate,
          venueOrRing: galaConfig.centerRingName,
          divisionName: bracket.divisionName,
          discipline: bracket.discipline,
          medalPlace: 'gold',
          champion: {
            id: podium.gold.id,
            name: podium.gold.name,
            dojo: podium.gold.dojo,
            photoDataUrl: photos[podium.gold.id] ?? null,
            statsSummary: `${stats.wins}-${stats.losses} Record · ${stats.pointsScored} PTS`,
          },
          sponsors: galaConfig.sponsors,
          qrUrl: buildCertificateVerificationUrl(
            {
              athleteName: podium.gold.name,
              dojo: podium.gold.dojo,
              divisionName: bracket.divisionName,
              discipline: bracket.discipline,
              placeKey: 'gold',
              placeLabel: '1st Place (Gold Medal)',
              recipientType: 'winner',
            },
            certSettings,
          ),
          customBgDataUrl,
        };
        await renderSocialCardToCanvas(offscreen, data, {
          template: 'champion-podium',
          format,
          theme,
          showQr,
          showPhotos,
          showSponsors,
          showStats,
          backdropStrength,
        });
        const slug = bracket.divisionName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        downloadCanvasPng(offscreen, `kaai-champion-${slug}.png`);
        count++;
        await new Promise((r) => setTimeout(r, 120));
      }
      onNotify(`Exported ${count} champion posters.`, 'success');
    } finally {
      setBatchExporting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#8A692B] dark:text-[#D4AF37]">
            <Flame className="w-3.5 h-3.5" />
            Pro Sports Poster Compositor
          </div>
          <h1 className="text-[26px] md:text-[30px] font-bold tracking-tight text-[#27251F] dark:text-[#F5F2EB] mt-0.5">
            Social &amp; Press Studio
          </h1>
          <p className="text-[13px] text-[#716D65] dark:text-[#A8A298] mt-1">
            PPV-style diagonal clash posters, magazine champion covers, Tale-of-the-Tape stats &amp; pre-built AI prompts from real athlete profiles.
          </p>
        </div>

        <button
          type="button"
          disabled={batchExporting || podiumBrackets.length === 0}
          onClick={() => void handleBatchDownloadAllPodiums()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] hover:border-[#D4AF37] disabled:opacity-45 text-xs font-semibold text-[#27251F] dark:text-[#F5F2EB]"
        >
          <Trophy className="w-3.5 h-3.5 text-[#8A692B] dark:text-[#D4AF37]" />
          {batchExporting
            ? 'Exporting...'
            : `Download All Champions (${podiumBrackets.length})`}
        </button>
      </div>

      <div className="grid xl:grid-cols-12 gap-6 items-start">
        {/* LEFT CONTROL COLUMN */}
        <div className="xl:col-span-5 space-y-4">
          {/* STUDIO / AI PROMPT SWITCH */}
          <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#F1EDE4] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] text-xs font-bold">
            <button
              type="button"
              onClick={() => setPanelTab('design')}
              className={`py-2 rounded-lg transition-colors ${
                panelTab === 'design'
                  ? 'bg-[#27251F] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10]'
                  : 'text-[#716D65] dark:text-[#9CA3AF]'
              }`}
            >
              Poster Designer
            </button>
            <button
              type="button"
              onClick={() => setPanelTab('prompt')}
              className={`py-2 rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors ${
                panelTab === 'prompt'
                  ? 'bg-[#27251F] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10]'
                  : 'text-[#716D65] dark:text-[#9CA3AF]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              AI Poster Prompt
            </button>
          </div>

          {panelTab === 'design' ? (
            <>
              <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4 space-y-3 text-xs">
                <div className="font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB]">
                  1. Poster Archetype
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {TEMPLATES.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTemplate(t.id)}
                      className={`text-left rounded-xl border p-3 transition-colors ${
                        template === t.id
                          ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] dark:border-[#D4AF37]'
                          : 'bg-[#FFFFFF] dark:bg-[#1C1F26] border-[#E8E2D8] dark:border-[#262A33]'
                      }`}
                    >
                      <div className="font-bold text-[#27251F] dark:text-[#F5F2EB]">{t.label}</div>
                      <div className="text-[11px] text-[#716D65] dark:text-[#A8A298] mt-0.5">
                        {t.desc}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4 space-y-3 text-xs">
                <div className="font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB]">
                  2. Matchup &amp; Fighter Photos
                </div>

                {(template === 'match-result' || template === 'fight-poster') && (
                  <div className="space-y-2.5">
                    <select
                      value={selectedBoutId}
                      onChange={(e) => setSelectedBoutId(e.target.value)}
                      className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB]"
                    >
                      {boutOptions.length === 0 ? (
                        <option value="">No matches generated yet (generate brackets first)</option>
                      ) : (
                        boutOptions.map((o) => (
                          <option key={o.bout.id} value={o.bout.id}>
                            {o.bracket.divisionName} · {o.roundLabel}: {o.bout.aka?.name} vs {o.bout.ao?.name}
                          </option>
                        ))
                      )}
                    </select>

                    {boutOptions.length > 0 && activeCardData.aka && activeCardData.ao && (
                      <div className="rounded-xl bg-[#F7F4ED] dark:bg-[#0C0D10] border border-[#E8E2D8] dark:border-[#262A33] px-3 py-2 text-[11px] space-y-1">
                        <div className="font-bold text-[#8A692B] dark:text-[#D4AF37] uppercase tracking-wider text-[10px]">
                          Live Match &amp; Athlete Stats Loaded
                        </div>
                        <div className="text-[#27251F] dark:text-[#E5E7EB]">
                          <strong className="text-[#C83E35] dark:text-[#FDA4AF]">AKA:</strong> {activeCardData.aka.name}
                          {activeCardData.aka.statsSummary ? ` · ${activeCardData.aka.statsSummary}` : ''}
                          {activeCardData.aka.ageWeightLine ? ` · ${activeCardData.aka.ageWeightLine}` : ''}
                        </div>
                        <div className="text-[#27251F] dark:text-[#E5E7EB]">
                          <strong className="text-[#1D4ED8] dark:text-[#93C5FD]">AO:</strong> {activeCardData.ao.name}
                          {activeCardData.ao.statsSummary ? ` · ${activeCardData.ao.statsSummary}` : ''}
                          {activeCardData.ao.ageWeightLine ? ` · ${activeCardData.ao.ageWeightLine}` : ''}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => akaPhotoRef.current?.click()}
                        className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#FCEEEC] dark:bg-[#261215] border border-[#E11D48]/35 text-[#9F1239] dark:text-[#FDA4AF] font-bold"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {akaPhotoOverride ? 'Replace AKA Photo' : 'AKA Action Photo'}
                      </button>
                      <button
                        type="button"
                        onClick={() => aoPhotoRef.current?.click()}
                        className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg bg-[#EDF3FC] dark:bg-[#0F1B33] border border-[#2563EB]/35 text-[#1D4ED8] dark:text-[#93C5FD] font-bold"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        {aoPhotoOverride ? 'Replace AO Photo' : 'AO Action Photo'}
                      </button>
                      <input
                        ref={akaPhotoRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handleFileToState(e, setAkaPhotoOverride, 'AKA fighter photo')}
                      />
                      <input
                        ref={aoPhotoRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handleFileToState(e, setAoPhotoOverride, 'AO fighter photo')}
                      />
                    </div>
                  </div>
                )}

                {template === 'champion-podium' && (
                  <div className="space-y-2.5">
                    <select
                      value={selectedBracketId}
                      onChange={(e) => setSelectedBracketId(e.target.value)}
                      className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB]"
                    >
                      {podiumBrackets.length === 0 ? (
                        <option value="">No completed podiums yet</option>
                      ) : (
                        podiumBrackets.map(({ bracket }) => (
                          <option key={bracket.id} value={bracket.id}>
                            {bracket.divisionName} ({bracket.discipline.toUpperCase()})
                          </option>
                        ))
                      )}
                    </select>
                    <div className="grid grid-cols-3 gap-2">
                      {(['gold', 'silver', 'bronze'] as const).map((pl) => (
                        <button
                          key={pl}
                          type="button"
                          onClick={() => setSelectedPlace(pl)}
                          className={`py-2 rounded-lg border font-bold uppercase text-[11px] inline-flex items-center justify-center gap-1 ${
                            selectedPlace === pl
                              ? 'bg-[#B9954D] dark:bg-[#D4AF37] border-transparent text-white dark:text-[#0C0D10]'
                              : 'bg-[#FFFFFF] dark:bg-[#1C1F26] border-[#E8E2D8] dark:border-[#262A33]'
                          }`}
                        >
                          <Award className="w-3 h-3" />
                          {pl}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => champPhotoRef.current?.click()}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] font-semibold"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      {champPhotoOverride ? 'Replace Champion Portrait' : 'Upload Hero Portrait'}
                    </button>
                    <input
                      ref={champPhotoRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleFileToState(e, setChampPhotoOverride, 'champion portrait')}
                    />
                  </div>
                )}

                {template === 'dojo-tally' && (
                  <p className="text-[#716D65] dark:text-[#A8A298]">
                    Automatically ranks {dojoRows.length} dojo(s) by Gold, Silver, Bronze, and championship points.
                  </p>
                )}
              </div>

              <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4 space-y-3 text-xs">
                <div className="font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB]">
                  3. Aspect Ratio, Art Direction &amp; Backdrop
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'portrait', label: 'IG Poster', sub: '4:5 · 1080×1350' },
                      { id: 'square', label: 'Square', sub: '1:1 · 1080×1080' },
                      { id: 'story', label: 'Story / Reel', sub: '9:16 · 1080×1920' },
                    ] as const
                  ).map((fmt) => (
                    <button
                      key={fmt.id}
                      type="button"
                      onClick={() => setFormat(fmt.id)}
                      className={`p-2 rounded-xl border text-center ${
                        format === fmt.id
                          ? 'bg-[#F5F0E5] dark:bg-[#1C1810] border-[#B9954D] dark:border-[#D4AF37]'
                          : 'bg-[#FFFFFF] dark:bg-[#1C1F26] border-[#E8E2D8] dark:border-[#262A33]'
                      }`}
                    >
                      <div className="font-bold text-[#27251F] dark:text-[#F5F2EB]">{fmt.label}</div>
                      <div className="text-[9px] font-mono-tabular text-[#716D65] dark:text-[#A8A298]">
                        {fmt.sub}
                      </div>
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {THEMES.map((th) => (
                    <button
                      key={th.id}
                      type="button"
                      onClick={() => setTheme(th.id)}
                      className={`px-2.5 py-2 rounded-xl border flex items-center gap-2 ${
                        theme === th.id
                          ? 'border-[#D4AF37] bg-[#F5F0E5] dark:bg-[#1C1810] font-bold'
                          : 'border-[#E8E2D8] dark:border-[#262A33] bg-[#FFFFFF] dark:bg-[#1C1F26]'
                      }`}
                    >
                      <span className={`w-4 h-4 rounded-full border-2 shrink-0 ${th.swatch}`} />
                      <span className="truncate">{th.label}</span>
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={showPhotos} onChange={(e) => setShowPhotos(e.target.checked)} className="accent-[#D4AF37]" />
                    Fighter Photos
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={showStats} onChange={(e) => setShowStats(e.target.checked)} className="accent-[#D4AF37]" />
                    Tale-of-the-Tape
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={showSponsors} onChange={(e) => setShowSponsors(e.target.checked)} className="accent-[#D4AF37]" />
                    Sponsors
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={showQr} onChange={(e) => setShowQr(e.target.checked)} className="accent-[#D4AF37]" />
                    Verify QR
                  </label>
                  <button
                    type="button"
                    onClick={() => setSponsorModalOpen(true)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#D4AF37]/60 text-[11px] font-bold text-[#8A692B] dark:text-[#D4AF37] hover:bg-[#D4AF37]/10"
                  >
                    <Crown className="w-3 h-3" />
                    Manage Sponsors ({galaConfig.sponsors.length})
                  </button>
                </div>

                <div className="pt-2 border-t border-[#EEE9E0] dark:border-[#262A33] space-y-2">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => bgInputRef.current?.click()}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-[9px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] hover:border-[#D4AF37] font-semibold"
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      {customBgDataUrl ? 'Replace AI Artwork Backdrop' : 'Drop AI Artwork Backdrop'}
                    </button>
                    {customBgDataUrl && (
                      <button
                        type="button"
                        onClick={() => setCustomBgDataUrl(null)}
                        className="p-2 rounded-lg text-[#716D65] hover:text-[#C83E35]"
                        title="Remove custom backdrop"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <input
                      ref={bgInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => handleFileToState(e, setCustomBgDataUrl, 'custom AI backdrop')}
                    />
                  </div>
                  {customBgDataUrl && (
                    <div className="flex items-center gap-3 text-[11px] text-[#716D65] dark:text-[#A8A298]">
                      <span>Backdrop Visibility</span>
                      <input
                        type="range"
                        min={20}
                        max={100}
                        value={backdropStrength}
                        onChange={(e) => setBackdropStrength(Number(e.target.value))}
                        className="flex-1 accent-[#D4AF37]"
                      />
                      <span className="font-mono-tabular w-9 text-right">{backdropStrength}%</span>
                    </div>
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-4 space-y-3.5 text-xs">
              <div>
                <div className="font-extrabold uppercase tracking-wider text-[#27251F] dark:text-[#F5F2EB] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#D4AF37]" />
                  Pre-Built AI Poster Prompt
                </div>
                <p className="text-[11px] text-[#716D65] dark:text-[#A8A298] mt-1">
                  Auto-filled from your selected fighter profile(s), record, points, ippons, dojo, division, and arena. Copy into ChatGPT, Midjourney, or Gemini—then drop the generated artwork back under <strong>Drop AI Artwork Backdrop</strong> so names, stats &amp; QR stay razor-sharp.
                </p>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'chatgpt', label: 'ChatGPT' },
                    { id: 'midjourney', label: 'Midjourney' },
                    { id: 'gemini', label: 'Gemini' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPromptPlatform(p.id)}
                    className={`py-1.5 rounded-lg border font-bold ${
                      promptPlatform === p.id
                        ? 'bg-[#27251F] dark:bg-[#D4AF37] border-transparent text-white dark:text-[#0C0D10]'
                        : 'bg-[#FFFFFF] dark:bg-[#1C1F26] border-[#E8E2D8] dark:border-[#262A33]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer text-[11px] font-semibold">
                <input
                  type="checkbox"
                  checked={backdropOnlyPrompt}
                  onChange={(e) => setBackdropOnlyPrompt(e.target.checked)}
                  className="accent-[#D4AF37]"
                />
                Clean Backdrop Mode (no AI text — overlay crisp KAAI names/stats)
              </label>

              <input
                type="text"
                value={extraPromptNotes}
                onChange={(e) => setExtraPromptNotes(e.target.value)}
                placeholder="Optional vibe (e.g. rain drops, lightning, Tokyo dojo night)"
                className="w-full px-3 py-2 rounded-[10px] bg-[#FFFFFF] dark:bg-[#0C0D10] border border-[#D8D0C2] dark:border-[#262A33] text-[#27251F] dark:text-[#F5F2EB]"
              />

              <textarea
                readOnly
                rows={11}
                value={generatedPrompt}
                className="w-full px-3 py-2.5 rounded-xl bg-[#0C0D10] text-[#F5F2EB] border border-[#262A33] font-mono text-[11px] leading-relaxed resize-y"
              />

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyPrompt()}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] font-bold"
                >
                  {copiedPrompt ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {copiedPrompt ? 'Copied Prompt' : 'Copy AI Poster Prompt'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPanelTab('design');
                    setTimeout(() => bgInputRef.current?.click(), 50);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] font-semibold"
                >
                  <ImagePlus className="w-4 h-4" />
                  Use Art
                </button>
              </div>
            </div>
          )}

          {/* EXPORT ACTIONS */}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleDownload}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-[10px] bg-[#B9954D] dark:bg-[#D4AF37] text-white dark:text-[#0C0D10] text-xs font-bold hover:opacity-90"
            >
              <Download className="w-4 h-4" />
              Download Poster PNG
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-xs font-semibold"
            >
              {copied ? <Check className="w-4 h-4 text-[#32835C]" /> : <Copy className="w-4 h-4" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={() => void handleShare()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-[10px] bg-[#FFFFFF] dark:bg-[#1C1F26] border border-[#D8D0C2] dark:border-[#262A33] text-xs font-semibold"
            >
              <Share2 className="w-4 h-4" />
              Share
            </button>
          </div>
        </div>

        {/* LIVE POSTER PREVIEW */}
        <div className="xl:col-span-7 rounded-2xl bg-[#FFFDF9] dark:bg-[#14161B] border border-[#E8E2D8] dark:border-[#262A33] p-5 flex flex-col items-center">
          <div className="w-full flex items-center justify-between mb-3 text-xs">
            <span className="font-bold text-[#716D65] dark:text-[#A8A298]">
              Live {format === 'story' ? '1080 × 1920' : format === 'portrait' ? '1080 × 1350' : '1080 × 1080'} Sports Poster
            </span>
            {rendering && (
              <span className="text-[#8A692B] dark:text-[#D4AF37] font-semibold">Rendering...</span>
            )}
          </div>
          <div className="w-full flex justify-center bg-[#060709] rounded-2xl p-3 border border-[#262A33]">
            <canvas
              ref={canvasRef}
              className={`rounded-xl shadow-2xl ${
                format === 'story'
                  ? 'h-[660px] w-auto max-w-full'
                  : format === 'portrait'
                    ? 'h-[620px] w-auto max-w-full'
                    : 'w-full max-w-[540px] h-auto'
              }`}
            />
          </div>
        </div>
      </div>

      <SponsorManagerModal
        open={sponsorModalOpen}
        config={galaConfig}
        tournamentId={tournamentId}
        onConfigChange={setGalaConfig}
        onClose={() => setSponsorModalOpen(false)}
        onNotify={onNotify}
      />
    </div>
  );
}
