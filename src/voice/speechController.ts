import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface AndroidVoicePlugin {
  startListening(): Promise<void>;
  pauseListening(): Promise<void>;
  stopService(): Promise<void>;
  speak(options: { text: string; utteranceId: string }): Promise<void>;
  stopSpeaking(): Promise<void>;
  addListener(eventName: 'speechPartial', listener: (event: { text: string }) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'speechResult', listener: (event: { alternatives: string[] }) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'speechError', listener: (event: { code: string }) => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'recognitionEnded', listener: () => void): Promise<PluginListenerHandle>;
  addListener(eventName: 'speechFinished', listener: (event: { utteranceId: string }) => void): Promise<PluginListenerHandle>;
}

const AndroidVoice = registerPlugin<AndroidVoicePlugin>('AndroidVoice');

export function hasAndroidNativeVoice(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export function stopAndroidVoiceService(): Promise<void> {
  return hasAndroidNativeVoice() ? AndroidVoice.stopService() : Promise.resolve();
}

export function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const win = window as unknown as Record<string, unknown>;
  return (win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null) as SpeechRecognitionCtor | null;
}

export function supportsSpeechSynthesis(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

let audioCtx: AudioContext | null = null;

export function playCue(kind: 'listen' | 'ack' | 'error'): void {
  try {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    if (!audioCtx) audioCtx = new Ctor();
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }

    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);

    if (kind === 'listen') {
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.09);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.start(now);
      osc.stop(now + 0.12);
    } else if (kind === 'ack') {
      osc.frequency.setValueAtTime(660, now);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.start(now);
      osc.stop(now + 0.09);
    } else {
      osc.frequency.setValueAtTime(300, now);
      osc.frequency.linearRampToValueAtTime(220, now + 0.16);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
      osc.start(now);
      osc.stop(now + 0.19);
    }
  } catch {
    // Audio cues are purely enhancement
  }
}

export function speakText(text: string, rate = 1.0): Promise<void> {
  return new Promise((resolve) => {
    if (!text.trim()) {
      resolve();
      return;
    }

    if (hasAndroidNativeVoice()) {
      const utteranceId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      let settled = false;
      let finishedListener: PluginListenerHandle | null = null;
      const timeoutId = window.setTimeout(() => done(), Math.max(10000, text.length * 250));
      const done = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        void finishedListener?.remove();
        resolve();
      };

      void AndroidVoice.addListener('speechFinished', (event) => {
        if (event.utteranceId === utteranceId) done();
      }).then((handle) => {
        finishedListener = handle;
        return AndroidVoice.speak({ text, utteranceId });
      }).catch(done);
      return;
    }

    if (!supportsSpeechSynthesis()) {
      resolve();
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'en-US';
      utterance.rate = rate;
      utterance.pitch = 1.0;

      const voices = window.speechSynthesis.getVoices();
      const localEn = voices.find((v) => v.lang.startsWith('en') && v.localService);
      const anyEn = voices.find((v) => v.lang.startsWith('en'));
      if (localEn || anyEn) {
        utterance.voice = localEn ?? anyEn ?? null;
      }

      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      utterance.onend = done;
      utterance.onerror = done;
      // Failsafe in case mobile browser misses onend
      window.setTimeout(done, Math.max(3500, text.length * 110));
      window.speechSynthesis.speak(utterance);
    } catch {
      resolve();
    }
  });
}

export function stopSpeaking(): void {
  if (hasAndroidNativeVoice()) {
    void AndroidVoice.stopSpeaking();
    return;
  }
  if (supportsSpeechSynthesis()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export class VoiceListener {
  private recognition: SpeechRecognitionLike | null = null;
  private active = false;
  private nativeMode = false;
  private nativeListenerHandles: PluginListenerHandle[] = [];

  isSupported(): boolean {
    return hasAndroidNativeVoice() || getSpeechRecognitionCtor() !== null;
  }

  start(handlers: {
    onInterim: (text: string) => void;
    onFinal: (alternatives: string[]) => void;
    onError: (code: string) => void;
    onEnd: () => void;
  }): boolean {
    this.stop();
    if (hasAndroidNativeVoice()) {
      this.startAndroid(handlers);
      return true;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return false;

    const rec = new Ctor();
    rec.lang = 'en-US';
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 5;

    let emittedFinal = false;

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        if (res.isFinal) {
          emittedFinal = true;
          const alternatives: string[] = [];
          for (let j = 0; j < res.length; j += 1) {
            const t = res[j]?.transcript?.trim();
            if (t) alternatives.push(t);
          }
          handlers.onFinal(alternatives);
        } else {
          interim += res[0]?.transcript ?? '';
        }
      }
      if (!emittedFinal && interim.trim()) {
        handlers.onInterim(interim.trim());
      }
    };

    rec.onerror = (event) => {
      handlers.onError(event.error || 'unknown');
    };

    rec.onend = () => {
      if (this.recognition === rec) {
        this.active = false;
        handlers.onEnd();
      }
    };

    this.recognition = rec;
    this.active = true;
    try {
      rec.start();
      return true;
    } catch {
      this.active = false;
      return false;
    }
  }

  stop(): void {
    this.active = false;
    if (this.nativeMode) {
      this.nativeMode = false;
      this.nativeListenerHandles.forEach((handle) => void handle.remove());
      this.nativeListenerHandles = [];
      void AndroidVoice.pauseListening();
      return;
    }
    if (this.recognition) {
      const rec = this.recognition;
      this.recognition = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // ignore
      }
    }
  }

  isListening(): boolean {
    return this.active;
  }

  private startAndroid(handlers: {
    onInterim: (text: string) => void;
    onFinal: (alternatives: string[]) => void;
    onError: (code: string) => void;
    onEnd: () => void;
  }): void {
    this.active = true;
    this.nativeMode = true;
    void Promise.all([
      AndroidVoice.addListener('speechPartial', (event) => handlers.onInterim(event.text)),
      AndroidVoice.addListener('speechResult', (event) => handlers.onFinal(event.alternatives)),
      AndroidVoice.addListener('speechError', (event) => handlers.onError(event.code)),
      AndroidVoice.addListener('recognitionEnded', () => {
        this.active = false;
        handlers.onEnd();
      }),
    ]).then(async (handles) => {
      this.nativeListenerHandles = handles;
      if (!this.active) return;
      await AndroidVoice.startListening();
    }).catch(() => {
      this.active = false;
      handlers.onError('not-allowed');
    });
  }
}
