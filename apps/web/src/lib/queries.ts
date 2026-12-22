'use client';

import { useQuery, type QueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect } from 'react';
import { apiFetch, type ApiRequestError } from './api';
import { isTerminalJob, type JobView, type NotificationView } from './jobs';
import { setUnreadNotificationCount } from './notifications';
import type { ChainGasResponse, PricesResponse } from './prices';
import type { RealtimeStatus } from './use-realtime';

export interface WalletSummary {
  id: string;
  address: string;
  label?: string;
  custody?: string;
  chainScope?: string[];
  ephemeral?: boolean;
  burnAfterMint?: boolean;
  keyVersion?: number;
  ephemeralExpiresAt?: string;
  lastUsedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MeResponse {
  user: { id: string; displayName?: string };
  wallets: WalletSummary[];
  identities: unknown[];
  session?: { address: string };
}

export interface OpenSeaSessionStatus {
  verified: boolean;
  address: string;
  scopes?: string[];
  verifiedAt?: string;
  expiresAt?: string;
  error?: { code: string; message: string };
}

export interface EligibilityResult {
  wallet: `0x${string}`;
  stageId: string;
  stage: string;
  result: 'eligible' | 'ineligible' | 'unknown' | 'entitlement_required';
  priceWei: string;
  maxMintable?: number;
  reason: string;
  confidence: 'on-chain' | 'authenticated' | 'inferred';
  publicFallback: boolean;
  checkedAt: string;
}

export interface EligibilityResponse {
  dropId: string;
  wallets: number;
  results: EligibilityResult[];
}

export interface NotificationFeed {
  notifications: NotificationView[];
  unread: number;
}

/**
 * Every shared server-state key lives here so components agree on identity and
 * invalidation can target a whole family by prefix.
 */
export const qk = {
  me: ['me'] as const,
  openSeaSession: (wallet: string | null) => ['opensea-session', wallet ?? ''] as const,
  openSeaSessionAll: ['opensea-session'] as const,
  eligibility: (dropId: string, wallet: string | null) =>
    ['eligibility', dropId, wallet ?? ''] as const,
  eligibilityAll: ['eligibility'] as const,
  jobs: ['jobs'] as const,
  job: (id: string) => ['jobs', 'detail', id] as const,
  notifications: ['notifications'] as const,
  // Public market data: not account-scoped, so sign-out must not clear it.
  prices: ['prices'] as const,
  chainGas: (chain: string) => ['gas', chain] as const,
};

function isUnauthorized(cause: unknown): boolean {
  return typeof cause === 'object' && cause !== null && (cause as ApiRequestError).status === 401;
}

/**
 * Load the current account. A signed-out browser answers 401, which is a valid
 * state here rather than an error, so the shared query settles to `null`.
 */
export async function fetchMe(): Promise<MeResponse | null> {
  try {
    return await apiFetch<MeResponse>('/v1/auth/me');
  } catch (cause) {
    if (isUnauthorized(cause)) return null;
    throw cause;
  }
}

export function useMe() {
  return useQuery({
    queryKey: qk.me,
    queryFn: fetchMe,
    // Auth state changes outside this query (sign-in, sign-out, wallet edits),
    // so never trust a cached value for long and let invalidation drive it.
    staleTime: 0,
    retry: false,
  });
}

export function useOpenSeaSession(wallet: string | null, enabled = true) {
  return useQuery({
    queryKey: qk.openSeaSession(wallet),
    queryFn: () =>
      apiFetch<OpenSeaSessionStatus>(
        `/v1/opensea/session?address=${encodeURIComponent(wallet ?? '')}`,
      ),
    enabled: Boolean(wallet) && enabled,
    staleTime: 0,
    retry: false,
  });
}

export function useEligibility(dropId: string, wallet: string | null, enabled = true) {
  return useQuery({
    queryKey: qk.eligibility(dropId, wallet),
    queryFn: () =>
      apiFetch<EligibilityResponse>(`/v1/drops/${encodeURIComponent(dropId)}/eligibility`, {
        method: 'POST',
        body: JSON.stringify({ wallets: [wallet] }),
      }),
    enabled: Boolean(wallet) && enabled,
    staleTime: 0,
    retry: false,
  });
}

export function useUsdRates() {
  return useQuery({
    queryKey: qk.prices,
    queryFn: () => apiFetch<PricesResponse>('/v1/prices'),
    // Rates move slowly relative to a mint desk and the API caches upstream
    // reads, so keep a shared snapshot fresh for a minute at a time.
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}

export function useChainGas(chain: string | undefined) {
  return useQuery({
    queryKey: qk.chainGas(chain ?? ''),
    queryFn: () => apiFetch<ChainGasResponse>(`/v1/gas?chain=${encodeURIComponent(chain ?? '')}`),
    enabled: Boolean(chain),
    staleTime: 15_000,
    refetchInterval: 30_000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}

export async function fetchJobs(): Promise<JobView[]> {
  return apiFetch<JobView[]>('/v1/jobs');
}

export async function fetchJob(id: string): Promise<JobView> {
  return apiFetch<JobView>(`/v1/jobs/${encodeURIComponent(id)}`);
}

/** Feed rows and the unread total always come from the same account. */
export async function fetchNotificationFeed(): Promise<NotificationFeed> {
  const [notifications, count] = await Promise.all([
    apiFetch<NotificationView[]>('/v1/notifications?limit=50'),
    apiFetch<{ count: number }>('/v1/notifications/unread-count'),
  ]);
  return {
    notifications,
    unread: Number.isFinite(count.count) ? Math.max(0, Math.floor(count.count)) : 0,
  };
}

/** Socket frames push changes immediately; polling is only a safety net. */
const LIVE_POLL_MS = 60_000;

export function useJobs(realtimeStatus: RealtimeStatus) {
  return useQuery({
    queryKey: qk.jobs,
    queryFn: fetchJobs,
    staleTime: 0,
    retry: false,
    refetchInterval: realtimeStatus === 'live' ? LIVE_POLL_MS : 15_000,
  });
}

export function useJob(id: string, realtimeStatus: RealtimeStatus) {
  return useQuery({
    queryKey: qk.job(id),
    queryFn: () => fetchJob(id),
    enabled: Boolean(id),
    staleTime: 0,
    retry: false,
    refetchInterval: (query) => {
      const job = query.state.data;
      // Finished mints never change again; the live socket still delivers
      // late events while the detail is open.
      if (!job || isTerminalJob(job.status)) return false;
      return realtimeStatus === 'live' ? LIVE_POLL_MS : 5_000;
    },
  });
}

export function useNotificationFeed(realtimeStatus: RealtimeStatus) {
  const query = useQuery({
    queryKey: qk.notifications,
    queryFn: fetchNotificationFeed,
    staleTime: 0,
    retry: false,
    refetchInterval: realtimeStatus === 'live' ? LIVE_POLL_MS : 15_000,
  });

  // The header badge follows the same feed payload so both stay in sync.
  useEffect(() => {
    if (query.data) setUnreadNotificationCount(query.data.unread);
  }, [query.data]);

  return query;
}

/**
 * Refetch everything that depends on who is signed in, and drop data scoped to
 * the previous account. Call after sign-in, sign-out, or an account switch so
 * every surface updates without a page reload and stale account data cannot
 * linger in the cache.
 */
export async function refreshAuthState(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: qk.me }),
    // resetQueries notifies active observers, clearing old data immediately
    // before the refetch for the new account settles. Disabled queries (for
    // example OpenSea checks while signed out) are reset without refetching.
    queryClient.resetQueries({ queryKey: qk.openSeaSessionAll }),
    queryClient.resetQueries({ queryKey: qk.eligibilityAll }),
    queryClient.resetQueries({ queryKey: qk.jobs }),
    queryClient.resetQueries({ queryKey: qk.notifications }),
  ]);
}

/** Drop cached account-scoped lists and details (jobs, notifications). */
function clearAccountQueries(queryClient: QueryClient): void {
  void queryClient.resetQueries({ queryKey: qk.jobs });
  void queryClient.resetQueries({ queryKey: qk.notifications });
}

/**
 * Reset matching queries in place so active observers drop their data right
 * away, without starting a fetch. Used on sign-out where the observer still
 * has `enabled: true` until React re-renders with `me = null`; resetting them
 * through `resetQueries` would refetch with the cleared session and surface
 * avoidable 401 errors.
 */
function resetQueriesWithoutFetch(queryClient: QueryClient, queryKey: QueryKey): void {
  for (const query of queryClient.getQueryCache().findAll({ queryKey })) {
    query.reset();
  }
}

/**
 * Clear everything scoped to the signed-in account on sign-out. Setting `me`
 * to `null` immediately (instead of refetching) guarantees a failed logout
 * request cannot flash the previous account's wallets back on screen.
 */
export function clearAuthState(queryClient: QueryClient): void {
  queryClient.setQueryData(qk.me, null);
  resetQueriesWithoutFetch(queryClient, qk.openSeaSessionAll);
  resetQueriesWithoutFetch(queryClient, qk.eligibilityAll);
  clearAccountQueries(queryClient);
}

/** Refresh the account and vault wallet list after a wallet mutation. */
export async function refreshMe(queryClient: QueryClient): Promise<void> {
  await queryClient.invalidateQueries({ queryKey: qk.me });
}
