import type { CacheStore } from '../types';

export interface OpenSeaContract {
  address: string;
  chain: string;
}

export interface OpenSeaCollectionPayload {
  collection?: string;
  name?: string;
  description?: string;
  image_url?: string;
  banner_image_url?: string;
  safelist_status?: string;
  owner?: string;
  total_supply?: number | string;
  contracts?: OpenSeaContract[];
  project_url?: string;
  external_url?: string;
  discord_url?: string;
  telegram_url?: string;
  twitter_username?: string;
  created_date?: string;
}

export interface OpenSeaDropStagePayload {
  uuid?: string;
  stage_type?: string;
  label?: string;
  /** Smallest-unit price string, e.g. wei for native ETH. */
  price?: string;
  price_currency_address?: string;
  start_time?: string;
  end_time?: string;
  max_per_wallet?: string | number | null;
  allowlist_wallet_count?: string | number | null;
  max_token_supply_for_stage?: string | number | null;
}

export interface OpenSeaDropPayload {
  collection_slug?: string;
  collection_name?: string;
  chain?: string;
  contract_address?: string;
  drop_type?: string;
  is_minting?: boolean;
  image_url?: string;
  opensea_url?: string;
  active_stage?: OpenSeaDropStagePayload | null;
  next_stage?: OpenSeaDropStagePayload | null;
  /** Stored in drop order, not sorted by start time. */
  stages?: OpenSeaDropStagePayload[];
  total_supply?: string | number;
  max_supply?: string | number;
  fee_bps?: number;
}

export interface OpenSeaLookup {
  payload: OpenSeaCollectionPayload;
  source: 'api' | 'html';
}

export interface OpenSeaPricePayload {
  currency?: string;
  decimals?: number;
  value?: string;
}

export interface OpenSeaListingPayload {
  chain?: string;
  status?: string;
  type?: string;
  asset?: { contract?: string; identifier?: string | null } | null;
  price?: { current?: OpenSeaPricePayload };
  price_per_item?: OpenSeaPricePayload;
  remaining_quantity?: number;
}

export interface OpenSeaCollectionStatsPayload {
  total?: {
    floor_price?: number;
    floor_price_symbol?: string;
  };
}

export interface OpenSeaClientOptions {
  apiKey?: string;
  apiUrl: string;
  fetch?: typeof fetch;
  cache?: CacheStore;
  cacheTtlSeconds?: number;
  userAgent?: string;
}

interface HtmlMetadata {
  title?: string;
  description?: string;
  image?: string;
  slug?: string;
  contract?: `0x${string}`;
  chain?: string;
}

const CHAIN_ALIASES: Record<string, string> = {
  eth: 'ethereum',
  ethereum: 'ethereum',
  mainnet: 'ethereum',
  base: 'base',
  matic: 'polygon',
  polygon: 'polygon',
  arb: 'arbitrum',
  arbitrum: 'arbitrum',
  op: 'optimism',
  optimism: 'optimism',
  zora: 'zora',
  bsc: 'bsc',
  bnb: 'bsc',
  avalanche: 'avalanche',
  avax: 'avalanche',
  bera: 'bera',
  berachain: 'bera',
  ink: 'ink',
  robinhood: 'robinhood',
  'robinhood-chain': 'robinhood',
  arc: 'arc',
  'arc-mainnet': 'arc',
};

const CHAIN_IDS: Record<string, string> = {
  '1': 'ethereum',
  '8453': 'base',
  '137': 'polygon',
  '42161': 'arbitrum',
  '10': 'optimism',
  '7777777': 'zora',
  '56': 'bsc',
  '43114': 'avalanche',
  '80094': 'bera',
  '57073': 'ink',
  '4663': 'robinhood',
  '5042': 'arc',
};

const CONTRACT_RE = /0x[0-9a-fA-F]{40}/;

export function normalizeOpenSeaChain(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return CHAIN_ALIASES[value.toLowerCase()] ?? CHAIN_IDS[value] ?? value.toLowerCase();
}

export class OpenSeaClient {
  private readonly apiUrl: string;
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly cache?: CacheStore;
  private readonly cacheTtlSeconds: number;
  private readonly userAgent: string;

