/**
 * Pure client-side Web Audio API synthesizer for Giftiee Love Photo.
 * Generates:
 *   1. A warm, evolving soft piano pad cycling Fmaj7 -> Cmaj7 -> Am7 -> G6
 *   2. Gentle mechanical/felt typing clicks synced to hero character beats
 *   3. An optional MediaStream audio track for muxing into reveal video exports
 *
 * Zero external audio files required. Fails silently if browser blocks autoplay.
 */

const CHORD_PROGRESSION: readonly (readonly number[])[] = [
  // Fmaj7 (F3, A3, C4, E4, A4)
  [174.61, 220.0, 261.63, 329.63, 440.0],
  // Cmaj7 (C3, G3, B3, E4, G4)
  [130.81, 196.0, 246.94, 329.63, 392.0],
  // Am7 (A2, E3, G3, C4, E4)
  [110.0, 164.81, 196.0, 261.63, 329.63],
  // G6 (G2, D3, E3, B3, D4)
  [98.0, 146.83, 164.81, 246.94, 293.66],
];

const CHORD_DURATION_SEC = 4.2;

function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function createNoiseBuffer(ctx: AudioContext, durationSec = 0.04): AudioBuffer {
  const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
  const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < sampleCount; i++) {
    // Exponentially decaying soft filtered noise for a felt keystroke tick
    const env = Math.exp(-i / (sampleCount * 0.22));
    channel[i] = (Math.random() * 2 - 1) * env;
  }
  return buffer;
}

function schedulePianoChord(
  ctx: AudioContext,
  destination: AudioNode,
  notes: readonly number[],
  startTime: number,
  durationSec: number,
  velocity = 0.14,
): void {
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(920, startTime);
  filter.frequency.exponentialRampToValueAtTime(420, startTime + durationSec);
  filter.Q.value = 0.7;

  const chordGain = ctx.createGain();
  chordGain.gain.setValueAtTime(0.0001, startTime);
  chordGain.gain.linearRampToValueAtTime(velocity, startTime + 0.55);
  chordGain.gain.exponentialRampToValueAtTime(velocity * 0.62, startTime + durationSec * 0.68);
  chordGain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec + 0.9);

  filter.connect(chordGain);
  chordGain.connect(destination);

  notes.forEach((freq, idx) => {
    const noteStart = startTime + idx * 0.075; // Subtle gentle roll like a real piano chord
    const stopAt = startTime + durationSec + 1.05;

    const oscMain = ctx.createOscillator();
    oscMain.type = idx === 0 ? 'sine' : 'triangle';
    oscMain.frequency.setValueAtTime(freq, noteStart);

    const oscWarm = ctx.createOscillator();
    oscWarm.type = 'sine';
    oscWarm.frequency.setValueAtTime(freq * 1.0028, noteStart);

    const voiceGain = ctx.createGain();
    voiceGain.gain.value = (idx === 0 ? 0.32 : 0.22) / Math.max(1, notes.length * 0.35);

    const warmGain = ctx.createGain();
    warmGain.gain.value = voiceGain.gain.value * 0.55;

    oscMain.connect(voiceGain);
    oscWarm.connect(warmGain);
    voiceGain.connect(filter);
    warmGain.connect(filter);

    oscMain.start(noteStart);
    oscWarm.start(noteStart);
    oscMain.stop(stopAt);
    oscWarm.stop(stopAt);
  });
}

function scheduleTypingClick(
  ctx: AudioContext,
  destination: AudioNode,
  noiseBuffer: AudioBuffer,
  when: number,
  pitchJitter = 0,
): void {
  // Subtle woody felt body
  const bodyOsc = ctx.createOscillator();
  bodyOsc.type = 'sine';
  const baseFreq = 260 + pitchJitter * 65;
  bodyOsc.frequency.setValueAtTime(baseFreq, when);
  bodyOsc.frequency.exponentialRampToValueAtTime(110, when + 0.028);

  const bodyGain = ctx.createGain();
  bodyGain.gain.setValueAtTime(0.0001, when);
  bodyGain.gain.linearRampToValueAtTime(0.085, when + 0.0025);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.036);

  bodyOsc.connect(bodyGain);
  bodyGain.connect(destination);
  bodyOsc.start(when);
  bodyOsc.stop(when + 0.045);

  // Soft crisp key tick
  const noiseSrc = ctx.createBufferSource();
  noiseSrc.buffer = noiseBuffer;

  const bandpass = ctx.createBiquadFilter();
  bandpass.type = 'bandpass';
  bandpass.frequency.value = 1850 + pitchJitter * 420;
  bandpass.Q.value = 2.4;

  const noiseGain = ctx.createGain();
  noiseGain.gain.value = 0.14;

  noiseSrc.connect(bandpass);
  bandpass.connect(noiseGain);
  noiseGain.connect(destination);
  noiseSrc.start(when);
  noiseSrc.stop(when + 0.04);
}

