import type { Metadata } from 'next';
import { LuArrowLeft, LuArrowRight } from 'react-icons/lu';
import { ConnectWalletButton } from '@/components/connect-wallet';
import { Note, Window } from '@/components/ui';

export const metadata: Metadata = {
  title: 'Key export',
  robots: { index: false, follow: false, nocache: true },
};

export default function ExportLandingPage() {
  return (
    <main className="grid min-h-screen place-items-center px-4 py-10 sm:py-14">
      <div className="page-enter w-full max-w-2xl">
        <ConnectWalletButton className="connect-link back-link">
          <LuArrowLeft aria-hidden="true" /> Back to wallet
        </ConnectWalletButton>

        <Window title="Key export" meta="ONE-TIME LINK" className="mt-5">
          <p className="eyebrow text-brand">Key export</p>
          <h1 className="page-title mt-2 text-[clamp(24px,3.2vw,34px)]">
            Start an export from your wallet
          </h1>
          <p className="body-copy mt-4 text-sm">
            Vault key exports open through a short-lived, single-use link. Sign in, open the wallet
            panel, and choose <strong className="text-[var(--text)]">Export</strong> on the vault
            wallet you need. Mintiny asks for a fresh signature and records an audit event.
          </p>
          <Note tone="warning" className="mt-5">
            <strong>Key safety.</strong> Export links expire quickly and open only once. A revealed
            key is cleared from the page after 60 seconds.
          </Note>
          <ConnectWalletButton className="btn btn-primary btn-block mt-5">
            Go to wallet <LuArrowRight className="inline-icon" aria-hidden="true" />
          </ConnectWalletButton>
        </Window>
      </div>
    </main>
  );
}
