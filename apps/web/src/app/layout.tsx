import type { Metadata, Viewport } from 'next';
import { Providers } from './providers';
import './globals.css';

const origin = process.env.NEXT_PUBLIC_ORIGIN ?? 'http://localhost:3000';

export const metadata: Metadata = {
  title: {
    default: 'Mintiny — one mint engine, every surface',
    template: '%s · Mintiny',
  },
  description:
    'Plan, simulate, and execute NFT mints from the web, Discord, or Telegram with one shared engine.',
  metadataBase: new URL(origin),
  openGraph: {
    title: 'Mintiny',
    description: 'One mint engine. Every surface.',
    url: origin,
    siteName: 'Mintiny',
    type: 'website',
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f7f7fb' },
    { media: '(prefers-color-scheme: dark)', color: '#090910' },
  ],
};

const themeScript = `
try {
  var stored = localStorage.getItem('mintiny-theme');
  var dark = stored ? stored === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches;
  if (dark) document.documentElement.classList.add('dark');
} catch (e) {}
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
