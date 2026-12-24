import plugin from 'tailwindcss/plugin';

/** @type {import('tailwindcss').Config} */

export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    container: {
      center: true,
    },
    extend: {
      colors: {
        canvas: 'rgb(var(--calm-canvas) / <alpha-value>)',
        surface: 'rgb(var(--calm-surface) / <alpha-value>)',
        inset: 'rgb(var(--calm-inset) / <alpha-value>)',
        ink: 'rgb(var(--calm-ink) / <alpha-value>)',
        muted: 'rgb(var(--calm-muted) / <alpha-value>)',
        line: 'rgb(var(--calm-line) / <alpha-value>)',
        scrim: 'rgb(var(--calm-scrim) / <alpha-value>)',
        field: 'rgb(var(--calm-field) / <alpha-value>)',
        brand: 'rgb(var(--calm-brand) / <alpha-value>)',
        accent: 'rgb(var(--calm-accent) / <alpha-value>)',
        'accent-soft': 'rgb(var(--calm-accent-soft) / <alpha-value>)',
      },
      fontFamily: {
        sans: ['Geist Variable', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['Geist Mono Variable', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      // Five sizes: 12 (captions), 14 (default), 16, 20 and 28.
      fontSize: {
        lg: ['1.25rem', { lineHeight: '1.75rem' }],
        xl: ['1.25rem', { lineHeight: '1.75rem' }],
        '2xl': ['1.75rem', { lineHeight: '2.25rem' }],
        '3xl': ['1.75rem', { lineHeight: '2.25rem' }],
        '4xl': ['1.75rem', { lineHeight: '2.25rem' }],
      },
      // Three weights: regular, medium and semibold.
      fontWeight: {
        bold: '600',
        extrabold: '600',
        black: '600',
      },
      borderRadius: {
        panel: '0.875rem',
        control: '0.5rem',
        tag: '0.375rem',
      },
      boxShadow: {
        calm: '0 18px 50px -30px rgb(7 22 18 / 0.32)',
        float: '0 18px 42px -24px rgb(7 22 18 / 0.46)',
      },
      transitionDuration: {
        160: '160ms',
      },
      maxWidth: {
        workspace: '100rem',
      },
    },
  },
  plugins: [
    // desk: the side menu stays open beside the page; see src/lib/shellLayout.ts.
    // A variant, not a screen: a custom screen would switch off every max-* class.
    plugin(({ addVariant }) => addVariant('desk', '@media (min-width: 1024px), (min-width: 768px) and (min-height: 500px)')),
  ],
};
