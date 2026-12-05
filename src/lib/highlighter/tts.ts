/**
 * tts.ts: Dedicated real-time Text-to-Speech engine for highlighter selection and saved highlights.
 * Normalizes mathematical formulas, LaTeX markup, Unicode scientific symbols, and code syntax
 * into clear, fluent spoken English (similar to Google Translate voice output).
 */

export interface TTSPlayState {
  isSpeaking: boolean;
  activeId: string | null;
  text: string | null;
}

export type TTSStateListener = (state: TTSPlayState) => void;

function parseLaTeXFractions(str: string): string {
  let result = '';
  let i = 0;
  while (i < str.length) {
    if (str.startsWith('\\frac', i)) {
      i += 5;
      while (i < str.length && /\s/.test(str[i])) i++;
      if (str[i] === '{') {
        let depth = 1;
        const numStart = ++i;
        while (i < str.length && depth > 0) {
          if (str[i] === '{') depth++;
          else if (str[i] === '}') depth--;
          i++;
        }
        const num = str.slice(numStart, i - 1);
        while (i < str.length && /\s/.test(str[i])) i++;
        if (str[i] === '{') {
          depth = 1;
          const denStart = ++i;
          while (i < str.length && depth > 0) {
            if (str[i] === '{') depth++;
            else if (str[i] === '}') depth--;
            i++;
          }
          const den = str.slice(denStart, i - 1);
          result += ` fraction ${parseLaTeXFractions(num)} over ${parseLaTeXFractions(den)} `;
          continue;
        } else {
          result += `\\frac{${num}}`;
          continue;
        }
      } else {
        result += '\\frac';
        continue;
      }
    }
    result += str[i];
    i++;
  }
  return result;
}

/**
 * Normalizes mathematical formulas, LaTeX markup, Unicode scientific symbols,
 * units, and code punctuation into clear, natural spoken English suitable for TTS engines.
 */
