let audioCtx: AudioContext | null = null;
let cachedVoices: SpeechSynthesisVoice[] = [];
let voiceListenerBound = false;
let lastTtsSpeakAt = 0;

export function getLastTtsSpeakAt(): number {
  return lastTtsSpeakAt;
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
  'shobu hajime': { jp: 'しょうぶ、はじめ！', phonetic: 'Shoh-boo, hah-jee-meh!' },
  'tsuzukete hajime': { jp: 'つづけて、はじめ！', phonetic: 'Tsoo-zoo-keh-teh, hah-jee-meh!' },
  tsuzukete: { jp: 'つづけて！', phonetic: 'Tsoo-zoo-keh-teh!' },
  hajime: { jp: 'はじめ！', phonetic: 'Hah-jee-meh!' },
  yame: { jp: 'やめ！', phonetic: 'Yah-meh!' },
  'atoshi baraku': { jp: 'あと、しばらく！', phonetic: 'Ah-toh-shee bah-rah-koo!' },
  'sore made': { jp: 'それまで！', phonetic: 'Soh-reh mah-deh!' },
  hikiwake: { jp: 'ひきわけ！', phonetic: 'Hee-kee-wah-keh!' },
  'aka no kachi': { jp: 'あかの、かち！', phonetic: 'Ah-kah noh kah-chee!' },
  'ao no kachi': { jp: 'あおの、かち！', phonetic: 'Ah-oh noh kah-chee!' },
  'aka hansoku': { jp: 'あか、はんそく！', phonetic: 'Ah-kah, hahn-soh-koo!' },
  'ao hansoku': { jp: 'あお、はんそく！', phonetic: 'Ah-oh, hahn-soh-koo!' },
  'hansoku chui': { jp: 'はんそく、ちゅうい！', phonetic: 'Hahn-soh-koo choo-ee!' },
  hansoku: { jp: 'はんそく！', phonetic: 'Hahn-soh-koo!' },
  chui: { jp: 'ちゅうい！', phonetic: 'Choo-ee!' },
  hantei: { jp: 'はんてい！', phonetic: 'Hahn-tay!' },
  kiken: { jp: 'きけん！', phonetic: 'Kee-ken!' },
  shikkaku: { jp: 'しっかく！', phonetic: 'Sheek-kah-koo!' },
  'aka shikkaku': { jp: 'あか、しっかく！', phonetic: 'Ah-kah, sheek-kah-koo!' },
  'ao shikkaku': { jp: 'あお、しっかく！', phonetic: 'Ah-oh, sheek-kah-koo!' },
  senshu: { jp: 'せんしゅ！', phonetic: 'Sen-shoo!' },
  ippon: { jp: 'いっぽん！', phonetic: 'Eep-pohn!' },
  'waza-ari': { jp: 'わざあり！', phonetic: 'Wah-zah ah-ree!' },
  'waza ari': { jp: 'わざあり！', phonetic: 'Wah-zah ah-ree!' },
  yuko: { jp: 'ゆうこう！', phonetic: 'Yoo-koh!' },
  'sai-shiai': { jp: 'さいしあい！', phonetic: 'Sai shee-ai!' },
  'sai shiai': { jp: 'さいしあい！', phonetic: 'Sai shee-ai!' },
};

function pickJapaneseVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const jaVoices = voices.filter((v) => v.lang.toLowerCase().startsWith('ja'));
  if (jaVoices.length === 0) return null;

  const preferredNames = [
    'kyoko',
    'o-ren',
    'hattori',
    'nanami',
    'keita',
    'haruka',
    'ichiro',
    'ayumi',
    'sayaka',
    'google 日本語',
    'google japanese',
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
    const key = part.toLowerCase();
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

/**
 * Speaks a referee command via the browser Web Speech API using authentic Japanese pronunciation.
 */
export function speakRefereeCommand(command: string, enabled: boolean): void {
  if (!enabled || typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const voices = refreshVoices();
    const jaVoice = pickJapaneseVoice(voices);
    const formatted = formatRefereeSpeech(command, Boolean(jaVoice));

    const utterance = new SpeechSynthesisUtterance(formatted.text);
    utterance.volume = 1.0;

    if (formatted.isJapanese && jaVoice) {
      utterance.voice = jaVoice;
      utterance.lang = 'ja-JP';
      utterance.rate = 0.96;
      utterance.pitch = 1.02;
    } else if (formatted.isJapanese) {
      const fallbackVoice =
        pickIndianVoice(voices) ?? voices.find((v) => v.lang.toLowerCase().startsWith('en'));
      if (fallbackVoice) utterance.voice = fallbackVoice;
      utterance.lang = fallbackVoice?.lang || 'en-IN';
      utterance.rate = 0.92;
      utterance.pitch = 1.0;
    } else {
      const englishVoice =
        pickIndianVoice(voices) ?? voices.find((v) => v.lang.toLowerCase().startsWith('en'));
      if (englishVoice) utterance.voice = englishVoice;
      utterance.lang = englishVoice?.lang || 'en-IN';
      utterance.rate = 0.96;
      utterance.pitch = 1.0;
    }

    lastTtsSpeakAt = Date.now();
    window.speechSynthesis.speak(utterance);
  } catch {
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
    let defaultRate = 0.92;
    try {
      const raw = window.localStorage.getItem('kaai_app_settings_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as {
          voiceCalloutsEnabled?: boolean;
          voiceRate?: number;
        };
        if (parsed.voiceCalloutsEnabled === false && !options?.force) enabled = false;
        if (typeof parsed.voiceRate === 'number') defaultRate = parsed.voiceRate;
      }
    } catch {
      // ignore
    }
    if (!enabled) return false;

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

    lastTtsSpeakAt = Date.now();
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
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
