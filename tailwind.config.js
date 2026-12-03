/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Seed #AD1F39 — Adaptive Scandinavian Matte Pastel (Nordic Light & Nordic Dark)
        obsidian: 'rgb(var(--c-canvas) / <alpha-value>)',
        surface: 'rgb(var(--c-surface) / <alpha-value>)',
        rail: 'rgb(var(--c-rail) / <alpha-value>)',
        'rail-foot': 'rgb(var(--c-rail-foot) / <alpha-value>)',
        'surface-hover': 'rgb(var(--c-hover) / <alpha-value>)',
        hairline: 'rgb(var(--c-border) / <alpha-value>)',
        parchment: 'rgb(var(--c-ink) / <alpha-value>)',
        muted: 'rgb(var(--c-muted) / <alpha-value>)',
        copper: 'rgb(var(--c-accent) / <alpha-value>)',
        'sage-soft': 'rgb(var(--c-sage-soft) / <alpha-value>)',
        fjord: 'rgb(var(--c-fjord) / <alpha-value>)',
        'fjord-soft': 'rgb(var(--c-fjord-soft) / <alpha-value>)',
        clay: 'rgb(var(--c-clay) / <alpha-value>)',
        'clay-soft': 'rgb(var(--c-clay-soft) / <alpha-value>)',
      },
      fontFamily: {
        // Unified Scandinavian sans-serif for headings, titles, and UI
        serif: ['"Plus Jakarta Sans"', '"Segoe UI"', 'system-ui', '-apple-system', 'sans-serif'],
        sans: ['"Plus Jakarta Sans"', '"Segoe UI"', 'system-ui', '-apple-system', 'sans-serif'],
        // Monospace strictly for pairing codes, paths, SQL, and shortcut keycaps
        mono: ['"JetBrains Mono"', '"Cascadia Mono"', 'Consolas', 'monospace'],
      },
      transitionDuration: {
        150: '150ms',
      },
    },
  },
  plugins: [],
};
