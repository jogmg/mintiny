export type ThemeMode = 'light' | 'dark';

export const themeTokens = {
  fontFamily:
    "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  radius: { sm: '0.5rem', md: '0.875rem', lg: '1.25rem', pill: '999px' },
  spacing: { xs: '0.25rem', sm: '0.5rem', md: '1rem', lg: '1.5rem', xl: '2.5rem' },
  color: {
    light: {
      background: '#f7f7fb',
      surface: '#ffffff',
      surfaceMuted: '#f0f0f7',
      text: '#101019',
      textMuted: '#5b5b6e',
      border: '#e2e2ee',
      primary: '#5b4bff',
      primaryText: '#ffffff',
      success: '#0f9d72',
      warning: '#b4730b',
      danger: '#d23b3b',
    },
    dark: {
      background: '#090910',
      surface: '#12121c',
      surfaceMuted: '#1a1a28',
      text: '#f3f3f8',
      textMuted: '#a5a5bb',
      border: '#2a2a3d',
      primary: '#8b7bff',
      primaryText: '#0b0b12',
      success: '#3ddc97',
      warning: '#ffc861',
      danger: '#ff6b6b',
    },
  },
} as const;

export const brand = {
  name: 'Mintiny',
  tagline: 'One mint engine. Every surface.',
} as const;
