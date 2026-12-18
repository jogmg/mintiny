'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { LuArrowLeft, LuArrowUpRight } from 'react-icons/lu';
import { apiFetch } from '@/lib/api';
import { SiteHeader } from '@/components/site-header';
import { AppShell, Note, Window } from '@/components/ui';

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

  const pending = execution && !['confirmed', 'reverted', 'failed'].includes(execution.status);
  const tone =
    execution?.status === 'confirmed'
      ? 'badge-success'
      : execution?.status === 'reverted' || execution?.status === 'failed'
        ? 'badge-danger'
        : 'badge-upcoming';

  return (
    <main className="min-h-screen">
      <SiteHeader />

      <AppShell narrow>
        <Link className="back-link page-enter" href="/app/drop">
          <LuArrowLeft aria-hidden="true" /> Back to drops
        </Link>

        <div className="page-enter mt-5">
          <p className="eyebrow text-brand">Receipt</p>
          <h1 className="page-title mt-2">Mint receipt</h1>
          <p className="body-copy mt-3 text-sm">
            {pending
              ? 'This receipt refreshes every two seconds until the execution reaches a final state.'
              : 'Execution details are read from the mint engine. Open the explorer link to confirm the transaction on-chain.'}
          </p>
        </div>

        <Window
          title="Execution receipt"
          meta={execution ? execution.status.toUpperCase() : error ? 'ERROR' : 'LOADING'}
          className="page-enter mt-6"
        >
          {error ? (
            <Note tone="danger" role="alert">
              {error}
            </Note>
          ) : null}

          {!execution && !error ? (
            <div className="grid gap-3" aria-busy="true" aria-label="Loading receipt">
              <span className="skeleton skeleton-title w-1/2" />
              <span className="skeleton skeleton-line w-full" />
              <span className="skeleton skeleton-line w-5/6" />
              <span className="skeleton skeleton-block w-full" />
            </div>
          ) : null}

          {execution ? (
            <>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b-2 border-dashed border-[var(--border-soft)] pb-4">
                <p className="m-0 text-sm font-bold">Transaction status</p>
                <span className={`badge ${tone}`} aria-live="polite">
                  {pending ? <span className="badge-dot" aria-hidden="true" /> : null}
                  {execution.status}
                </span>
              </div>
              <dl className="m-0">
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
                {execution.gasUsed ? (
                  <ReceiptRow label="Gas used" value={execution.gasUsed} />
                ) : null}
                {execution.errorCode ? (
                  <ReceiptRow
                    label="Error"
                    value={`${execution.errorCode}: ${execution.errorMessage ?? ''}`}
                  />
                ) : null}
              </dl>
              {execution.explorer ? (
                <a
                  className="btn btn-primary btn-block mt-6"
                  href={execution.explorer}
                  target="_blank"
                  rel="noreferrer"
                >
                  View transaction in explorer{' '}
                  <LuArrowUpRight className="inline-icon" aria-hidden="true" />
                </a>
              ) : null}
            </>
          ) : null}
        </Window>
      </AppShell>
    </main>
  );
}

function ReceiptRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="receipt-row">
      <dt>{label}</dt>
      <dd className={mono ? 'is-mono' : undefined}>{value}</dd>
    </div>
  );
}
