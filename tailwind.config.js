/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Seed #AD1F39 — Scandinavian Matte Pastel System (Base 47°, Sage 155°, Fjord 213°, Clay 31°)
        obsidian: '#F3EFE6', // Matte Birch Linen canvas
        surface: '#FAF8F3', // Crisp Chalk Paper cards
        'surface-hover': '#E9E3D6', // Tactile Warm Oatmeal hover/rail
        hairline: '#D6CEBE', // Bold matte stone architectural border
        parchment: '#1E2421', // Deep Pine-Charcoal primary ink
        muted: '#616B65', // Calm Slate-Moss secondary ink
        copper: '#4B7F6B', // Primary accent: Matte Eucalyptus Sage
        'sage-soft': '#DCECE5',
        fjord: '#56789A', // Secondary accent: Nordic Fjord Slate
        'fjord-soft': '#DFE9F3',
        clay: '#B87A52', // Tertiary accent: Muted Terracotta Clay
        'clay-soft': '#F3E4D8',
      },
      fontFamily: {
        serif: ['"Playfair Display"', 'Georgia', '"Times New Roman"', 'serif'],
        sans: ['"DM Sans"', '"Segoe UI"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"Cascadia Mono"', 'Consolas', 'monospace'],
      },
      transitionDuration: {
        150: '150ms',
      },
    },
  },
  plugins: [],
};
