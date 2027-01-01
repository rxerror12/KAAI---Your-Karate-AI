let audioCtx: AudioContext | null = null;
let cachedVoices: SpeechSynthesisVoice[] = [];
let voiceListenerBound = false;
let lastTtsSpeakAt = 0;
let ttsEchoUntil = 0;

export function getLastTtsSpeakAt(): number {
  return lastTtsSpeakAt;
}

/**
 * Bounded echo-suppression flag so Chrome's stuck `speechSynthesis.speaking` bug
 * can never permanently mute voice commands.
 */
export function isTtsEchoWindowActive(): boolean {
  return Date.now() < ttsEchoUntil;
}

function refreshVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  try {
    const list = window.speechSynthesis.getVoices();
    if (list.length > 0) {
      cachedVoices = list;
    }
    if (!voiceListenerBound && typeof window.speechSynthesis.addEventListener === 'function') {
      voiceListenerBound = true;
      window.speechSynthesis.addEventListener('voiceschanged', () => {
        const updated = window.speechSynthesis.getVoices();
        if (updated.length > 0) cachedVoices = updated;
      });
    }
  } catch {
    // Ignore speech synthesis errors
  }
  return cachedVoices.length > 0 ? cachedVoices : [];
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  refreshVoices();
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  return audioCtx;
}

export function playTone(
  frequency: number,
  durationMs: number,
  startOffsetSec = 0,
  volume = 0.25,
  type: OscillatorType = 'sine',
): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const startTime = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(frequency, startTime);

  gain.gain.setValueAtTime(0.001, startTime);
  gain.gain.exponentialRampToValueAtTime(volume, startTime + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.001, startTime + durationMs / 1000);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(startTime);
  osc.stop(startTime + durationMs / 1000 + 0.02);
}

/**
 * Distinct short double-beep signaling Atoshi Baraku (final seconds of bout).
 */
export function playAtoshiBarakuBeep(): void {
  playTone(1046.5, 180, 0, 0.3, 'triangle');
  playTone(1318.5, 240, 0.22, 0.32, 'triangle');
}

/**
 * Crisp 880Hz-1000Hz double-tone electronic buzzer signaling WKF 2-judge Yame consensus.
 */
export function playWkfConsensusYameBeep(): void {
  playTone(880, 130, 0, 0.32, 'square');
  playTone(1000, 190, 0.15, 0.34, 'square');
}

/**
 * Sustained two-pulse horn/beep signaling end of a round or bout.
 */
export function playTimeUpBuzzer(): void {
  playTone(880, 220, 0, 0.34, 'sawtooth');
  playTone(587.33, 560, 0.24, 0.36, 'sawtooth');
}

/**
 * Clean broadcast intro stinger played when launching a Fight Card Walkout.
 */
export function playWalkoutStinger(): void {
  playTone(220, 260, 0, 0.2, 'triangle');
  playTone(329.63, 280, 0.09, 0.2, 'triangle');
  playTone(440, 420, 0.18, 0.24, 'sine');
  playTone(659.25, 520, 0.28, 0.22, 'sine');
}

/**
 * Ultra-short (<10ms attack) confirmation tone for hands-free voice scoreboard commands.
 */
export function playVoiceAckTone(
  kind: 'aka' | 'ao' | 'clock' | 'undo' | 'error',
): void {
  if (kind === 'aka') {
    playTone(987.77, 75, 0, 0.2, 'triangle');
    playTone(1318.51, 95, 0.065, 0.22, 'triangle');
  } else if (kind === 'ao') {
    playTone(783.99, 75, 0, 0.2, 'triangle');
    playTone(1046.5, 95, 0.065, 0.22, 'triangle');
  } else if (kind === 'clock') {
    playTone(1174.66, 90, 0, 0.22, 'sine');
  } else if (kind === 'undo') {
    playTone(659.25, 80, 0, 0.18, 'sine');
    playTone(493.88, 110, 0.07, 0.18, 'sine');
  } else {
    playTone(320, 130, 0, 0.15, 'sawtooth');
  }
}

/**
 * Pre-warms the Web Audio context so confirmation chirps fire with <10ms latency.
 */
export function warmUpAudioContext(): void {
  getAudioContext();
}

/**
 * Finds the best Indian English / Hindi-accented voice available on the system.
 */
function pickIndianVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  if (voices.length === 0) return null;

  const indianVoiceNames = [
    'ravi',
    'heera',
    'priya',
    'neerja',
    'prabhat',
    'swara',
    'madhur',
    'aditi',
    'raveena',
    'lekha',
    'rishabh',
    'isha',
    'kavya',
    'india',
  ];

  // 1. Explicit en-IN voice
  const enIn = voices.find((v) => v.lang.toLowerCase().replace('_', '-') === 'en-in');
  if (enIn) return enIn;

  // 2. Named Indian voice with English support
  const namedEn = voices.find(
    (v) =>
      v.lang.toLowerCase().startsWith('en') &&
      indianVoiceNames.some((n) => v.name.toLowerCase().includes(n)),
  );
  if (namedEn) return namedEn;

  // 3. hi-IN voice (handles Indian proper nouns very naturally)
  const hiIn = voices.find((v) => v.lang.toLowerCase().replace('_', '-').startsWith('hi'));
  if (hiIn) return hiIn;

  // 4. Any named Indian voice
  const namedAny = voices.find((v) =>
    indianVoiceNames.some((n) => v.name.toLowerCase().includes(n)),
  );
  if (namedAny) return namedAny;

  // 5. Fallback to English voice
  return voices.find((v) => v.lang.toLowerCase().startsWith('en')) ?? voices[0] ?? null;
}

export function getAvailableVoicesInfo(): {
  hasIndianVoice: boolean;
  voiceLabel: string;
} {
  const voices = refreshVoices();
  const picked = pickIndianVoice(voices);
  if (!picked) {
    return { hasIndianVoice: false, voiceLabel: 'System Default (en-IN)' };
  }
  const isIndian =
    picked.lang.toLowerCase().includes('-in') ||
    picked.lang.toLowerCase().startsWith('hi') ||
    /india|ravi|heera|priya|neerja|prabhat|swara|madhur|aditi|raveena|lekha/i.test(picked.name);
  return {
    hasIndianVoice: isIndian,
    voiceLabel: `${picked.name} (${picked.lang})`,
  };
}

const JAPANESE_REFEREE_PHRASES: Record<string, { jp: string; phonetic: string }> = {
  'shobu hajime': { jp: 'しょうぶはじめ！', phonetic: 'shoboo hajimay!' },
  'tsuzukete hajime': { jp: 'つづけてはじめ！', phonetic: 'soozooketay hajimay!' },
  tsuzukete: { jp: 'つづけて！', phonetic: 'soozooketay!' },
  hajime: { jp: 'はじめ！', phonetic: 'hajimay!' },
  yame: { jp: 'やめ！', phonetic: 'yahmay!' },
  'atoshi baraku': { jp: 'あとしばらく！', phonetic: 'atoshi barakoo!' },
  'sore made': { jp: 'それまで！', phonetic: 'soray maday!' },
  hikiwake: { jp: 'ひきわけ！', phonetic: 'heekeewahkay!' },
  'aka no kachi': { jp: 'あかのかち！', phonetic: 'aka no kachi!' },
  'ao no kachi': { jp: 'あおのかち！', phonetic: 'ao no kachi!' },
  'aka hansoku': { jp: 'あかはんそく！', phonetic: 'aka hansokoo!' },
  'ao hansoku': { jp: 'あおはんそく！', phonetic: 'ao hansokoo!' },
  'aka chui': { jp: 'あかちゅうい！', phonetic: 'aka chooee!' },
  'ao chui': { jp: 'あおちゅうい！', phonetic: 'ao chooee!' },
  'hansoku chui': { jp: 'はんそくちゅうい！', phonetic: 'hansokoo chooee!' },
  hansoku: { jp: 'はんそく！', phonetic: 'hansokoo!' },
  chui: { jp: 'ちゅうい！', phonetic: 'chooee!' },
  keikoku: { jp: 'けいこく！', phonetic: 'kaykokoo!' },
  mubobi: { jp: 'むぼうび！', phonetic: 'moobobi!' },
  jogai: { jp: 'じょうがい！', phonetic: 'johgai!' },
  hantei: { jp: 'はんてい！', phonetic: 'hantay!' },
  kiken: { jp: 'きけん！', phonetic: 'keeken!' },
  shikkaku: { jp: 'しっかく！', phonetic: 'shikakoo!' },
  'aka shikkaku': { jp: 'あかしっかく！', phonetic: 'aka shikakoo!' },
  'ao shikkaku': { jp: 'あおしっかく！', phonetic: 'ao shikakoo!' },
  senshu: { jp: 'せんしゅ！', phonetic: 'senshoo!' },
  'aka senshu': { jp: 'あかせんしゅ！', phonetic: 'aka senshoo!' },
  'ao senshu': { jp: 'あおせんしゅ！', phonetic: 'ao senshoo!' },
  ippon: { jp: 'いっぽん！', phonetic: 'eepon!' },
  'aka ippon': { jp: 'あかいっぽん！', phonetic: 'aka eepon!' },
  'ao ippon': { jp: 'あおいっぽん！', phonetic: 'ao eepon!' },
  'waza-ari': { jp: 'わざあり！', phonetic: 'wahzah ari!' },
  'waza ari': { jp: 'わざあり！', phonetic: 'wahzah ari!' },
  'aka waza-ari': { jp: 'あかわざあり！', phonetic: 'aka wahzah ari!' },
  'ao waza-ari': { jp: 'あおわざあり！', phonetic: 'ao wahzah ari!' },
  yuko: { jp: 'ゆうこう！', phonetic: 'yookoh!' },
  'aka yuko': { jp: 'あかゆうこう！', phonetic: 'aka yookoh!' },
  'ao yuko': { jp: 'あおゆうこう！', phonetic: 'ao yookoh!' },
  torimasen: { jp: 'とりません！', phonetic: 'torimasen!' },
  aiuchi: { jp: 'あいうち！', phonetic: 'ai oochi!' },
  'sai-shiai': { jp: 'さいしあい！', phonetic: 'sai sheeai!' },
  'sai shiai': { jp: 'さいしあい！', phonetic: 'sai sheeai!' },
};

function pickJapaneseVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const jaVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('ja'));
  if (jaVoices.length === 0) return null;

  const preferredNames = [
    'google 日本語',
    'google japanese',
    'keita',
    'hattori',
    'ichiro',
    'nanami',
    'kyoko',
    'o-ren',
    'haruka',
    'ayumi',
    'sayaka',
  ];

  const exactJaJp = jaVoices.filter(
    (v) => v.lang.toLowerCase().replace('_', '-') === 'ja-jp',
  );
  const pool = exactJaJp.length > 0 ? exactJaJp : jaVoices;

  const named = pool.find((v) =>
    preferredNames.some((n) => v.name.toLowerCase().includes(n)),
  );
  return named ?? pool[0] ?? null;
}

export function getJapaneseVoiceInfo(): {
  hasJapaneseVoice: boolean;
  voiceLabel: string;
} {
  const voices = refreshVoices();
  const ja = pickJapaneseVoice(voices);
  if (ja) {
    return {
      hasJapaneseVoice: true,
      voiceLabel: `${ja.name} (${ja.lang})`,
    };
  }
  const fallback =
    pickIndianVoice(voices) ?? voices.find((v) => v.lang.toLowerCase().startsWith('en'));
  return {
    hasJapaneseVoice: false,
    voiceLabel: fallback
      ? `${fallback.name} (smooth JP fallback)`
      : 'Browser Default (smooth JP fallback)',
  };
}

function formatRefereeSpeech(
  command: string,
  hasJapaneseVoice: boolean,
): { text: string; isJapanese: boolean } {
  const parts = command
    .split(/[.;]+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) {
    return { text: command, isJapanese: false };
  }

  let matchedJapanese = false;
  const converted = parts.map((part) => {
    const key = part.toLowerCase().replace(/\s+/g, ' ');
    const mapped = JAPANESE_REFEREE_PHRASES[key];
    if (mapped) {
      matchedJapanese = true;
      return hasJapaneseVoice ? mapped.jp : mapped.phonetic;
    }

    const roundMatch = key.match(/^round\s+(\d+)$/);
    if (roundMatch) {
      matchedJapanese = true;
      const num = roundMatch[1];
      return hasJapaneseVoice ? `だい${num}かいせん！` : `Round ${num}`;
    }

    return part;
  });

  return {
    text: converted.join(' '),
    isJapanese: matchedJapanese,
  };
}

function isVoiceCommandsEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem('kaai_app_settings_v1');
    if (!raw) return true;
    const parsed = JSON.parse(raw) as { voiceCommandsEnabled?: boolean };
    return parsed.voiceCommandsEnabled !== false;
  } catch {
    return true;
  }
}

/**
 * Speaks a WKF referee command via the browser Web Speech API using fast, crisp Japanese pronunciation.
 */
