'use client';

import { useEffect, useState } from 'react';
import type { StageView } from '@/lib/collections';
import { MintPanel } from './mint-panel';
import { SchedulePanel } from './schedule-panel';

export type MintTab = 'now' | 'schedule';

/**
 * Hosts the drop page's primary minting actions. Upcoming drops open on the
 * schedule/watch tab; live drops open on mint-now.
 */
export function MintActions({
  collectionChain,
  stages,
  initialTab = 'now',
}: {
  collectionChain: string;
  stages: StageView[];
  initialTab?: MintTab;
}) {
  const [tab, setTab] = useState<MintTab>(initialTab);

  // Follow the recommended tab when navigating between drops without a remount.
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  return (
    <div>
      <div
        className="bg-surface-muted grid grid-cols-2 gap-1 rounded-xl p-1"
        role="tablist"
        aria-label="Mint action"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'now'}
          className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
            tab === 'now' ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink'
          }`}
          onClick={() => setTab('now')}
        >
          Mint now
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'schedule'}
          className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
            tab === 'schedule' ? 'bg-brand text-on-brand' : 'text-muted hover:text-ink'
          }`}
          onClick={() => setTab('schedule')}
        >
          Schedule / watch
        </button>
      </div>

      <div className="mt-4">
        {tab === 'now' ? (
          <MintPanel collectionChain={collectionChain} stages={stages} />
        ) : (
          <SchedulePanel collectionChain={collectionChain} stages={stages} />
        )}
      </div>
    </div>
  );
}
