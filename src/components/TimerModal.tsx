import { useEffect } from 'react';
import { Pause, Play, RotateCcw, SkipForward, Timer, X } from 'lucide-react';
import type { AppSettings, TimerMode } from '../types';

export interface TimerRuntimeState {
  running: boolean;
  phase: 'focus' | 'break';
  secondsLeft: number;
  totalSeconds: number;
  cycleIndex: number; // 0-based focus round (used for Tapered Pomodoro step-down)
}

interface TimerModalProps {
  isOpen: boolean;
  settings: AppSettings;
  timer: TimerRuntimeState;
  onClose: () => void;
  onSaveSettings: (next: AppSettings) => void;
  onSelectMode: (mode: TimerMode) => void;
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

export function computeTaperedSequence(startMin: number, stepMin: number, minMin: number): number[] {
  const safeStart = Math.max(5, Math.min(180, startMin));
  const safeStep = Math.max(1, Math.min(60, stepMin));
  const safeMin = Math.max(5, Math.min(safeStart, minMin));
  const seq: number[] = [];
  let cur = safeStart;
  while (cur > safeMin && seq.length < 8) {
    seq.push(cur);
    cur = Math.max(safeMin, cur - safeStep);
  }
  seq.push(safeMin);
  return seq;
}

export function TimerModal({
  isOpen,
  settings,
  timer,
  onClose,
  onSaveSettings,
  onSelectMode,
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
  const progressPct =
    timer.totalSeconds > 0
      ? Math.min(100, Math.max(0, ((timer.totalSeconds - timer.secondsLeft) / timer.totalSeconds) * 100))
      : 0;

  const taperedSequence = computeTaperedSequence(
    settings.timer_taper_start_min,
    settings.timer_taper_step_min,
    settings.timer_taper_min_min
  );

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
      <div className="w-full max-w-[440px] rounded-2xl border-[1.5px] border-hairline bg-surface shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5">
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

        <div className="p-5 space-y-5">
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
                    active
                      ? 'bg-copper text-[#11100E]'
                      : 'text-muted hover:text-parchment'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Clock Readout (only visible when user opens this panel—never while reading) */}
          <div className="rounded-2xl border-[1.5px] border-hairline bg-obsidian px-6 py-6 text-center space-y-3">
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
                    ? `Reading Block ${timer.cycleIndex + 1}`
                    : 'Break'}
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

            {/* Tapered sequence preview */}
            {mode === 'tapered' && (
              <div className="pt-1 flex flex-wrap items-center justify-center gap-1.5">
                {taperedSequence.map((mins, idx) => {
                  const isCurrent =
                    timer.phase === 'focus' &&
                    Math.min(timer.cycleIndex, taperedSequence.length - 1) === idx;
                  const isDone = idx < timer.cycleIndex;
                  return (
                    <span
                      key={`${idx}-${mins}`}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                        isCurrent
                          ? 'bg-sage-soft text-[#7D4B24] dark:text-[#E8BC96] border border-[#E4C9B1] dark:border-[#4D3A29]'
                          : isDone
                            ? 'text-muted/45 line-through'
                            : 'text-muted'
                      }`}
                    >
                      {mins}m
                    </span>
                  );
                })}
              </div>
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
                  <span>{timer.secondsLeft < timer.totalSeconds ? 'Resume' : 'Start Focus'}</span>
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

          {/* Simple Adjustable Durations */}
          <div className="rounded-xl border border-hairline bg-obsidian/70 p-3.5 space-y-3">
            <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted">
              Adjust Durations (minutes)
            </div>

            {mode === 'normal' && (
              <div className="flex items-center justify-between gap-3">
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
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-muted mb-1">Reading</label>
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
                  <label className="block text-[11px] text-muted mb-1">Break</label>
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

            {mode === 'tapered' && (
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] text-muted mb-1">First block</label>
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
                  <label className="block text-[11px] text-muted mb-1">Break</label>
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

          <p className="text-[11px] text-muted text-center leading-relaxed">
            The countdown stays hidden while you read so you stay in flow. Press{' '}
            <kbd className="rounded border border-hairline bg-obsidian px-1.5 py-0.5 font-mono text-[10px] text-parchment">
              M
            </kbd>{' '}
            or click the clock icon anytime to check or pause.
          </p>
        </div>
      </div>
    </div>
  );
}
