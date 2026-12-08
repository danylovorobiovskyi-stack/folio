import { useEffect } from 'react';
import { Pause, Play, RotateCcw, SkipForward, Timer, X } from 'lucide-react';
import type { AppSettings, TaperedPresetId, TimerMode } from '../types';

export interface TimerRuntimeState {
  running: boolean;
  phase: 'focus' | 'break';
  secondsLeft: number;
  totalSeconds: number;
  cycleIndex: number; // 0-based reading block index
}

export interface TaperedBlock {
  focusMin: number;
  breakMin?: number; // undefined on the final block of a finite preset
}

export interface TaperedPresetDefinition {
  id: Exclude<TaperedPresetId, 'custom'>;
  name: string;
  subtitle: string;
  pattern: string;
  blocks: TaperedBlock[];
}

export const TAPERED_PRESETS: TaperedPresetDefinition[] = [
  {
    id: 'shifted-40',
    name: 'Shifted 40',
    subtitle: '90m focus · High intensity',
    pattern: '40 – 10 – 30 – 10 – 20',
    blocks: [
      { focusMin: 40, breakMin: 10 },
      { focusMin: 30, breakMin: 10 },
      { focusMin: 20 },
    ],
  },
  {
    id: 'dense-35',
    name: 'Dense Material',
    subtitle: '75m focus · Heavy reading',
    pattern: '35 – 10 – 25 – 5 – 15',
    blocks: [
      { focusMin: 35, breakMin: 10 },
      { focusMin: 25, breakMin: 5 },
      { focusMin: 15 },
    ],
  },
  {
    id: 'deep-45',
    name: 'Deep Rest Ratio',
    subtitle: '105m focus · 3:1 / 4:1 rest',
    pattern: '45 – 15 – 35 – 10 – 25',
    blocks: [
      { focusMin: 45, breakMin: 15 },
      { focusMin: 35, breakMin: 10 },
      { focusMin: 25 },
    ],
  },
  {
    id: 'classic-50',
    name: 'Classic 50',
    subtitle: '150m focus · −10m step',
    pattern: '50 – 10 – 40 – 10 – 30 – 10 – 20 – 10 – 10',
    blocks: [
      { focusMin: 50, breakMin: 10 },
      { focusMin: 40, breakMin: 10 },
      { focusMin: 30, breakMin: 10 },
      { focusMin: 20, breakMin: 10 },
      { focusMin: 10 },
    ],
  },
];

export function getTaperedBlocks(settings: AppSettings): TaperedBlock[] {
  const presetId = settings.timer_taper_preset || 'shifted-40';
  const found = TAPERED_PRESETS.find((p) => p.id === presetId);
  if (found) return found.blocks;

  // Custom tapered sequence
  const safeStart = Math.max(5, Math.min(180, settings.timer_taper_start_min || 50));
  const safeStep = Math.max(1, Math.min(60, settings.timer_taper_step_min || 10));
  const safeMin = Math.max(5, Math.min(safeStart, settings.timer_taper_min_min || 10));
  const safeBreak = Math.max(1, Math.min(60, settings.timer_taper_break_min || 10));

  const blocks: TaperedBlock[] = [];
  let cur = safeStart;
  while (cur > safeMin && blocks.length < 7) {
    blocks.push({ focusMin: cur, breakMin: safeBreak });
    cur = Math.max(safeMin, cur - safeStep);
  }
  blocks.push({ focusMin: safeMin });
  return blocks;
}

interface TimerModalProps {
  isOpen: boolean;
  settings: AppSettings;
  timer: TimerRuntimeState;
  onClose: () => void;
  onSaveSettings: (next: AppSettings) => void;
  onSelectMode: (mode: TimerMode) => void;
  onSelectTaperPreset: (preset: TaperedPresetId) => void;
  onStartPause: () => void;
  onReset: () => void;
  onSkipPhase: () => void;
}