export class LoveAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private loopTimer: number | null = null;
  private unlockCleanup: (() => void) | null = null;
  private chordIndex = 0;
  private enabled = false;
  private disposed = false;

  private ensureContext(): boolean {
    if (this.disposed) return false;
    if (this.ctx) return true;
    const Ctor = getAudioContextConstructor();
    if (!Ctor) return false;

    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = 0.0001;
      master.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.noiseBuffer = createNoiseBuffer(ctx);
      return true;
    } catch {
      return false;
    }
  }

  private clearUnlockListeners(): void {
    if (this.unlockCleanup) {
      this.unlockCleanup();
      this.unlockCleanup = null;
    }
  }

  private attachUnlockListeners(): void {
    if (this.unlockCleanup || this.disposed || typeof window === 'undefined') return;
    const unlock = () => {
      if (!this.enabled || this.disposed || !this.ctx || !this.masterGain) {
        this.clearUnlockListeners();
        return;
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx
          .resume()
          .then(() => {
            if (!this.enabled || this.disposed || !this.ctx || !this.masterGain) return;
            if (this.ctx.state === 'running') {
              const now = this.ctx.currentTime;
              this.masterGain.gain.cancelScheduledValues(now);
              this.masterGain.gain.setTargetAtTime(0.75, now, 0.16);
              this.triggerNextChord();
              this.clearUnlockListeners();
            }
          })
          .catch(() => undefined);
      } else {
        this.clearUnlockListeners();
      }
    };
    const events = ['pointerdown', 'touchstart', 'keydown'] as const;
    events.forEach((ev) => window.addEventListener(ev, unlock, { passive: true }));
    this.unlockCleanup = () => {
      events.forEach((ev) => window.removeEventListener(ev, unlock));
    };
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean): void {
    this.enabled = next;
    if (!next) {
      this.clearUnlockListeners();
      if (this.loopTimer !== null) {
        window.clearInterval(this.loopTimer);
        this.loopTimer = null;
      }
      if (this.ctx && this.masterGain) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0.0001, now, 0.14);
      }
      return;
    }

    if (!this.ensureContext() || !this.ctx || !this.masterGain) return;

    if (this.ctx.state === 'suspended') {
      this.attachUnlockListeners();
      void this.ctx.resume().catch(() => {
        // Browser blocked initial autoplay; unlock listener will resume on first interaction
      });
    }

    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(0.75, now, 0.18);

    if (this.loopTimer === null) {
      if (this.ctx.state === 'running') {
        this.triggerNextChord();
      }
      this.loopTimer = window.setInterval(() => {
        if (this.enabled && !this.disposed && this.ctx?.state === 'running') {
          this.triggerNextChord();
        }
      }, CHORD_DURATION_SEC * 1000);
    }
  }

  private triggerNextChord(): void {
    if (!this.ctx || !this.masterGain || this.disposed) return;
    const chord = CHORD_PROGRESSION[this.chordIndex % CHORD_PROGRESSION.length];
    this.chordIndex = (this.chordIndex + 1) % CHORD_PROGRESSION.length;
    schedulePianoChord(this.ctx, this.masterGain, chord, this.ctx.currentTime + 0.04, CHORD_DURATION_SEC);
  }

  public playTypingClick(): void {
    if (!this.enabled || this.disposed) return;
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    if (this.ctx.state !== 'running') return;
    const jitter = Math.random() * 2 - 1;
    scheduleTypingClick(this.ctx, this.masterGain, this.noiseBuffer, this.ctx.currentTime, jitter);
  }

  public dispose(): void {
    this.disposed = true;
    this.enabled = false;
    this.clearUnlockListeners();
    if (this.loopTimer !== null) {
      window.clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => {
        // Ignore close errors
      });
      this.ctx = null;
      this.masterGain = null;
      this.noiseBuffer = null;
    }
  }
}

export interface VideoAudioTrackHandle {
  track: MediaStreamTrack | null;
  dispose: () => void;
}

/**
 * Create a self-contained Web Audio recording stream with the soft piano pad
 * and exact typing clicks scheduled across `durationSec` for muxing into
 * MediaRecorder reveal videos. Never plays out loud through speakers.
 */
export function createRevealAudioTrack(
  durationSec: number,
  typingBeats: readonly number[],
): VideoAudioTrackHandle {
  const Ctor = getAudioContextConstructor();
  if (!Ctor) {
    return { track: null, dispose: () => undefined };
  }

  let ctx: AudioContext | null = null;
  try {
    ctx = new Ctor();
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    const dest = ctx.createMediaStreamDestination();
    const master = ctx.createGain();
    const startAt = ctx.currentTime + 0.05;

    master.gain.setValueAtTime(0.0001, startAt);
    master.gain.linearRampToValueAtTime(0.82, startAt + 0.45);
    master.gain.setValueAtTime(0.82, startAt + Math.max(0.5, durationSec - 1.3));
    master.gain.exponentialRampToValueAtTime(0.0001, startAt + durationSec);
    master.connect(dest);

    const totalChords = Math.ceil(durationSec / CHORD_DURATION_SEC) + 1;
    for (let i = 0; i < totalChords; i++) {
      const chord = CHORD_PROGRESSION[i % CHORD_PROGRESSION.length];
      schedulePianoChord(ctx, master, chord, startAt + i * CHORD_DURATION_SEC, CHORD_DURATION_SEC);
    }

    const noiseBuf = createNoiseBuffer(ctx);
    typingBeats.forEach((beat, idx) => {
      if (beat >= 0 && beat < durationSec) {
        const jitter = ((idx % 5) - 2) * 0.25;
        scheduleTypingClick(ctx!, master, noiseBuf, startAt + beat, jitter);
      }
    });

    const track = dest.stream.getAudioTracks()[0] ?? null;
    const ownedCtx = ctx;
    return {
      track,
      dispose: () => {
        try {
          track?.stop();
        } catch {
          // Ignore stop errors
        }
        void ownedCtx.close().catch(() => undefined);
      },
    };
  } catch {
    if (ctx) {
      void ctx.close().catch(() => undefined);
    }
    return { track: null, dispose: () => undefined };
  }
}
