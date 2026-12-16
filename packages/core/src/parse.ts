import { AppError } from './errors';

/**
 * Canonical chain keys accepted by the parser. They mirror `@mintiny/chains`,
 * but are declared here so `@mintiny/core` stays dependency-free.
 */
export const PARSED_CHAIN_KEYS = [
  'ethereum',
  'base',
  'polygon',
  'arbitrum',
  'optimism',
  'zora',
  'bsc',
  'avalanche',
  'bera',
  'ink',
  'robinhood',
  'arc',
] as const;

export type ParsedChain = (typeof PARSED_CHAIN_KEYS)[number];

export type ParsedPlatform = 'opensea' | 'scatter' | 'zora' | 'manifold' | 'generic';

export interface ParsedTarget {
  /** The trimmed user input. */
  input: string;
  platform: ParsedPlatform;
  chain?: ParsedChain;
  contract?: `0x${string}`;
  tokenId?: string;
  slug?: string;
  claimId?: string;
  /** Mint quantity, default 1. */
  quantity: number;
}

const CHAIN_ALIASES: Record<string, ParsedChain> = {
  eth: 'ethereum',
  ethereum: 'ethereum',
  mainnet: 'ethereum',
  'ethereum-mainnet': 'ethereum',
  base: 'base',
  polygon: 'polygon',
  matic: 'polygon',
  pol: 'polygon',
  arbitrum: 'arbitrum',
  arb: 'arbitrum',
  'arbitrum-one': 'arbitrum',
  optimism: 'optimism',
  op: 'optimism',
  'op-mainnet': 'optimism',
  zora: 'zora',
  bsc: 'bsc',
  bnb: 'bsc',
  'bnb-smart-chain': 'bsc',
  binance: 'bsc',
  avalanche: 'avalanche',
  avax: 'avalanche',
  'avalanche-c-chain': 'avalanche',
  bera: 'bera',
  berachain: 'bera',
  ink: 'ink',
  robinhood: 'robinhood',
  'robinhood-chain': 'robinhood',
  arc: 'arc',
  'arc-mainnet': 'arc',
};

const FILLER_TOKENS = new Set([
  'on',
  'for',
  'at',
  'in',
  'qty',
  'quantity',
  'mint',
  'mints',
  'of',
  'to',
  'with',
  'chain',
  'x',
]);

const MAX_QUANTITY = 100;

const CONTRACT_RE = /^0x[0-9a-fA-F]{40}$/;
const URL_WITH_SCHEME_RE = /^https?:\/\//i;
const KNOWN_HOST_RE = /^(?:www\.|m\.)?(?:opensea\.io|scatter\.art|zora\.co|manifold\.xyz)\//i;
const SLUG_RE = /^[A-Za-z0-9_-]+$/;
const TOKEN_ID_RE = /^\d+$/;

export class TargetParseError extends AppError {
  constructor(message: string, details?: Record<string, unknown>) {
    super('PARSE_ERROR', message, { details });
    this.name = 'TargetParseError';
  }
}

type TargetLocation = Pick<ParsedTarget, 'platform'> &
  Partial<Pick<ParsedTarget, 'chain' | 'contract' | 'tokenId' | 'slug' | 'claimId'>>;

/**
 * Parse a collection link, asset link, or raw contract address.
 *
 * Accepted shapes:
 *   https://opensea.io/collection/<slug>
 *   https://opensea.io/assets/<chain>/<contract>[/<tokenId>]
 *   https://opensea.io/item/<chain>/<contract>[/<tokenId>]
 *   https://scatter.art/c/<slug>
 *   https://zora.co/collect/<chain>:<contract>[/<tokenId>]
 *   https://manifold.xyz/c/<id>
 *   0x<40 hex> [on <chain>] [<quantity>|x<quantity>]
 *
 * Chain and quantity tokens may appear before or after the target and in any
 * order. A quantity is never read from a URL path; `/5` in an asset URL is a
 * tokenId.
 */
export function parseTarget(input: string): ParsedTarget {
  const original = input.trim();
  if (!original) {
    throw new TargetParseError('Enter a collection link, asset link, or contract address.', {
      input,
    });
  }

  const tokens = original.split(/\s+/);
  let targetIndex = -1;

  for (let index = 0; index < tokens.length; index += 1) {
    const token = stripPunctuation(tokens[index] ?? '');
    if (isUrlToken(token) || CONTRACT_RE.test(token)) {
      targetIndex = index;
      break;
    }
  }

  if (targetIndex === -1) {
    throw new TargetParseError(
      `Could not find a collection link or contract address in "${original}". ` +
        'Try an OpenSea, Scatter, Zora, or Manifold link, or a contract address such as ' +
        '"0x0000000000000000000000000000000000000000 on base 2".',
      { input: original },
    );
  }

  const targetToken = stripPunctuation(tokens[targetIndex] ?? '');
  const location = CONTRACT_RE.test(targetToken)
    ? parseContract(targetToken)
    : parseUrl(targetToken);

  if (!location) {
    throw new TargetParseError(
      `Could not parse "${targetToken}". Supported links are OpenSea collection/asset URLs, ` +
        'Scatter, Zora collect, Manifold claim URLs, and raw contract addresses.',
      { input: original },
    );
  }

  let quantity = 1;
  let tailChain: ParsedChain | undefined;
  let tailContract: `0x${string}` | undefined;

  for (let index = 0; index < tokens.length; index += 1) {
    if (index === targetIndex) continue;

    const token = stripPunctuation(tokens[index] ?? '').toLowerCase();
    if (!token || FILLER_TOKENS.has(token)) continue;

    const alias = CHAIN_ALIASES[token];
    if (alias) {
      tailChain ??= alias;
      continue;
    }

    const quantityMatch = /^(?:x\s*)?(\d{1,3})$/i.exec(token);
    if (quantityMatch) {
      quantity = Number(quantityMatch[1]);
    }

    const normalized = stripPunctuation(tokens[index] ?? '');
    if (CONTRACT_RE.test(normalized)) {
      tailContract ??= normalized.toLowerCase() as `0x${string}`;
      continue;
    }
  }

  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
    throw new TargetParseError(`Quantity must be a whole number from 1 to ${MAX_QUANTITY}.`, {
      input: original,
      quantity,
    });
  }

  const chain =
    location.chain ??
    tailChain ??
    (location.platform === 'generic' ? ('ethereum' as const) : undefined);

  const contract = location.contract ?? tailContract;

  return {
    input: original,
    ...location,
    ...(contract ? { contract } : {}),
    ...(chain ? { chain } : {}),
    quantity,
  };
}

