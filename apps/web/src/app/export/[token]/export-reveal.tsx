'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/api';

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
        setLoading(false);
        // Keep the one-time token out of the address bar and browser history.
        window.history.replaceState({}, '', '/export');
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        setError(
          cause instanceof Error
            ? cause.message
            : 'This export link is invalid or has already been used.',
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
    }
  }, [result, seconds]);

  const clearNow = useCallback(() => {
    setResult(null);
    setCopied(false);
    setSeconds(0);
  }, []);

  async function copyKey() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.privateKey);
      setCopied(true);
    } catch {
      setError('Could not copy automatically. Select the key and copy it manually.');
    }
  }

  return (
    <main className="min-h-screen">
      <div className="mx-auto w-full max-w-2xl px-6 py-12 sm:py-16">
        <Link className="text-muted hover:text-ink text-sm" href="/connect">
          ← Back to wallet
        </Link>

        <div className="card mt-8 p-6 sm:p-8">
          <p className="text-brand text-xs font-semibold tracking-[0.18em] uppercase">
            One-time export
          </p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
            Your vault private key
          </h1>

          {loading ? (
            <p className="text-muted mt-4 text-sm">Unlocking this one-time link…</p>
          ) : error ? (
            <div className="mt-4 space-y-4">
              <p className="text-danger text-sm">{error}</p>
              <p className="text-muted text-sm">
                Export links expire quickly and can only be opened once. Start a new export from the
                wallet panel if you still need the key.
              </p>
              <Link className="btn btn-secondary w-full" href="/connect">
                Return to wallet
              </Link>
            </div>
          ) : result ? (
            <div className="mt-4 space-y-4">
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
                <p className="font-semibold">Anyone with this key controls the wallet.</p>
                <p className="text-muted mt-1">
                  Save it in a password manager or hardware-backed vault. Never paste it into
                  Discord, Telegram, a support chat, or any website you do not control.
                </p>
              </div>

              <div>
                <p className="text-muted text-xs font-semibold tracking-[0.16em] uppercase">
                  Address
                </p>
                <p className="mt-1 font-mono text-sm break-all">{result.address}</p>
              </div>

              <div>
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor="exported-key" className="text-sm font-medium">
                    Private key
                  </label>
                  <span className="text-muted text-xs">Clears in {seconds}s</span>
                </div>
                <textarea
                  id="exported-key"
                  className="textarea-bordered textarea mt-2 h-24 resize-none font-mono text-xs"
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
                  {copied ? 'Copied' : 'Copy key'}
                </button>
                <button type="button" className="btn btn-secondary flex-1" onClick={clearNow}>
                  Clear now
                </button>
              </div>

              <p className="text-muted text-xs leading-relaxed">
                This page never stores the key. The key is removed from the page after 60 seconds or
                when you navigate away. Mintiny records an audit event for every export.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              <p className="text-muted text-sm">
                The key has been cleared from this page. The one-time link cannot be used again.
              </p>
              <Link className="btn btn-secondary w-full" href="/connect">
                Return to wallet
              </Link>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
