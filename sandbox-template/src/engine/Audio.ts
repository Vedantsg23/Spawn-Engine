interface Tone {
  type: OscillatorType;
  from: number;
  to: number;
  duration: number;
  volume: number;
  delay?: number;
}

/**
 * Sound effects made entirely with oscillators and noise, so games ship no
 * audio files. Browsers block sound until the player interacts, so the audio
 * context is created on the first key press or tap.
 */
export class AudioSynth {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private level: number;

  constructor(volume = 0.4) {
    this.level = volume;
    const unlock = (): void => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      this.open();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  /** Master volume, 0..1. */
  setVolume(volume: number): void {
    this.level = Math.max(0, Math.min(1, volume));
    if (this.master) this.master.gain.value = this.level;
  }

  playJump(): void {
    this.tone({ type: 'square', from: 220, to: 560, duration: 0.14, volume: 0.22 });
  }

  playCollect(): void {
    this.tone({ type: 'sine', from: 784, to: 784, duration: 0.09, volume: 0.4 });
    this.tone({ type: 'sine', from: 1175, to: 1175, duration: 0.2, volume: 0.4, delay: 0.07 });
  }

  playHit(): void {
    this.tone({ type: 'sawtooth', from: 190, to: 50, duration: 0.22, volume: 0.35 });
    this.noise(0.16, 0.35);
  }

  playGameOver(): void {
    [440, 349, 262].forEach((note, index) => {
      this.tone({ type: 'triangle', from: note, to: note * 0.97, duration: 0.32, volume: 0.45, delay: index * 0.2 });
    });
  }

  private open(): void {
    if (this.context || typeof AudioContext === 'undefined') return;
    this.context = new AudioContext();
    this.master = this.context.createGain();
    this.master.gain.value = this.level;
    this.master.connect(this.context.destination);
  }

  private tone({ type, from, to, duration, volume, delay = 0 }: Tone): void {
    if (!this.context || !this.master) return;
    const start = this.context.currentTime + delay;
    const oscillator = this.context.createOscillator();
    const gain = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(1, to), start + duration);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
  }

  private noise(duration: number, volume: number): void {
    if (!this.context || !this.master) return;
    const length = Math.floor(this.context.sampleRate * duration);
    const buffer = this.context.createBuffer(1, length, this.context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) samples[i] = (Math.random() * 2 - 1) * (1 - i / length);
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    source.buffer = buffer;
    gain.gain.value = volume;
    source.connect(gain).connect(this.master);
    source.start();
  }
}
