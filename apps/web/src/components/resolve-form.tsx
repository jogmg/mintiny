'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch } from '@/lib/api';
import type { CollectionResponse } from '@/lib/collections';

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
    <form onSubmit={onSubmit} className="mt-8">
      <label className="text-muted mb-2 block text-sm font-medium" htmlFor="drop-input">
        Collection link or contract
      </label>
      <div className="flex flex-col gap-3 sm:flex-row">
        <input
          id="drop-input"
          className="border-line bg-surface min-w-0 flex-1 rounded-lg border px-4 py-3 text-sm outline-none focus:border-[var(--color-brand)]"
          placeholder="https://opensea.io/collection/toadlings or 0x… on base"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <button
          className="btn btn-primary shrink-0"
          type="submit"
          disabled={loading || !input.trim()}
        >
          {loading ? 'Resolving…' : 'Resolve drop'}
        </button>
      </div>

      {error ? (
        <p className="text-danger mt-3 text-sm" role="alert">
          {error}
        </p>
      ) : null}

      <div className="text-muted mt-4 grid gap-2 text-xs sm:grid-cols-2">
        <p>OpenSea collection, asset, or item URL</p>
        <p>Raw ERC-721/1155 contract, optionally with chain and quantity</p>
        <p>Scatter, Zora, or Manifold URLs when the contract is known</p>
        <p>Examples: “0x… on base”, “toadlings”, “in 5m” is not a target</p>
      </div>
    </form>
  );
}
