import type { CollectionResponse } from './collections';

const SERVER_API_BASE = (
  process.env.API_INTERNAL_URL ??
  process.env.NEXT_PUBLIC_API_URL ??
  process.env.API_URL ??
  'http://localhost:4000'
).replace(/\/+$/, '');

export class ServerApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ServerApiError';
  }
}

async function serverApiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  const response = await fetch(`${SERVER_API_BASE}${path}`, {
    cache: 'no-store',
    ...init,
    headers,
  });

  const payload = (await response.json().catch(() => null)) as
    (T & { error?: { code?: string; message?: string } }) | null;

  if (!response.ok) {
    throw new ServerApiError(
      payload?.error?.message ?? `Request failed with status ${response.status}`,
      response.status,
      payload?.error?.code,
    );
  }

  return payload as T;
}

/**
 * Resolve a page ref. Accepted refs:
 * - `chain:contract` (from the lookup form)
 * - a raw `0x…` contract (defaults to Ethereum)
 * - an OpenSea collection slug
 * - a full supported URL (encode it in the ref)
 */
export async function getDropForRef(ref: string): Promise<CollectionResponse> {
  const decoded = decodeURIComponent(ref);
  let input = decoded;

  if (/^https?:\/\//i.test(decoded)) {
    input = decoded;
  } else if (decoded.includes(':') && /^[^:]+:0x[0-9a-fA-F]{40}$/i.test(decoded)) {
    const [chain, contract] = decoded.split(':');
    input = `${contract} on ${chain}`;
  } else if (/^0x[0-9a-fA-F]{40}$/.test(decoded)) {
    input = decoded;
  } else {
    input = `https://opensea.io/collection/${decoded}`;
  }

  return serverApiFetch<CollectionResponse>('/v1/collections/resolve', {
    method: 'POST',
    body: JSON.stringify({ input }),
  });
}

export async function resolveCollection(input: string): Promise<CollectionResponse> {
  return serverApiFetch<CollectionResponse>('/v1/collections/resolve', {
    method: 'POST',
    body: JSON.stringify({ input }),
  });
}