export function speakRefereeCommand(command: string, enabled: boolean): void {
  if (
    !enabled ||
    !isVoiceCommandsEnabled() ||
    typeof window === 'undefined' ||
    !('speechSynthesis' in window)
  ) {
    return;
  }
  try {
    const synth = window.speechSynthesis;
    if (synth.paused) {
      synth.resume();
    }
    if (synth.speaking || synth.pending) {
      synth.cancel();
    }
    const voices = refreshVoices();
    const jaVoice = pickJapaneseVoice(voices);
    const formatted = formatRefereeSpeech(command, Boolean(jaVoice));

    const utterance = new SpeechSynthesisUtterance(formatted.text);
    utterance.volume = 1.0;

    if (formatted.isJapanese && jaVoice) {
      utterance.voice = jaVoice;
      utterance.lang = 'ja-JP';
      // Crisp, decisive WKF shushin delivery — one rapid fluid call without dragging
      utterance.rate = 1.28;
      utterance.pitch = 1.02;
    } else if (formatted.isJapanese) {
      const fallbackVoice =
        pickIndianVoice(voices) ?? voices.find((v) => v.lang.toLowerCase().startsWith('en'));
      if (fallbackVoice) utterance.voice = fallbackVoice;
      utterance.lang = fallbackVoice?.lang || 'en-IN';
      utterance.rate = 1.22;
      utterance.pitch = 1.0;
    } else {
      const englishVoice =
        pickIndianVoice(voices) ?? voices.find((v) => v.lang.toLowerCase().startsWith('en'));
      if (englishVoice) utterance.voice = englishVoice;
      utterance.lang = englishVoice?.lang || 'en-IN';
      utterance.rate = 1.15;
      utterance.pitch = 1.0;
    }

    const now = Date.now();
    lastTtsSpeakAt = now;
    const estMs = Math.min(2000, Math.max(450, utterance.text.length * 65 + 250));
    ttsEchoUntil = now + estMs;
    utterance.onend = () => {
      ttsEchoUntil = Math.min(ttsEchoUntil, Date.now() + 220);
    };
    utterance.onerror = () => {
      ttsEchoUntil = 0;
    };
    synth.speak(utterance);
  } catch {
    ttsEchoUntil = 0;
    // Ignore speech synthesis errors in restricted environments
  }
}

/**
 * Speaks a tournament callout using Indian English pronunciation (en-IN / hi-IN).
 */
export function speakIndianCallout(
  text: string,
  options?: { rate?: number; pitch?: number; playChime?: boolean; force?: boolean },
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) {
    return false;
  }
  try {
    let enabled = true;
    let voiceCommandsOn = true;
    let defaultRate = 0.92;
    try {
      const raw = window.localStorage.getItem('kaai_app_settings_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as {
          voiceCommandsEnabled?: boolean;
          voiceCalloutsEnabled?: boolean;
          voiceRate?: number;
        };
        if (parsed.voiceCommandsEnabled === false) voiceCommandsOn = false;
        if (parsed.voiceCalloutsEnabled === false && !options?.force) enabled = false;
        if (typeof parsed.voiceRate === 'number') defaultRate = parsed.voiceRate;
      }
    } catch {
      // ignore
    }
    if (!voiceCommandsOn || !enabled) return false;

    if (options?.playChime) {
      playTone(880, 110, 0, 0.16, 'sine');
      playTone(1174.66, 150, 0.12, 0.18, 'sine');
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text.trim());
    utterance.lang = 'en-IN';
    utterance.rate = options?.rate ?? defaultRate;
    utterance.pitch = options?.pitch ?? 1.0;
    utterance.volume = 1.0;

    const voices = refreshVoices();
    const indianVoice = pickIndianVoice(voices);
    if (indianVoice) {
      utterance.voice = indianVoice;
      if (indianVoice.lang) {
        utterance.lang = indianVoice.lang.toLowerCase().startsWith('hi') ? 'hi-IN' : 'en-IN';
      }
    }

    const now = Date.now();
    lastTtsSpeakAt = now;
    const estMs = Math.min(2800, Math.max(600, text.trim().length * 55 + 300));
    ttsEchoUntil = now + estMs;
    utterance.onend = () => {
      ttsEchoUntil = Math.min(ttsEchoUntil, Date.now() + 220);
    };
    utterance.onerror = () => {
      ttsEchoUntil = 0;
    };
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    ttsEchoUntil = 0;
    return false;
  }
}

/**
 * Calls out a single athlete's name (with optional dojo and tatami) in Indian English cadence.
 */
export function announcePlayerName(name: string, dojo?: string, tatami?: string | null): boolean {
  const cleanName = name.trim();
  if (!cleanName) return false;
  const parts = [cleanName];
  if (dojo && dojo.trim() && dojo.trim().toLowerCase() !== 'independent') {
    parts.push(`from ${dojo.trim()}`);
  }
  if (tatami && tatami.trim()) {
    parts.push(`please report to ${tatami.trim()}`);
  }
  return speakIndianCallout(parts.join(', '), { playChime: true });
}

/**
 * Announces an upcoming or active bout matchup with Aka & Ao players in Indian English cadence.
 */
export function announceBoutMatchup(
  bout: {
    number: number;
    aka: { name: string; dojo?: string } | null;
    ao: { name: string; dojo?: string } | null;
  },
  divisionName: string,
  tatami?: string | null,
): boolean {
  const akaName = bout.aka?.name ?? 'Red Corner';
  const aoName = bout.ao?.name ?? 'Blue Corner';
  const matIntro = tatami && tatami.trim() ? `Attention ${tatami.trim()}. ` : '';
  const text = `${matIntro}Bout number ${bout.number}, ${divisionName}. Aka, Red: ${akaName}. Versus Ao, Blue: ${aoName}.`;
  return speakIndianCallout(text, { rate: 0.91, playChime: true });
}
