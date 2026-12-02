/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: '#0C0A08',
        surface: '#14110E',
        'surface-hover': '#1D1915',
        hairline: '#26211C',
        parchment: '#EDE8DF',
        muted: '#8F877B',
        copper: '#C4956A',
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