  constructor(options: OpenSeaClientOptions) {
    this.apiUrl = options.apiUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? fetch;
    this.cache = options.cache;
    this.cacheTtlSeconds = options.cacheTtlSeconds ?? 300;
    this.userAgent = options.userAgent ?? 'Mintiny/0.1';
  }

  async getCollectionBySlug(slug: string): Promise<OpenSeaLookup | null> {
    const key = `opensea:slug:${slug.toLowerCase()}`;
    return this.cached(key, () =>
      this.request(`${this.apiUrl}/collections/${encodeURIComponent(slug)}`),
    );
  }

  async getCollectionByContract(chain: string, address: string): Promise<OpenSeaLookup | null> {
    const key = `opensea:contract:${chain.toLowerCase()}:${address.toLowerCase()}`;
    return this.cached(key, () =>
      this.request(
        `${this.apiUrl}/chain/${encodeURIComponent(chain)}/contract/${encodeURIComponent(
          address.toLowerCase(),
        )}`,
      ),
    );
  }

  /**
   * Fetch collection statistics, including OpenSea's reported floor price.
   * The stats endpoint requires an API key, so skip the request when none is
   * configured and let callers render the floor as unavailable.
   */
  async getCollectionStats(slug: string): Promise<OpenSeaCollectionStatsPayload | null> {
    if (!this.apiKey) return null;
    const key = `opensea:stats:${slug.toLowerCase()}`;
    return this.cached(key, async () => {
      const payload = await this.requestJson<OpenSeaCollectionStatsPayload>(
        `${this.apiUrl}/collections/${encodeURIComponent(slug)}/stats`,
      );
      return payload && typeof payload === 'object' && payload.total ? payload : null;
    });
  }

  /**
   * Fetch the cheapest active listings for a collection. Listings include the
   * exact base-unit price plus the asset contract and chain used to validate
   * that the quote belongs to the resolved collection.
   */
  async getBestListings(slug: string, limit = 20): Promise<OpenSeaListingPayload[] | null> {
    if (!this.apiKey) return null;
    const key = `opensea:listings:${slug.toLowerCase()}:${limit}`;
    return this.cached(key, async () => {
      const payload = await this.requestJson<{ listings?: unknown }>(
        `${this.apiUrl}/listings/collection/${encodeURIComponent(slug)}/best?limit=${limit}`,
      );
      return Array.isArray(payload?.listings)
        ? (payload.listings as OpenSeaListingPayload[])
        : null;
    });
  }

  /**
   * Fetch the OS2/Drops timeline for a collection slug. Returns `null` for a
   * missing drop or a rejected API key so the caller can fall back to on-chain
   * SeaDrop reads instead of failing the whole resolution.
   */
  async getDropBySlug(slug: string): Promise<OpenSeaDropPayload | null> {
    const key = `opensea:drop:${slug.toLowerCase()}`;
    return this.cached(key, async () => {
      const payload = await this.requestJson<unknown>(
        `${this.apiUrl}/drops/${encodeURIComponent(slug)}`,
      );
      return unwrapDropPayload(payload);
    });
  }

