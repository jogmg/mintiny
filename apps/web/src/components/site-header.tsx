import Link from 'next/link';
import { ThemeToggle } from './theme-toggle';

export function SiteHeader() {
  return (
    <header className="border-line/70 bg-bg/80 sticky top-0 z-40 border-b backdrop-blur">
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-4">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="bg-brand text-on-brand grid h-8 w-8 place-items-center rounded-lg text-sm font-black">
            M
          </span>
          <span className="text-lg font-bold tracking-tight">Mintiny</span>
        </Link>

        <nav className="text-muted flex items-center gap-2 text-sm">
          <Link
            className="hover:text-ink hidden px-3 py-2 transition-colors sm:block"
            href="/app/drop"
          >
            Resolve drop
          </Link>
          <Link
            className="hover:text-ink hidden px-3 py-2 transition-colors sm:block"
            href="/app/jobs"
          >
            Jobs
          </Link>
          <Link
            className="hover:text-ink hidden px-3 py-2 transition-colors sm:block"
            href="/app/notifications"
          >
            Notifications
          </Link>
          <Link
            className="hover:text-ink hidden px-3 py-2 transition-colors sm:block"
            href="/#surfaces"
          >
            Surfaces
          </Link>
          <Link className="hover:text-ink hidden px-3 py-2 transition-colors sm:block" href="/#how">
            How it works
          </Link>
          <ThemeToggle />
          <Link className="btn btn-primary" href="/connect">
            Connect wallet
          </Link>
        </nav>
      </div>
    </header>
  );
}
