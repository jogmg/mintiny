'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { LuArrowRight } from 'react-icons/lu';
import { apiFetch } from '@/lib/api';
import type { CollectionResponse } from '@/lib/collections';
import { Loader, Note } from './ui';

const EXAMPLES = [
  'OpenSea collection, asset, or item URL',
  'Raw ERC-721/1155 contract, optionally with chain and quantity',
  'Scatter, Zora, or Manifold URLs when the contract is known',
  'Examples: “0x… on base”, “toadlings”',
];

export function ResolveForm() {
  const router = useRouter();
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const data = await apiFetch<CollectionResponse>('/v1/collections/resolve', {
        method: 'POST',
        body: JSON.stringify({ input }),
      });
      // Prefer the OpenSea slug so a reload keeps the full OpenSea timeline.
      // Chain:contract refs fall back to on-chain probing, which loses the
      // platform stage metadata for OpenSea drops.
      const ref =
        data.collection.platform === 'opensea' && data.collection.slug
          ? data.collection.slug
          : `${data.collection.chain}:${data.collection.contract}`;
      router.push(`/app/drop/${encodeURIComponent(ref)}`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not resolve that link.');
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-0">
      <div className="field">
        <label className="field-label" htmlFor="drop-input">
          Collection link or contract
        </label>
        <div className="flex flex-col gap-3 sm:flex-row">
          <input
            id="drop-input"
            className="input min-w-0 flex-1"
            placeholder="https://opensea.io/collection/toadlings or 0x… on base"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <button
            className="btn btn-primary btn-lg shrink-0"
            type="submit"
            disabled={loading || !input.trim()}
          >
            {loading ? (
              <>
                <Loader /> Resolving…
              </>
            ) : (
              <>
                Resolve drop <LuArrowRight className="inline-icon" aria-hidden="true" />
              </>
            )}
          </button>
        </div>
        <p className="field-hint">
          Paste any supported drop URL, a collection slug, or a contract address with its chain.
        </p>
      </div>

      {error ? (
        <Note tone="danger" role="alert" className="mt-4">
          {error}
        </Note>
      ) : null}

      <div className="mt-5 grid gap-x-6 gap-y-2 border-t-2 border-dashed border-[var(--border-soft)] pt-4 sm:grid-cols-2">
        {EXAMPLES.map((example, index) => (
          <p key={example} className="m-0 flex items-start gap-2 text-xs leading-relaxed text-[var(--text-muted)]">
            <span className="font-mono text-[10px] font-semibold text-brand" aria-hidden="true">
              0{index + 1}
            </span>
            {example}
          </p>
        ))}
      </div>
    </form>
  );
}
