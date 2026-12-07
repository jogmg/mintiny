export interface ScatterInviteList {
  id: string;
  name: string;
  priceWei: string;
  priceDecimals: number;
  currencySymbol: string;
  currencyAddress?: string;
  startTime?: Date;
  endTime?: Date;
  /** `undefined` means the list is unlimited. */
  walletLimit?: number;
  /** `undefined` means the list is unlimited. */
  listLimit?: number;
  unitSize?: number;
  root?: string;
  raw: unknown;
}

export interface ScatterEligibleListResolution {
  found: boolean;
  eligible: boolean;
  listId?: string;
  priceWei?: string;
  maxMintable?: number;
  name?: string;
  reason: string;
  lists: ScatterInviteList[];
}

/**
 * Scatter reports limits as an unsigned 32-bit maximum when a list is
 * unlimited (4294967295). Anything at or above that is treated as unlimited so
 * the UI does not show a nonsensical 4.29 billion mint cap.
 */
const UNLIMITED_LIMIT = 4_294_967_295;

interface ScatterInviteListPayload {
  id?: unknown;
  name?: unknown;
  currency_address?: unknown;
  currency_symbol?: unknown;
  token_price?: unknown;
  decimals?: unknown;
  start_time?: unknown;
  end_time?: unknown;
  wallet_limit?: unknown;
  list_limit?: unknown;
  unit_size?: unknown;
  root?: unknown;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asInteger(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 0 ? value : undefined;
  }
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
  }
  return undefined;
}

function boundedLimit(value: unknown): number | undefined {
  const parsed = asInteger(value);
  if (parsed === undefined || parsed >= UNLIMITED_LIMIT) return undefined;
  return parsed;
}

