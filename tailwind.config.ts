import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: 'rgb(var(--bg-canvas-rgb) / <alpha-value>)',
        toolbar: 'rgb(var(--bg-toolbar-rgb) / <alpha-value>)',
        chassis: 'rgb(var(--surface-chassis-rgb) / <alpha-value>)',
        bezel: 'rgb(var(--surface-bezel-rgb) / <alpha-value>)',
        screen: 'rgb(var(--surface-screen-rgb) / <alpha-value>)',
        structural: 'rgb(var(--border-structural-rgb) / <alpha-value>)',
        subtle: 'rgb(var(--border-subtle-rgb) / <alpha-value>)',
        accent: {
          DEFAULT: 'rgb(var(--accent-primary-rgb) / <alpha-value>)',
          hover: 'rgb(var(--accent-primary-hover-rgb) / <alpha-value>)',
        },
        textPrimary: 'rgb(var(--text-primary-rgb) / <alpha-value>)',
        textSecondary: 'rgb(var(--text-secondary-rgb) / <alpha-value>)',
        textMuted: 'rgb(var(--text-muted-rgb) / <alpha-value>)',
        status: {
          nominal: 'rgb(var(--status-nominal-rgb) / <alpha-value>)',
          warning: 'rgb(var(--status-warning-rgb) / <alpha-value>)',
          danger: 'rgb(var(--status-danger-rgb) / <alpha-value>)',
        },
        scope: {
          ch1: 'rgb(var(--scope-ch1-rgb) / <alpha-value>)',
          ch2: 'rgb(var(--scope-ch2-rgb) / <alpha-value>)',
          ch3: 'rgb(var(--scope-ch3-rgb) / <alpha-value>)',
          ch4: 'rgb(var(--scope-ch4-rgb) / <alpha-value>)',
          math: 'rgb(var(--scope-math-rgb) / <alpha-value>)',
          trigger: 'rgb(var(--scope-trigger-rgb) / <alpha-value>)',
        },
      },
      boxShadow: {
        chassis: 'var(--shadow-chassis)',
        knob: 'var(--shadow-knob)',
      },
      fontFamily: {
        display: ['var(--font-display)'],
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },
      borderRadius: {
        chassis: 'var(--radius-chassis)',
        card: 'var(--radius-card)',
        control: 'var(--radius-control)',
      },
    },
  },
  plugins: [],
};

export default config;