function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function TimerModal({
  isOpen,
  settings,
  timer,
  onClose,
  onSaveSettings,
  onSelectMode,
  onSelectTaperPreset,
  onStartPause,
  onReset,
  onSkipPhase,
}: TimerModalProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const mode = settings.timer_mode || 'tapered';
  const activePreset = settings.timer_taper_preset || 'shifted-40';
  const blocks = getTaperedBlocks(settings);

  const progressPct =
    timer.totalSeconds > 0
      ? Math.min(
          100,
          Math.max(0, ((timer.totalSeconds - timer.secondsLeft) / timer.totalSeconds) * 100)
        )
      : 0;

  const updateNum = (key: keyof AppSettings, raw: string, min: number, max: number) => {
    const parsed = parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return;
    const clamped = Math.min(max, Math.max(min, parsed));
    onSaveSettings({ ...settings, [key]: clamped });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[468px] max-h-[88vh] flex flex-col rounded-2xl border-[1.5px] border-hairline bg-surface shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5 shrink-0">
          <div className="flex items-center gap-2">
            <Timer className="h-4 w-4 text-copper" />
            <h2 className="text-sm font-semibold text-parchment">Focus Timer</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close timer"
            className="rounded-lg p-1 text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Mode Selector */}
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-hairline bg-obsidian p-1">
            {(
              [
                { id: 'normal', label: 'Timer' },
                { id: 'pomodoro', label: 'Pomodoro' },
                { id: 'tapered', label: 'Tapered' },
              ] as { id: TimerMode; label: string }[]
            ).map((opt) => {
              const active = mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSelectMode(opt.id)}
                  className={`rounded-lg py-1.5 text-xs font-semibold transition-colors duration-150 ${
                    active ? 'bg-copper text-[#11100E]' : 'text-muted hover:text-parchment'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Clock Readout (only visible when user opens this panel—never while reading) */}
          <div className="rounded-2xl border-[1.5px] border-hairline bg-obsidian px-5 py-5 text-center space-y-3">
            <div className="flex items-center justify-center gap-2">
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  timer.running
                    ? timer.phase === 'focus'
                      ? 'bg-copper animate-pulse-subtle'
                      : 'bg-fjord animate-pulse-subtle'
                    : 'bg-muted/40'
                }`}
              />
              <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted">
                {mode === 'normal'
                  ? 'Reading Timer'
                  : timer.phase === 'focus'
                    ? `Reading Block ${timer.cycleIndex + 1} of ${mode === 'tapered' ? blocks.length : '∞'}`
                    : 'Non-Cognitive Break'}
              </span>
            </div>

            <div className="text-5xl font-bold tracking-tight text-parchment tabular-nums">
              {formatClock(timer.secondsLeft)}
            </div>

            <div className="h-1.5 w-full rounded-full bg-surface-hover overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  timer.phase === 'break' ? 'bg-fjord' : 'bg-copper'
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>

            {/* Tapered timeline showing both focus blocks AND variable breaks */}
            {mode === 'tapered' && (
              <div className="pt-1 flex flex-wrap items-center justify-center gap-1">
                {blocks.map((blk, idx) => {
                  const isCurrentFocus = timer.phase === 'focus' && timer.cycleIndex === idx;
                  const isCurrentBreak = timer.phase === 'break' && timer.cycleIndex === idx;
                  const focusDone =
                    idx < timer.cycleIndex || (idx === timer.cycleIndex && timer.phase === 'break');
                  const breakDone = idx < timer.cycleIndex;
                  return (
                    <div key={`${idx}-${blk.focusMin}`} className="inline-flex items-center gap-1">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                          isCurrentFocus
                            ? 'bg-sage-soft text-[#7D4B24] dark:text-[#E8BC96] border border-[#E4C9B1] dark:border-[#4D3A29]'
                            : focusDone
                              ? 'text-muted/40 line-through'
                              : 'text-parchment/80'
                        }`}
                      >
                        {blk.focusMin}m
                      </span>
                      {blk.breakMin !== undefined && (
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
                            isCurrentBreak
                              ? 'bg-fjord-soft text-[#6F5329] dark:text-[#EBD0A4] border border-[#E3D3B3] dark:border-[#4C3F2B]'
                              : breakDone
                                ? 'text-muted/35 line-through'
                                : 'text-muted/75'
                          }`}
                        >
                          {blk.breakMin}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Strict non-cognitive break reminder during breaks */}
            {mode !== 'normal' && timer.phase === 'break' && (
              <p className="pt-1 text-[11px] text-fjord leading-relaxed">
                Step away from the desk—stretch, drink water, or look at something distant. Avoid
                messages or reading so your working memory actually resets.
              </p>
            )}
          </div>

          {/* Primary Controls */}
          <div className="flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={onReset}
              title="Reset timer"
              className="rounded-xl border border-hairline bg-obsidian p-2.5 text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
            >
              <RotateCcw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onStartPause}
              className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-copper px-5 py-2.5 text-xs font-semibold text-[#11100E] hover:opacity-90 transition-opacity duration-150"
            >
              {timer.running ? (
                <>
                  <Pause className="h-4 w-4" />
                  <span>Pause</span>
                </>
              ) : (
                <>
                  <Play className="h-4 w-4" />
                  <span>
                    {timer.secondsLeft < timer.totalSeconds
                      ? 'Resume'
                      : timer.phase === 'break'
                        ? 'Start Break'
                        : 'Start Focus'}
                  </span>
                </>
              )}
            </button>

            {mode !== 'normal' && (
              <button
                type="button"
                onClick={onSkipPhase}
                title="Skip to next block / break"
                className="rounded-xl border border-hairline bg-obsidian p-2.5 text-muted hover:text-parchment hover:bg-surface-hover transition-colors duration-150"
              >
                <SkipForward className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Mode-Specific Presets & Adjustable Durations */}
          {mode === 'tapered' && (
            <div className="space-y-2.5">
              <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">
                Tapered Curves
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {TAPERED_PRESETS.map((preset) => {
                  const selected = activePreset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onSelectTaperPreset(preset.id)}
                      className={`w-full text-left rounded-xl border px-3.5 py-2.5 transition-colors duration-150 ${
                        selected
                          ? 'border-copper bg-surface-hover'
                          : 'border-hairline bg-obsidian/70 hover:bg-surface-hover/60'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-parchment">{preset.name}</span>
                        <span className="text-[11px] font-semibold text-copper tabular-nums">
                          {preset.pattern}
                        </span>
                      </div>
                      <div className="text-[11px] text-muted mt-0.5">{preset.subtitle}</div>
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => onSelectTaperPreset('custom')}
                  className={`w-full text-left rounded-xl border px-3.5 py-2 transition-colors duration-150 ${
                    activePreset === 'custom'
                      ? 'border-copper bg-surface-hover'
                      : 'border-hairline bg-obsidian/70 hover:bg-surface-hover/60'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-parchment">Custom Curve</span>
                    <span className="text-[11px] text-muted">Set your own blocks &amp; step</span>
                  </div>
                </button>
              </div>

              {activePreset === 'custom' && (
                <div className="rounded-xl border border-hairline bg-obsidian/70 p-3.5 grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-muted mb-1">First block (min)</label>
                    <input
                      type="number"
                      min={10}
                      max={180}
                      value={settings.timer_taper_start_min}
                      onChange={(e) => updateNum('timer_taper_start_min', e.target.value, 10, 180)}
                      className="w-full rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-xs text-parchment tabular-nums focus:border-copper focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-muted mb-1">Reduce after break</label>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={settings.timer_taper_step_min}
                      onChange={(e) => updateNum('timer_taper_step_min', e.target.value, 1, 60)}
                      className="w-full rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-xs text-parchment tabular-nums focus:border-copper focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-muted mb-1">Minimum block</label>
                    <input
                      type="number"
                      min={5}
                      max={120}
                      value={settings.timer_taper_min_min}
                      onChange={(e) => updateNum('timer_taper_min_min', e.target.value, 5, 120)}
                      className="w-full rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-xs text-parchment tabular-nums focus:border-copper focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-muted mb-1">Break (min)</label>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={settings.timer_taper_break_min}
                      onChange={(e) => updateNum('timer_taper_break_min', e.target.value, 1, 60)}
                      className="w-full rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-xs text-parchment tabular-nums focus:border-copper focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {mode === 'normal' && (
            <div className="rounded-xl border border-hairline bg-obsidian/70 p-3.5 flex items-center justify-between gap-3">
              <span className="text-xs text-parchment">Reading duration</span>
              <div className="flex items-center gap-1.5">
                {[15, 30, 45, 60].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => updateNum('timer_normal_min', String(preset), 1, 240)}
                    className={`rounded-md px-2 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                      settings.timer_normal_min === preset
                        ? 'bg-copper text-[#11100E]'
                        : 'bg-surface text-muted hover:text-parchment'
                    }`}
                  >
                    {preset}m
                  </button>
                ))}
                <input
                  type="number"
                  min={1}
                  max={240}
                  value={settings.timer_normal_min}
                  onChange={(e) => updateNum('timer_normal_min', e.target.value, 1, 240)}
                  className="w-14 rounded-md border border-hairline bg-surface px-2 py-1 text-center text-xs text-parchment tabular-nums focus:border-copper focus:outline-none"
                />
              </div>
            </div>
          )}

          {mode === 'pomodoro' && (
            <div className="rounded-xl border border-hairline bg-obsidian/70 p-3.5 grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-muted mb-1">Reading (min)</label>
                <input
                  type="number"
                  min={5}
                  max={180}
                  value={settings.timer_pomo_focus_min}
                  onChange={(e) => updateNum('timer_pomo_focus_min', e.target.value, 5, 180)}
                  className="w-full rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-xs text-parchment tabular-nums focus:border-copper focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-muted mb-1">Break (min)</label>
                <input
                  type="number"
                  min={1}
                  max={60}
                  value={settings.timer_pomo_break_min}
                  onChange={(e) => updateNum('timer_pomo_break_min', e.target.value, 1, 60)}
                  className="w-full rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-xs text-parchment tabular-nums focus:border-copper focus:outline-none"
                />
              </div>
            </div>
          )}

          <p className="text-[11px] text-muted text-center leading-relaxed">
            Countdown stays hidden while reading. Press{' '}
            <kbd className="rounded border border-hairline bg-obsidian px-1.5 py-0.5 font-mono text-[10px] text-parchment">
              M
            </kbd>{' '}
            anytime to peek or pause.
          </p>
        </div>
      </div>
    </div>
  );
}