export function normalizeTextForSpeech(input: string): string {
  if (!input) return '';

  let s = input;

  // 1. Remove Markdown formatting characters
  // Links: [text](url) -> text
  s = s.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  // Images: ![alt](url) -> alt
  s = s.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1');
  // Bold/italic with asterisks: **bold** or *italic*
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
  s = s.replace(/\*([^*]+)\*/g, '$1');
  // Inline code ticks: `code` -> code
  s = s.replace(/`([^`]+)`/g, '$1');
  // Math block delimiters: $$...$$ or $...$
  s = s.replace(/\$\$([\s\S]*?)\$\$/g, ' $1 ');
  s = s.replace(/\$([^$]+)\$/g, ' $1 ');

  // 2. LaTeX text wrappers: \text{...}, \mathrm{...}, \mathbf{...}, \mathit{...}, etc.
  s = s.replace(/\\(?:text|mathrm|mathbf|mathit|mathsf|mathtt|operatorname)\{([^{}]+)\}/g, ' $1 ');

  // 3. Derivatives:
  // \frac{d([A-Za-z])}{d([A-Za-z])} or d([A-Za-z])/d([A-Za-z])
  s = s.replace(/\\frac\{d([A-Za-z])\}\{d([A-Za-z])\}/g, ' d $1 by d $2 ');
  s = s.replace(/\bd([A-Za-z])\/d([A-Za-z])\b/g, ' d $1 by d $2 ');

  // 4. Fractions using recursive bracket parser
  s = parseLaTeXFractions(s);

  // 5. Roots:
  s = s.replace(/\\sqrt\[([^\]]+)\]\{([^{}]+)\}/g, ' $1 root of $2 ');
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, ' square root of $1 ');

  // 6. Temperature, Rates, and Degree Symbols:
  s = s.replace(/\^\{?\\circ\}?\s*(?:\\text\{)?C\/min\}?|°C\/min\b/g, ' degrees Celsius per minute ');
  s = s.replace(/\^\{?\\circ\}?\s*(?:\\text\{)?C\}?|°C\b/g, ' degrees Celsius ');
  s = s.replace(/\^\{?\\circ\}?\s*(?:\\text\{)?F\}?|°F\b/g, ' degrees Fahrenheit ');
  s = s.replace(/\^\{?\\circ\}?|°/g, ' degrees ');

  // 7. Dimensions & Multipliers (run BEFORE isolated × replacement):
  s = s.replace(/~(\d+(?:\.\d+)?)\s*[x×]/g, ' approximately $1 times ');
  s = s.replace(/~(\d+(?:\.\d+)?)/g, ' approximately $1 ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)/g, ' $1 by $2 ');

  // 8. Numeric Ranges (e.g. 1–5 or 100-200):
  s = s.replace(/(\d+)\s*[–—]\s*(\d+)/g, '$1 to $2');

  // 9. Negative Numbers: e.g. -55 -> minus 55
  s = s.replace(/(^|[\s(])-\s*(\d+)/g, '$1 minus $2');

  // 10. Math Operators & Relations (LaTeX & Unicode)
  const mathSymbols: [RegExp, string][] = [
    [/\\le\b|\\leq\b|≤|<=/g, ' is less than or equal to '],
    [/\\ge\b|\\geq\b|≥|>=/g, ' is greater than or equal to '],
    [/\\ne\b|\\neq\b|≠|!=|!==/g, ' is not equal to '],
    [/\\approx\b|≈|~=/g, ' is approximately '],
    [/\\sim\b/g, ' is similar to '],
    [/\\ll\b/g, ' is much less than '],
    [/\\gg\b/g, ' is much greater than '],
    [/\\pm\b|±/g, ' plus or minus '],
    [/\\mp\b|∓/g, ' minus or plus '],
    [/\\times\b|×/g, ' times '],
    [/\\cdot\b|·/g, ' times '],
    [/\\div\b|÷/g, ' divided by '],
    [/\\to\b|\\rightarrow\b|→|=>|->/g, ' leads to '],
    [/\\implies\b|⇒/g, ' implies '],
    [/\\in\b|∈/g, ' in '],
    [/\\notin\b|∉/g, ' not in '],
    [/\\subset\b|⊂/g, ' subset of '],
    [/\\supset\b|⊃/g, ' superset of '],
    [/\\infty\b|∞/g, ' infinity '],
    [/\\propto\b|∝/g, ' proportional to '],
    [/\\sum\b|∑/g, ' sum of '],
    [/\\prod\b|∏/g, ' product of '],
    [/\\int\b|∫/g, ' integral of '],
    [/\\partial\b|∂/g, ' partial derivative '],
    [/\\nabla\b|∇/g, ' del '],
    [/\\forall\b|∀/g, ' for all '],
    [/\\exists\b|∃/g, ' there exists '],
    [/\\ln\b/g, ' natural log of '],
    [/\\log\b/g, ' log of '],
    [/\\sin\b/g, ' sine of '],
    [/\\cos\b/g, ' cosine of '],
    [/\\tan\b/g, ' tangent of '],
    [/\\exp\b/g, ' exponential of '],
    [/\\Delta\b|Δ/g, ' delta '],
    [/\\delta\b|δ/g, ' delta '],
    [/\\gamma\b|γ/g, ' gamma '],
    [/\\Gamma\b|Γ/g, ' gamma '],
    [/\\lambda\b|λ/g, ' lambda '],
    [/\\Lambda\b|Λ/g, ' lambda '],
    [/\\alpha\b|α/g, ' alpha '],
    [/\\beta\b|β/g, ' beta '],
    [/\\varepsilon\b|\\epsilon\b|ε/g, ' epsilon '],
    [/\\theta\b|θ/g, ' theta '],
    [/\\Theta\b|Θ/g, ' theta '],
    [/\\mu\b|μ/g, ' micro '],
    [/\\pi\b|π/g, ' pi '],
    [/\\rho\b|ρ/g, ' rho '],
    [/\\sigma\b|σ/g, ' sigma '],
    [/\\Sigma\b|Σ/g, ' sigma '],
    [/\\tau\b|τ/g, ' tau '],
    [/\\phi\b|φ/g, ' phi '],
    [/\\Phi\b|Φ/g, ' phi '],
    [/\\omega\b|ω/g, ' omega '],
    [/\\Omega\b|Ω/g, ' omega '],
  ];

  for (const [pattern, replacement] of mathSymbols) {
    s = s.replace(pattern, replacement);
  }

  // 11. Subscripts and Superscripts (LaTeX & standard):
  s = s.replace(/\^\{?2\}?\b/g, ' squared ');
  s = s.replace(/\^\{?3\}?\b/g, ' cubed ');
  s = s.replace(/\^\{([^{}]+)\}/g, ' to the power of $1 ');
  s = s.replace(/\^([0-9a-zA-Z]+)/g, ' to the power of $1 ');

  s = s.replace(/_\{([^{}]+)\}/g, ' sub $1 ');
  s = s.replace(/_([0-9a-zA-Z]+)/g, ' sub $1 ');

  // 12. Physical Units & Compounds:
  s = s.replace(/\bPa\s*times\s*m\b/g, ' Pascal meters ');
  s = s.replace(/\bPa\s*m\b/g, ' Pascal meters ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*(?:µW|uW)\b/g, '$1 microwatts ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*mW\b/g, '$1 milliwatts ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*kW\b/g, '$1 kilowatts ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*Wh\b/g, '$1 Watt hours ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*kWh\b/g, '$1 kilowatt hours ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*dB\b/g, '$1 decibels ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*lux\b/g, '$1 lux ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*Hz\b/g, '$1 hertz ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*kHz\b/g, '$1 kilohertz ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*MHz\b/g, '$1 megahertz ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*GHz\b/g, '$1 gigahertz ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*ms\b/g, '$1 milliseconds ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*(?:µs|us)\b/g, '$1 microseconds ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*ns\b/g, '$1 nanoseconds ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*px\b/g, '$1 pixels ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*kbps\b/g, '$1 kilobits per second ');
  s = s.replace(/(\d+(?:\.\d+)?)\s*Mbps\b/g, '$1 megabits per second ');

  // Comparison symbols followed by numbers:
  s = s.replace(/<(?=[0-9])/g, ' less than ');
  s = s.replace(/>(?=[0-9])/g, ' greater than ');
  s = s.replace(/=/g, ' equals ');

  // Clean remaining LaTeX syntax / braces / backslashes
  s = s.replace(/\\[a-zA-Z]+/g, ' ');
  s = s.replace(/[{}]/g, ' ');
  s = s.replace(/\\/g, ' ');

  // Clean excess whitespace
  s = s.replace(/\s+/g, ' ').trim();

  return s;
}

function getSpeechSynthesis(): SpeechSynthesis | null {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    return window.speechSynthesis;
  }
  if (typeof globalThis !== 'undefined' && 'speechSynthesis' in globalThis) {
    return (globalThis as any).speechSynthesis;
  }
  return null;
}

function createSpeechUtterance(text: string): SpeechSynthesisUtterance | null {
  if (typeof SpeechSynthesisUtterance !== 'undefined') {
    return new SpeechSynthesisUtterance(text);
  }
  if (typeof window !== 'undefined' && (window as any).SpeechSynthesisUtterance) {
    return new (window as any).SpeechSynthesisUtterance(text);
  }
  if (typeof globalThis !== 'undefined' && (globalThis as any).SpeechSynthesisUtterance) {
    return new (globalThis as any).SpeechSynthesisUtterance(text);
  }
  return null;
}

/**
 * Dedicated Live Text-to-Speech Engine for Highlighter selection and highlights.
 */
class LiveHighlighterTTS {
  private currentUtterance: SpeechSynthesisUtterance | null = null;
  private isSpeakingState = false;
  private activeId: string | null = null;
  private activeText: string | null = null;
  private keepAliveInterval: ReturnType<typeof setInterval> | null = null;
  private listeners: Set<TTSStateListener> = new Set();
  private bestVoice: SpeechSynthesisVoice | null = null;
  private voiceLoaded = false;

  constructor() {
    const synth = getSpeechSynthesis();
    if (synth) {
      this.initVoices();
      if (typeof synth.onvoiceschanged !== 'undefined') {
        synth.onvoiceschanged = () => this.initVoices();
      }
    }
  }

  private initVoices() {
    const synth = getSpeechSynthesis();
    if (!synth) return;
    try {
      const voices = synth.getVoices();
      if (!voices || voices.length === 0) return;

      const enVoices = voices.filter((v) => v.lang.startsWith('en'));
      this.bestVoice =
        enVoices.find((v) => v.name.includes('Google') || v.name.includes('Natural')) ||
        enVoices.find((v) => v.name.includes('Premium') || v.name.includes('Enhanced')) ||
        enVoices.find((v) => v.lang === 'en-US' || v.lang === 'en-GB') ||
        enVoices[0] ||
        voices[0] ||
        null;
      this.voiceLoaded = true;
    } catch {}
  }

  public subscribe(listener: TTSStateListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  public getState(): TTSPlayState {
    return {
      isSpeaking: this.isSpeakingState,
      activeId: this.activeId,
      text: this.activeText,
    };
  }

  public getCurrentUtterance(): SpeechSynthesisUtterance | null {
    return this.currentUtterance;
  }

  private notify() {
    const state = this.getState();
    this.listeners.forEach((fn) => {
      try {
        fn(state);
      } catch {}
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('pomegranate:highlighter-tts', { detail: state }));
    }
  }

  public isSupported(): boolean {
    return Boolean(getSpeechSynthesis());
  }

  public stop() {
    if (this.keepAliveInterval) {
      clearInterval(this.keepAliveInterval);
      this.keepAliveInterval = null;
    }
    const synth = getSpeechSynthesis();
    if (synth) {
      try {
        synth.cancel();
      } catch {}
    }
    this.currentUtterance = null;
    this.isSpeakingState = false;
    this.activeId = null;
    this.activeText = null;
    this.notify();
  }

  public speak(
    text: string,
    id: string = 'selection',
    options?: { rate?: number; pitch?: number; onEnd?: () => void }
  ): boolean {
    const synth = getSpeechSynthesis();
    if (!synth) {
      return false;
    }

    // Toggle behavior: if already speaking the exact same item, stop
    if (this.isSpeakingState && this.activeId === id) {
      this.stop();
      return false;
    }

    // Cancel any ongoing speech
    this.stop();

    // Pause the full-article audio reader if it is currently playing
    if (typeof document !== 'undefined') {
      const mainAudio = document.getElementById('audio-player-element') as HTMLAudioElement | null;
      if (mainAudio && !mainAudio.paused) {
        try {
          mainAudio.pause();
        } catch {}
      }
    }

    const speakableText = normalizeTextForSpeech(text);
    if (!speakableText.trim()) return false;

    if (!this.voiceLoaded) {
      this.initVoices();
    }

    const utterance = createSpeechUtterance(speakableText);
    if (!utterance) return false;

    if (this.bestVoice) {
      utterance.voice = this.bestVoice;
    }
    utterance.rate = options?.rate || 1.0;
    utterance.pitch = options?.pitch || 1.0;
    utterance.lang = 'en-US';

    this.currentUtterance = utterance;
    this.isSpeakingState = true;
    this.activeId = id;
    this.activeText = text;

    utterance.onstart = () => {
      this.isSpeakingState = true;
      this.notify();
      // Chrome long-utterance keepalive workaround:
      if (this.keepAliveInterval) clearInterval(this.keepAliveInterval);
      this.keepAliveInterval = setInterval(() => {
        const liveSynth = getSpeechSynthesis();
        if (liveSynth && liveSynth.speaking && !liveSynth.paused) {
          liveSynth.pause();
          liveSynth.resume();
        }
      }, 10000);
    };

    const cleanup = () => {
      if (this.keepAliveInterval) {
        clearInterval(this.keepAliveInterval);
        this.keepAliveInterval = null;
      }
      if (this.activeId === id) {
        this.isSpeakingState = false;
        this.activeId = null;
        this.activeText = null;
        this.currentUtterance = null;
        this.notify();
      }
      if (options?.onEnd) {
        options.onEnd();
      }
    };

    utterance.onend = cleanup;
    utterance.onerror = (e) => {
      if (e.error !== 'canceled' && e.error !== 'interrupted') {
        console.warn('[HighlighterTTS] Speech error:', e);
      }
      cleanup();
    };

    try {
      synth.speak(utterance);
      return true;
    } catch (err) {
      console.error('[HighlighterTTS] Failed to speak:', err);
      cleanup();
      return false;
    }
  }
}

export const highlighterTTS = new LiveHighlighterTTS();
