// Subtle Japanese-inspired tactile micro-sounds synthesized via Web Audio API
// Warm, woody, quiet — reserved strictly for concrete actions (book open, modal open, bookmark, timer bell).

let audioCtx: AudioContext | null = null;
let soundsEnabled = true;

export function setSoundEffectsEnabled(enabled: boolean): void {
  soundsEnabled = enabled;
}

function getContext(): AudioContext | null {
  if (!soundsEnabled || typeof window === 'undefined') return null;
  if (!audioCtx) {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/**
 * Soft hollow wooden bamboo pop when opening a book.
 */
export function playBookOpenSound(): void {
  const ctx = getContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const filter = ctx.createBiquadFilter();

  osc.type = 'sine';
  osc.frequency.setValueAtTime(240, now);
  osc.frequency.exponentialRampToValueAtTime(420, now + 0.045);

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(1100, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.09, now + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.11);
}

/**
 * Crisp, quiet ceramic/wood pop when opening Settings, Sync, or Timer panels.
 */
export function playPanelPopSound(): void {
  const ctx = getContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = 'triangle';
  osc.frequency.setValueAtTime(460, now);
  osc.frequency.exponentialRampToValueAtTime(640, now + 0.028);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(0.055, now + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.065);
}

/**
 * Gentle Japanese pentatonic two-note tap when bookmarking or finishing a book.
 */
export function playBookmarkSound(): void {
  const ctx = getContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes = [587.33, 880.0]; // D5 -> A5 (open fifth)

  notes.forEach((freq, idx) => {
    const start = now + idx * 0.055;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, start);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(0.055, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(start);
    osc.stop(start + 0.2);
  });
}

/**
 * Calm Japanese rin-bell / singing bowl resonance when a focus timer or break completes.
 */
export function playTimerBellSound(): void {
  const ctx = getContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const partials = [
    { freq: 528, peak: 0.09, decay: 1.6 },
    { freq: 1056, peak: 0.032, decay: 1.0 },
    { freq: 1588, peak: 0.014, decay: 0.65 },
  ];

  for (const p of partials) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(p.freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(p.peak, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + p.decay + 0.05);
  }
}
