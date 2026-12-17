import { SiteHeader } from '@/components/site-header';
import { AppShell } from '@/components/ui';

export default function RootLoading() {
  return (
    <main className="min-h-screen">
      <SiteHeader />
      <AppShell>
        <div className="window" aria-busy="true" aria-label="Loading page">
          <div className="window-bar">
            <span className="window-bar-dot" aria-hidden="true" />
            <span className="window-bar-dot" aria-hidden="true" />
            <span className="window-bar-dot window-bar-dot-accent" aria-hidden="true" />
            <span className="window-bar-title">Loading</span>
            <span className="window-bar-meta">PLEASE WAIT</span>
          </div>
          <div className="window-body grid gap-4">
            <span className="skeleton skeleton-title w-1/3" />
            <span className="skeleton skeleton-line w-2/3" />
            <span className="skeleton skeleton-block w-full" />
            <div className="grid gap-3 sm:grid-cols-3">
              <span className="skeleton h-20 w-full" />
              <span className="skeleton h-20 w-full" />
              <span className="skeleton h-20 w-full" />
            </div>
            <span className="skeleton skeleton-line w-1/2" />
          </div>
        </div>
      </AppShell>
    </main>
  );
}
