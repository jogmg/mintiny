export default function AppLoading() {
  return (
    <div className="page-wrap py-8 sm:py-12">
      <div className="window" aria-busy="true" aria-label="Loading desk">
        <div className="window-bar">
          <span className="window-bar-dot" aria-hidden="true" />
          <span className="window-bar-dot" aria-hidden="true" />
          <span className="window-bar-dot window-bar-dot-accent" aria-hidden="true" />
          <span className="window-bar-title">Mint desk</span>
          <span className="window-bar-meta">LOADING</span>
        </div>
        <div className="window-body grid gap-4">
          <span className="skeleton skeleton-title w-48" />
          <span className="skeleton skeleton-line w-2/3" />
          <span className="skeleton skeleton-block w-full" />
          <span className="skeleton skeleton-line w-1/2" />
        </div>
      </div>
    </div>
  );
}
