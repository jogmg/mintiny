import { AppHeader } from './app-header';
import { SiteHeader } from './site-header';
import { AppShell } from './ui';

/**
 * Full-height route loading shell shared by the root and /app loading files.
 * Mirrors the site header and desk chrome so transitions do not flash a short
 * panel or drop the navigation before the page's own skeleton mounts.
 */
export function PageLoading({
  label = 'Loading page',
  app = false,
}: {
  label?: string;
  app?: boolean;
}) {
  return (
    <main className="flex min-h-dvh flex-col">
      {app ? <AppHeader /> : <SiteHeader />}
      <AppShell className="flex flex-1 flex-col">
        <div className="window flex flex-1 flex-col" aria-busy="true" aria-label={label}>
          <div className="window-bar">
            <span className="window-bar-dot" aria-hidden="true" />
            <span className="window-bar-dot" aria-hidden="true" />
            <span className="window-bar-dot window-bar-dot-accent" aria-hidden="true" />
            <span className="window-bar-title">Loading</span>
            <span className="window-bar-meta">PLEASE WAIT</span>
          </div>
          <div className="window-body flex flex-1 flex-col gap-4">
            <div className="grid gap-2">
              <span className="skeleton skeleton-title w-1/3" />
              <span className="skeleton skeleton-line w-2/3" />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <span className="skeleton h-24 w-full" />
              <span className="skeleton h-24 w-full" />
              <span className="skeleton h-24 w-full" />
            </div>
            <span className="skeleton skeleton-block w-full flex-1" />
            <span className="skeleton skeleton-line w-1/2" />
          </div>
        </div>
      </AppShell>
    </main>
  );
}
