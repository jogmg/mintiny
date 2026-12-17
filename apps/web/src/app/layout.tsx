import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, Space_Grotesk } from 'next/font/google';
import { Providers } from './providers';
import './globals.css';

const display = Space_Grotesk({
  subsets: ['latin'],
  variable: '--font-display',
  display: 'swap',
});

const mono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-plex-mono',
  display: 'swap',
});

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
    { media: '(prefers-color-scheme: light)', color: '#e8e5d9' },
    { media: '(prefers-color-scheme: dark)', color: '#0c100c' },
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
    <html lang="en" suppressHydrationWarning className={`${display.variable} ${mono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="desk">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
