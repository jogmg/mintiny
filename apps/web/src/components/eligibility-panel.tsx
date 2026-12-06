'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

interface EligibilityResult {
  wallet: `0x${string}`;
  stageId: string;
  stage: string;
  result: 'eligible' | 'ineligible' | 'unknown';
  priceWei: string;
  maxMintable?: number;
  reason: string;
  confidence: 'on-chain' | 'authenticated' | 'inferred';
  publicFallback: boolean;
  checkedAt: string;
}

interface EligibilityResponse {
  dropId: string;
  wallets: number;
  results: EligibilityResult[];
}

export function EligibilityPanel({ dropId, stageId }: { dropId: string; stageId?: string }) {
  const [data, setData] = useState<EligibilityResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function check() {
    setLoading(true);
    setError(null);
    try {
      const response = await apiFetch<EligibilityResponse>(`/v1/drops/${dropId}/eligibility`, {
        method: 'POST',
        body: JSON.stringify(stageId ? { stageId } : {}),
      });
      setData(response);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not check eligibility');
      setData(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setData(null);
    setError(null);
  }, [dropId, stageId]);

  return (
    <div className="border-line mt-4 rounded-xl border p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold">Eligibility</p>
          <p className="text-muted mt-1 text-xs">Check the signed-in wallet for this stage.</p>
        </div>
        <button
          className="btn btn-secondary px-3 py-2 text-xs"
          type="button"
          onClick={check}
          disabled={loading}
        >
          {loading ? 'Checking…' : 'Check eligibility'}
        </button>
      </div>

      {error ? <p className="mt-3 text-sm text-danger">{error}</p> : null}

      {data ? (
        <ul className="mt-3 grid gap-2">
          {data.results.map((item) => (
            <li key={`${item.wallet}:${item.stageId}`} className="bg-surface-muted rounded-lg p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold capitalize">{item.stage}</span>
                <span className={`pill px-2 py-0.5 text-[11px] ${resultClass(item.result)}`}>
                  {item.result}
                </span>
              </div>
              <p className="text-muted mt-1 text-xs">{item.reason}</p>
              <p className="text-muted mt-1 text-[11px]">
                {item.confidence} ·{' '}
                {item.publicFallback ? 'public fallback exists' : 'no public fallback'}
              </p>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function resultClass(result: EligibilityResult['result']): string {
  if (result === 'eligible') return 'bg-success/15 text-success';
  if (result === 'ineligible') return 'bg-danger/15 text-danger';
  return 'bg-warning/15 text-warning';
}
