import type { Metadata } from 'next';
import { ExportReveal } from './export-reveal';

export const metadata: Metadata = {
  title: 'One-time key export',
  robots: { index: false, follow: false, nocache: true },
};

export const dynamic = 'force-dynamic';

export default function ExportTokenPage() {
  return <ExportReveal />;
}