function asDate(value: unknown): Date | undefined {
  if (typeof value !== 'string' || value.length === 0) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * Convert a decimal price string (for example `"0.0075"` with 18 decimals) into
 * a base-unit integer string without going through floating point.
 */
export function decimalToWei(value: unknown, decimals: unknown): string {
  const decimalPlaces = asInteger(decimals) ?? 18;
  const text =
    typeof value === 'number'
      ? Number.isFinite(value)
        ? String(value)
        : '0'
      : typeof value === 'string'
        ? value.trim()
        : '0';

  if (!/^\d*(\.\d*)?$/.test(text) || text === '' || text === '.') return '0';
  const [whole = '0', fraction = ''] = text.split('.');
  const padded = (fraction + '0'.repeat(decimalPlaces)).slice(0, decimalPlaces);
  try {
    return BigInt(`${whole || '0'}${padded}`).toString();
  } catch {
    return '0';
  }
}

function parseList(value: unknown): ScatterInviteList | null {
  const raw = record(value);
  if (!raw) return null;
  const payload = raw as ScatterInviteListPayload;
  const id = asString(payload.id);
  const name = asString(payload.name);
  if (!id || !name) return null;

  const walletLimit = boundedLimit(payload.wallet_limit);
  const listLimit = boundedLimit(payload.list_limit);
  const priceDecimals = asInteger(payload.decimals) ?? 18;

  return {
    id,
    name,
    priceWei: decimalToWei(payload.token_price, priceDecimals),
    priceDecimals,
    currencySymbol: asString(payload.currency_symbol) ?? 'ETH',
    ...(asString(payload.currency_address)
      ? { currencyAddress: asString(payload.currency_address) }
      : {}),
    ...(asDate(payload.start_time) ? { startTime: asDate(payload.start_time) } : {}),
    ...(asDate(payload.end_time) ? { endTime: asDate(payload.end_time) } : {}),
    ...(walletLimit !== undefined ? { walletLimit } : {}),
    ...(listLimit !== undefined ? { listLimit } : {}),
    ...(asInteger(payload.unit_size) !== undefined
      ? { unitSize: asInteger(payload.unit_size) }
      : {}),
    ...(asString(payload.root) ? { root: asString(payload.root) } : {}),
    raw: value,
  };
}

/**
 * Parse the array returned by
 * `GET /v1/collection/{slug}/eligible-invite-lists`.
 */
export function parseScatterInviteLists(payload: unknown): ScatterInviteList[] {
  const items = Array.isArray(payload)
    ? payload
    : Array.isArray(record(payload)?.lists)
      ? (record(payload)?.lists as unknown[])
      : [];
  const lists: ScatterInviteList[] = [];
  for (const item of items) {
    const parsed = parseList(item);
    if (parsed) lists.push(parsed);
  }
  return lists;
}

function isPublicList(list: ScatterInviteList): boolean {
  return list.name.trim().toLowerCase() === 'public';
}

export function isScatterPublicList(list: ScatterInviteList): boolean {
  return isPublicList(list);
}

function byPriceAscending(left: ScatterInviteList, right: ScatterInviteList): number {
  const a = BigInt(left.priceWei);
  const b = BigInt(right.priceWei);
  return a < b ? -1 : a > b ? 1 : left.name.localeCompare(right.name);
}

/**
 * Resolve an eligibility result from the lists Scatter returned for a wallet.
 * The endpoint already filters to lists the wallet can mint from; when several
 * lists are returned we prefer the stage's list id, then the cheapest list.
 */
export function resolveScatterEligibleWallet(
  payload: unknown,
  wallet: `0x${string}`,
  options: { stageListId?: string; now?: Date } = {},
): ScatterEligibleListResolution {
  const now = options.now ?? new Date();
  const lists = parseScatterInviteLists(payload).filter(
    (list) => !list.endTime || list.endTime.getTime() > now.getTime(),
  );
  if (lists.length === 0) {
    return {
      found: false,
      eligible: false,
      reason: 'Wallet is not eligible for any Scatter invite list',
      lists,
    };
  }

  const stageList = options.stageListId
    ? lists.find((list) => list.id === options.stageListId)
    : undefined;

  if (options.stageListId && !stageList) {
    return {
      found: false,
      eligible: false,
      reason: 'Wallet is not present in this Scatter invite list',
      lists,
    };
  }

  const cheapest = stageList ?? [...lists].sort(byPriceAscending)[0]!;
  return {
    found: true,
    eligible: true,
    listId: cheapest.id,
    priceWei: cheapest.priceWei,
    ...(cheapest.walletLimit !== undefined ? { maxMintable: cheapest.walletLimit } : {}),
    name: cheapest.name,
    reason: `Wallet is eligible for the Scatter list "${cheapest.name}" (${wallet.toLowerCase()})`,
    lists,
  };
}

function eligibleListsUrl(apiUrl: string, slug: string, wallet?: `0x${string}`): string {
  const base = apiUrl.replace(/\/$/, '');
  const encoded = encodeURIComponent(slug);
  const query = wallet ? `?minterAddress=${encodeURIComponent(wallet.toLowerCase())}` : '';
  return `${base}/collection/${encoded}/eligible-invite-lists${query}`;
}

async function fetchLists(
  options: {
    fetch: typeof globalThis.fetch;
    apiUrl: string;
    slug: string;
  },
  wallet?: `0x${string}`,
): Promise<{ ok: true; lists: ScatterInviteList[] } | { ok: false; status: number }> {
  try {
    const response = await options.fetch(eligibleListsUrl(options.apiUrl, options.slug, wallet), {
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) return { ok: false, status: response.status };
    const payload = await response.json().catch(() => null);
    return { ok: true, lists: parseScatterInviteLists(payload) };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** Fetch the public invite lists used to build Scatter drop stages. */
export async function fetchScatterInviteLists(options: {
  fetch: typeof globalThis.fetch;
  apiUrl: string;
  slug: string;
}): Promise<ScatterInviteList[]> {
  const result = await fetchLists(options);
  return result.ok ? result.lists : [];
}

export async function fetchScatterEligibleLists(options: {
  fetch: typeof globalThis.fetch;
  apiUrl: string;
  slug: string;
  wallet: `0x${string}`;
  stageListId?: string;
}): Promise<ScatterEligibleListResolution> {
  const result = await fetchLists(options, options.wallet);

  if (!result.ok) {
    const reason =
      result.status === 404
        ? 'Scatter does not expose invite lists for this collection'
        : result.status === 0
          ? 'Scatter eligible-list request failed'
          : `Scatter eligible-list request failed with status ${result.status}`;
    return { found: false, eligible: false, reason, lists: [] };
  }

  return resolveScatterEligibleWallet(
    result.lists.map((list) => list.raw),
    options.wallet,
    options.stageListId ? { stageListId: options.stageListId } : {},
  );
}
