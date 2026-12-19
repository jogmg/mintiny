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
    'Find an NFT drop, review its mint stages, and mint safely from the web, Discord, or Telegram.',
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
  themeColor: '#e8e5d9',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`antialiased ${display.variable} ${mono.variable}`}>
      <body className="desk">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
