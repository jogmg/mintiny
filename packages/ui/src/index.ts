export type ThemeMode = 'light' | 'dark';

export const themeTokens = {
  fontFamily: {
    ui: "'Space Grotesk', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif",
    code: "'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  },
  radius: { none: '0', sm: '2px', md: '4px', lg: '6px', pill: '999px' },
  border: { width: '2px', hard: '2px solid var(--border)', soft: '2px solid var(--border-soft)' },
  shadow: { hard: '3px 3px 0 var(--shadow)', hardLg: '5px 5px 0 var(--shadow)' },
  spacing: { xs: '0.25rem', sm: '0.5rem', md: '1rem', lg: '1.5rem', xl: '2.5rem', xxl: '4rem' },
  layout: { content: '1180px', narrow: '820px', wide: '1320px', menubarHeight: '56px' },
  motion: { fast: '100ms', base: '160ms', enter: '280ms', easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' },
  color: {
    light: {
      background: '#e8e5d9',
      surface: '#fbfaf4',
      surfaceMuted: '#f0eee3',
      chrome: '#e4e1d4',
      text: '#171a15',
      textMuted: '#4d5349',
      border: '#1b1f19',
      borderSoft: '#b7bbae',
      primary: '#0c6b4e',
      primaryText: '#f7fff9',
      accent: '#c8ef70',
      accentText: '#182408',
      success: '#0b7a53',
      warning: '#985a00',
      danger: '#b33a2e',
    },
    dark: {
      background: '#0c100c',
      surface: '#151a14',
      surfaceMuted: '#1c231b',
      chrome: '#20271f',
      text: '#eef3e8',
      textMuted: '#a4ae9d',
      border: '#c5d0be',
      borderSoft: '#384235',
      primary: '#78dfae',
      primaryText: '#0a1b12',
      accent: '#c8ef70',
      accentText: '#182408',
      success: '#5fe0a5',
      warning: '#f1ba5d',
      danger: '#ff8175',
    },
  },
} as const;

export const brand = {
  name: 'Mintiny',
  tagline: 'One mint engine. Every surface.',
  identity: 'Mint desk',
} as const;
