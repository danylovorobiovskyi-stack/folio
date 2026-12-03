// Studio-recorded CC0 Japanese Zen UI sound cues (from romainsimon/uisfx — CC0 Public Domain)
// Pre-decoded into Web Audio AudioBuffers for 0ms latency, with clean HTMLAudio fallback.

import bookOpenUrl from '../assets/sounds/book-open.mp3?url';
import panelPopUrl from '../assets/sounds/panel-pop.mp3?url';
import bookmarkUrl from '../assets/sounds/bookmark.mp3?url';
import timerBellUrl from '../assets/sounds/timer-bell.mp3?url';

type SoundKey = 'bookOpen' | 'panelPop' | 'bookmark' | 'timerBell';

const SOUND_URLS: Record<SoundKey, string> = {
  bookOpen: bookOpenUrl,
  panelPop: panelPopUrl,
  bookmark: bookmarkUrl,
  timerBell: timerBellUrl,
};

const SOUND_GAINS: Record<SoundKey, number> = {
  bookOpen: 0.55,
  panelPop: 0.45,
  bookmark: 0.52,
  timerBell: 0.65,
};

let audioCtx: AudioContext | null = null;
let soundsEnabled = true;
const decodedBuffers = new Map<SoundKey, AudioBuffer>();
const inflightLoads = new Map<SoundKey, Promise<AudioBuffer | null>>();

export function setSoundEffectsEnabled(enabled: boolean): void {
  soundsEnabled = enabled;
}

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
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

async function loadBuffer(key: SoundKey): Promise<AudioBuffer | null> {
  const cached = decodedBuffers.get(key);
  if (cached) return cached;

  const existing = inflightLoads.get(key);
  if (existing) return existing;

  const ctx = getContext();
  if (!ctx) return null;

  const task = fetch(SOUND_URLS[key])
    .then((r) => r.arrayBuffer())
    .then((buf) => ctx.decodeAudioData(buf))
    .then((decoded) => {
      decodedBuffers.set(key, decoded);
      return decoded;
    })
    .catch(() => null)
    .finally(() => {
      inflightLoads.delete(key);
    });

  inflightLoads.set(key, task);
  return task;
}

function playCue(key: SoundKey): void {
  if (!soundsEnabled) return;

  const ctx = getContext();
  const cached = decodedBuffers.get(key);

  if (ctx && cached) {
    try {
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      src.buffer = cached;
      gain.gain.value = SOUND_GAINS[key];
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start(0);
      return;
    } catch {
      // Fallback to HTMLAudio below
    }
  }

  // Trigger decode for subsequent zero-latency plays and play immediately via HTMLAudio
  loadBuffer(key).catch(() => {});
  try {
    const el = new Audio(SOUND_URLS[key]);
    el.volume = SOUND_GAINS[key];
    el.play().catch(() => {});
  } catch {
    // Ignore playback restrictions
  }
}

export function playBookOpenSound(): void {
  playCue('bookOpen');
}

export function playPanelPopSound(): void {
  playCue('panelPop');
}

export function playBookmarkSound(): void {
  playCue('bookmark');
}

export function playTimerBellSound(): void {
  playCue('timerBell');
}
