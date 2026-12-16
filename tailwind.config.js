/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./index.tsx",
    "./App.tsx",
    "./components/**/*.{js,ts,jsx,tsx}",
    "./services/**/*.{js,ts,jsx,tsx}",
    "./lib/**/*.{js,ts,jsx,tsx}",
    "./stores/**/*.{js,ts,jsx,tsx}",
    "./hooks/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        primary: {
          DEFAULT: '#40069e',
          hover: '#000000',
          light: '#7c3aed',
          pale: '#ede9fe',
        },
      },
      // Board cell while its pictogram is generated: a faint tint drifting
      // through violet, sky and amber over the cell colour, and a soft beat.
      keyframes: {
        'cell-tint': {
          '0%, 100%': { backgroundColor: 'rgb(139 92 246 / 0.10)' },
          '33%': { backgroundColor: 'rgb(56 189 248 / 0.12)' },
          '66%': { backgroundColor: 'rgb(251 191 36 / 0.12)' },
        },
        'cell-beat': {
          '0%, 100%': { transform: 'scale(1)', opacity: '0.55' },
          '50%': { transform: 'scale(1.15)', opacity: '0.9' },
        },
      },
      animation: {
        'cell-tint': 'cell-tint 6s ease-in-out infinite',
        'cell-beat': 'cell-beat 1.6s ease-in-out infinite',
      },
      fontFamily: {
        sans: ['Lexend', 'sans-serif'],
        mono: ['Fira Code', 'monospace'],
      },
    },
  },
  plugins: [],
}
