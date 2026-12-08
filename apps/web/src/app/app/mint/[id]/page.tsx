'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { apiFetch } from '@/lib/api';
import { SiteHeader } from '@/components/site-header';

interface MintExecution {
  executionId: string;
  quoteId: string;
  walletId: string;
  chain: string;
  status: 'preparing' | 'sent' | 'confirmed' | 'reverted' | 'failed';
  txHash?: string;
  explorer?: string;
  blockNumber?: number;
  gasUsed?: string;
  errorCode?: string;
  errorMessage?: string;
}

export default function MintReceiptPage() {
  const params = useParams<{ id: string }>();
  const [execution, setExecution] = useState<MintExecution | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function refresh() {
      try {
        const result = await apiFetch<MintExecution>(`/v1/mints/${params.id}`);
        if (!active) return;
        setExecution(result);
        setError(null);
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Could not load the receipt');
      }
    }

    void refresh();
    const timer = window.setInterval(() => {
      if (!execution || !['confirmed', 'reverted', 'failed'].includes(execution.status))
        void refresh();
    }, 2000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [params.id, execution?.status]);

  return (
    <main className="min-h-screen">
      <SiteHeader />
      <div className="mx-auto w-full max-w-2xl px-6 py-12 sm:py-16">
        <Link className="text-muted hover:text-ink text-sm" href="/app/drop">
          ← Back to drops
        </Link>
        <div className="card mt-6 p-6 sm:p-8">
          <h1 className="text-xl font-bold">Mint receipt</h1>
          {error ? (
            <p className="mt-4 rounded-lg bg-danger/10 p-3 text-sm text-danger">{error}</p>
          ) : null}
          {!execution && !error ? (
            <p className="text-muted mt-4 text-sm">Loading receipt…</p>
          ) : null}
          {execution ? (
            <dl className="mt-6 space-y-4 text-sm">
              <ReceiptRow label="Status" value={execution.status} />
              <ReceiptRow label="Chain" value={execution.chain} />
              <ReceiptRow label="Execution ID" value={execution.executionId} mono />
              <ReceiptRow label="Quote ID" value={execution.quoteId} mono />
              {execution.txHash ? (
                <ReceiptRow label="Transaction" value={execution.txHash} mono />
              ) : null}
              {execution.blockNumber ? (
                <ReceiptRow label="Block" value={String(execution.blockNumber)} />
              ) : null}
              {execution.gasUsed ? <ReceiptRow label="Gas used" value={execution.gasUsed} /> : null}
              {execution.errorCode ? (
                <ReceiptRow
                  label="Error"
                  value={`${execution.errorCode}: ${execution.errorMessage ?? ''}`}
                />
              ) : null}
            </dl>
          ) : null}
          {execution?.explorer ? (
            <a
              className="btn btn-primary mt-6 w-full"
              href={execution.explorer}
              target="_blank"
              rel="noreferrer"
            >
              View transaction in explorer
            </a>
          ) : null}
        </div>
      </div>
    </main>
  );
}

function ReceiptRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="border-line flex items-start justify-between gap-4 border-t pt-4">
      <dt className="text-muted shrink-0">{label}</dt>
      <dd className={`text-right break-all ${mono ? 'font-mono text-xs' : 'font-semibold'}`}>
        {value}
      </dd>
    </div>
  );
}