export function isParsedChain(value: string): value is ParsedChain {
  return (PARSED_CHAIN_KEYS as readonly string[]).includes(value);
}

function stripPunctuation(value: string): string {
  return value.replace(/^["'([{<]+/, '').replace(/["')\]}>.,;!?]+$/, '');
}

function isUrlToken(value: string): boolean {
  return URL_WITH_SCHEME_RE.test(value) || KNOWN_HOST_RE.test(value);
}

function parseContract(token: string): TargetLocation {
  return {
    platform: 'generic',
    contract: token.toLowerCase() as `0x${string}`,
  };
}

function parseUrl(token: string): TargetLocation | null {
  const candidate = URL_WITH_SCHEME_RE.test(token) ? token : `https://${token}`;

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  const host = url.hostname
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/^m\./, '');
  const segments = splitPath(url.pathname);
  if (segments.length === 0) return null;

  switch (host) {
    case 'opensea.io':
      return parseOpenSea(segments);
    case 'scatter.art':
      return parseScatter(segments);
    case 'zora.co':
      return parseZora(segments);
    case 'manifold.xyz':
      return parseManifold(segments);
    default:
      return null;
  }
}

function splitPath(pathname: string): string[] {
  return pathname
    .split('/')
    .filter(Boolean)
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    });
}

function parseOpenSea(segments: string[]): TargetLocation | null {
  const [first, second, third, fourth] = segments;

  if (first === 'collection' && second && SLUG_RE.test(second)) {
    return { platform: 'opensea', slug: second };
  }

  if ((first === 'assets' || first === 'item') && second) {
    if (CONTRACT_RE.test(second)) {
      const contract = second.toLowerCase() as `0x${string}`;
      const tokenId = third && TOKEN_ID_RE.test(third) ? third : undefined;
      return { platform: 'opensea', contract, ...(tokenId ? { tokenId } : {}) };
    }

    const chain = CHAIN_ALIASES[second.toLowerCase()];
    if (chain && third && CONTRACT_RE.test(third)) {
      const contract = third.toLowerCase() as `0x${string}`;
      const tokenId = fourth && TOKEN_ID_RE.test(fourth) ? fourth : undefined;
      return { platform: 'opensea', chain, contract, ...(tokenId ? { tokenId } : {}) };
    }
  }

  return null;
}

function parseScatter(segments: string[]): TargetLocation | null {
  const [first, second] = segments;
  const slug = first === 'c' ? second : first;
  if (!slug || !SLUG_RE.test(slug)) return null;
  if (first === 'collection' || first === 'assets' || first === 'item') return null;
  return { platform: 'scatter', slug };
}

function parseZora(segments: string[]): TargetLocation | null {
  if (segments[0] !== 'collect') return null;

  const rest = segments.slice(1);
  const first = rest[0];
  if (!first) return null;

  let chain: ParsedChain | undefined;
  let contract: string | undefined;
  let tokenId: string | undefined;

  if (first.includes(':')) {
    // /collect/<chain>:<contract>[/<tokenId>]
    const [chainPart, contractPart] = first.split(':', 2);
    chain = chainPart ? CHAIN_ALIASES[chainPart.toLowerCase()] : undefined;
    contract = contractPart;
    tokenId = rest[1];
  } else if (CONTRACT_RE.test(first)) {
    // /collect/<contract>[/<tokenId>]
    contract = first;
    tokenId = rest[1];
  } else {
    // /collect/<chain>/<contract>[/<tokenId>]
    chain = CHAIN_ALIASES[first.toLowerCase()];
    contract = rest[1];
    tokenId = rest[2];
  }

  if (!contract || !CONTRACT_RE.test(contract)) return null;
  if (tokenId && !TOKEN_ID_RE.test(tokenId)) return null;

  return {
    platform: 'zora',
    ...(chain ? { chain } : {}),
    contract: contract.toLowerCase() as `0x${string}`,
    ...(tokenId ? { tokenId } : {}),
  };
}

function parseManifold(segments: string[]): TargetLocation | null {
  const [first, second] = segments;
  const claimId = first === 'c' ? second : first;
  if (!claimId || !SLUG_RE.test(claimId)) return null;
  if (first === 'collection' || first === 'claim') return null;
  return { platform: 'manifold', claimId };
}
