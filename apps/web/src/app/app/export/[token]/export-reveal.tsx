'use client';

import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { LuArrowLeft, LuCheck, LuCopy } from 'react-icons/lu';
import { apiFetch } from '@/lib/api';
import { ConnectWalletButton } from '@/components/connect-wallet';
import { InfoTip } from '@/components/info-tip';
import { EmptyState, Note } from '@/components/ui';
import { toast } from 'sonner';

interface ExportResult {
  walletId: string;
  address: string;
  privateKey: string;
}

const CLEAR_SECONDS = 60;

export function ExportReveal() {
  const params = useParams<{ token: string | string[] }>();
  const token = Array.isArray(params.token) ? (params.token[0] ?? '') : (params.token ?? '');
  const [result, setResult] = useState<ExportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [seconds, setSeconds] = useState(CLEAR_SECONDS);
  const [copied, setCopied] = useState(false);
  // The token is single-use, so StrictMode's double effect (and any re-render)
  // must reuse one in-flight request instead of issuing a second reveal.
  const request = useRef<{ token: string; promise: Promise<ExportResult> } | null>(null);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;

    if (!request.current || request.current.token !== token) {
      request.current = {
        token,
        promise: apiFetch<ExportResult>('/v1/wallets/export/reveal', {
          method: 'POST',
          body: JSON.stringify({ token }),
        }),
      };
    }

    void request.current.promise
      .then((response) => {
        if (cancelled) return;
        setResult(response);
        setSeconds(CLEAR_SECONDS);
        setError(null);
        setLoading(false);
        // Keep the one-time token out of the address bar and browser history.
        window.history.replaceState({}, '', '/app/export');
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(
          cause instanceof Error
            ? cause.message
            : 'This export link is no longer valid. It may have expired or already been used.',
        );
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!result) return;

    const timer = window.setInterval(() => {
      setSeconds((value) => Math.max(0, value - 1));
    }, 1_000);

    return () => window.clearInterval(timer);
  }, [result]);

  useEffect(() => {
    if (result && seconds <= 0) {
      setResult(null);
      setCopied(false);
      setError(null);
    }
  }, [result, seconds]);

  const clearNow = useCallback(() => {
    setResult(null);
    setCopied(false);
    setError(null);
    setSeconds(0);
    toast.success('Private key cleared', {
      description: 'The key was removed from this page.',
    });
  }, []);

  async function copyKey() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.privateKey);
      setCopied(true);
      toast.success('Private key copied', {
        description: 'The key is on your clipboard and clears from this page when the timer ends.',
      });
    } catch {
      setCopied(false);
      toast.error('Could not copy private key', {
        description: 'Select the key above and copy it manually.',
      });
    }
  }

  const meta = result
    ? `CLEARS IN ${seconds}S`
    : loading
      ? 'OPENING'
      : error
        ? 'UNAVAILABLE'
        : 'CLEARED';

  return (
    <main className="grid min-h-screen place-items-center px-4 py-10 sm:py-14">
      <div className="page-enter w-full max-w-2xl">
        <Link className="back-link" href="/app">
          <LuArrowLeft aria-hidden="true" /> Back to app
        </Link>

        <div className="window mt-5">
          <div className="window-bar">
            <span className="window-bar-dot" aria-hidden="true" />
            <span className="window-bar-dot" aria-hidden="true" />
            <span className="window-bar-dot window-bar-dot-accent" aria-hidden="true" />
            <span className="window-bar-title">Private key export</span>
            <span className="window-bar-meta">{meta}</span>
          </div>
          <div className="window-body">
            <p className="eyebrow text-brand">One-time export</p>
            <h1 className="page-title mt-2 text-[clamp(24px,3.2vw,34px)]">Your private key</h1>

            {loading ? (
              <div className="mt-5 grid gap-3" aria-busy="true" aria-label="Opening export link">
                <span className="skeleton skeleton-line w-2/3" />
                <span className="skeleton skeleton-block w-full" />
                <p className="field-hint m-0">Unlocking this one-time link…</p>
              </div>
            ) : error ? (
              <div className="mt-5 grid gap-4">
                <Note tone="danger" role="alert">
                  {error}
                </Note>
                <p className="body-copy text-sm">
                  Export links expire quickly and can only be opened once. Start a new export from
                  the wallet panel if you still need the key.
                </p>
                <ConnectWalletButton className="btn btn-secondary btn-block">
                  Return to wallet
                </ConnectWalletButton>
              </div>
            ) : result ? (
              <div className="mt-5 grid gap-4">
                <Note tone="warning">
                  <strong>Anyone with this key controls the wallet.</strong>
                  <span className="mt-1 block text-[var(--text-muted)]">
                    Save it in a password manager or hardware-backed vault. Never paste it into
                    Discord, Telegram, a support chat, or any website you do not control.
                  </span>
                </Note>

                <div>
                  <p className="data-label m-0 text-[var(--text-muted)]">Address</p>
                  <p className="mt-1 mb-0 font-mono text-[13px] font-semibold break-all">
                    {result.address}
                  </p>
                </div>

                <div className="field">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                      <label htmlFor="exported-key" className="field-label">
                        Private key
                      </label>
                      <InfoTip label="About key clearing">
                        <p>
                          For your security, this key is only shown on this page for 60 seconds.
                          Copy it somewhere safe before it clears or you leave.
                        </p>
                      </InfoTip>
                    </div>
                    <span className="badge badge-warning tabular">Clears in {seconds}s</span>
                  </div>
                  <textarea
                    id="exported-key"
                    className="textarea h-24 resize-none font-mono text-xs"
                    readOnly
                    spellCheck={false}
                    autoComplete="off"
                    value={result.privateKey}
                    onFocus={(event) => event.currentTarget.select()}
                  />
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    className="btn btn-primary flex-1"
                    onClick={() => void copyKey()}
                  >
                    {copied ? (
                      <>
                        <LuCheck className="inline-icon" aria-hidden="true" /> Copied
                      </>
                    ) : (
                      <>
                        <LuCopy className="inline-icon" aria-hidden="true" /> Copy key
                      </>
                    )}
                  </button>
                  <button type="button" className="btn btn-secondary flex-1" onClick={clearNow}>
                    Clear now
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-5 grid gap-4">
                <EmptyState title="Key cleared">
                  The key has been cleared from this page. The one-time link cannot be used again.
                </EmptyState>
                <ConnectWalletButton className="btn btn-secondary btn-block">
                  Return to wallet
                </ConnectWalletButton>
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