  async resolveUrl(input: string): Promise<OpenSeaLookup | null> {
    let url: URL;
    try {
      url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`);
    } catch {
      return null;
    }

    const host = url.hostname
      .toLowerCase()
      .replace(/^www\./, '')
      .replace(/^m\./, '');
    if (host !== 'opensea.io') return null;

    const segments = url.pathname.split('/').filter(Boolean);

    if (segments[0] === 'collection' && segments[1]) {
      return (await this.getCollectionBySlug(segments[1])) ?? this.htmlFallback(input, segments[1]);
    }

    if (segments[0] === 'assets' || segments[0] === 'item') {
      const second = segments[1];
      const third = segments[2];

      if (third && CONTRACT_RE.test(third)) {
        const chain = normalizeOpenSeaChain(second) ?? 'ethereum';
        return (
          (await this.getCollectionByContract(chain, third)) ?? this.htmlFallback(input, undefined)
        );
      }

      if (second && CONTRACT_RE.test(second)) {
        return (
          (await this.getCollectionByContract('ethereum', second)) ??
          this.htmlFallback(input, undefined)
        );
      }
    }

    return this.htmlFallback(input, undefined);
  }

  private async cached<T>(key: string, load: () => Promise<T | null>): Promise<T | null> {
    if (this.cache) {
      const cached = await this.cache.get<T>(key);
      if (cached) return cached;
    }

    const value = await load();
    if (value && this.cache) {
      await this.cache.set(key, value, this.cacheTtlSeconds);
    }
    return value;
  }

  private async request(url: string): Promise<OpenSeaLookup | null> {
    const payload = await this.requestJson<unknown>(url);
    const collection = unwrapPayload(payload);
    return collection ? { payload: collection, source: 'api' } : null;
  }

  private async requestJson<T>(url: string): Promise<T | null> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'user-agent': this.userAgent,
    };
    if (this.apiKey) headers['x-api-key'] = this.apiKey;

    try {
      const response = await this.fetchImpl(url, { headers });
      if (!response.ok) return null;
      return (await response.json()) as T;
    } catch {
      return null;
    }
  }

  private async htmlFallback(url: string, slug?: string): Promise<OpenSeaLookup | null> {
    try {
      const response = await this.fetchImpl(url, {
        headers: { accept: 'text/html', 'user-agent': this.userAgent },
      });
      if (!response.ok) return null;

      const html = await response.text();
      const metadata = parseHtmlMetadata(html);
      if (!metadata.title && !metadata.contract) return null;

      return {
        source: 'html',
        payload: {
          collection: metadata.slug ?? slug,
          name: metadata.title,
          description: metadata.description,
          image_url: metadata.image,
          safelist_status: 'unknown',
          contracts: metadata.contract
            ? [{ address: metadata.contract, chain: metadata.chain ?? 'ethereum' }]
            : undefined,
        },
      };
    } catch {
      return null;
    }
  }
}

function unwrapPayload(value: unknown): OpenSeaCollectionPayload | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const candidate =
    record.collection && typeof record.collection === 'object' ? record.collection : record;
  if (!candidate || typeof candidate !== 'object') return null;
  return candidate as OpenSeaCollectionPayload;
}

function unwrapDropPayload(value: unknown): OpenSeaDropPayload | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const candidate = record.drop && typeof record.drop === 'object' ? record.drop : record;
  return candidate as OpenSeaDropPayload;
}

function parseHtmlMetadata(html: string): HtmlMetadata {
  const title = metaContent(html, 'og:title') ?? titleTag(html);
  const description = metaContent(html, 'og:description') ?? metaContent(html, 'description');
  const image = metaContent(html, 'og:image');

  const slug =
    /opensea\.io\/collection\/([A-Za-z0-9_-]+)/i.exec(html)?.[1] ??
    /"collection"\s*:\s*"([A-Za-z0-9_-]+)"/i.exec(html)?.[1];

  const contractMatch =
    /"(?:contractAddress|contract_address|address|contract)"\s*:\s*"(0x[0-9a-fA-F]{40})"/i.exec(
      html,
    );
  const contract = contractMatch?.[1]?.toLowerCase() as `0x${string}` | undefined;

  const chainName = /"chain"\s*:\s*"([A-Za-z0-9_-]+)"/i.exec(html)?.[1];
  const chainId = /"chainId"\s*:\s*"?(\d+)"?/i.exec(html)?.[1];

  return {
    title: decodeEntities(title),
    description: decodeEntities(description),
    image: decodeEntities(image),
    slug,
    contract,
    chain: normalizeOpenSeaChain(chainName) ?? (chainId ? CHAIN_IDS[chainId] : undefined),
  };
}

function metaContent(html: string, key: string): string | undefined {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tag = new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]*>`, 'i').exec(html);
  if (!tag) return undefined;
  return /content=["']([^"']*)["']/i.exec(tag[0])?.[1];
}

function titleTag(html: string): string | undefined {
  return /<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1]?.trim();
}

function decodeEntities(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}
