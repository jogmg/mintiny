import { encodePacked, keccak256 } from 'viem';

export interface AllowlistEntry {
  address: `0x${string}`;
  proof: `0x${string}`[];
  mintParams?: unknown;
  mintPrice?: string;
  maxMintable?: number;
  quantity?: number;
  raw: unknown;
  signature?: `0x${string}`;
}

export interface AllowlistResolution {
  found: boolean;
  entry?: AllowlistEntry;
  memberCount?: number;
}

function isAddress(value: unknown): value is `0x${string}` {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/i.test(value);
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return undefined;
}

function proofFrom(value: unknown): `0x${string}`[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const proof = value.filter(
    (item): item is `0x${string}` => typeof item === 'string' && /^0x[0-9a-fA-F]{64}$/.test(item),
  );
  return proof.length === value.length ? proof : undefined;
}

function entriesFrom(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const record = payload as Record<string, unknown>;
  for (const key of ['allowList', 'allowlist', 'members', 'accounts', 'leaves']) {
    if (Array.isArray(record[key])) return record[key];
  }
  return [];
}

export function parseAllowlistPayload(payload: unknown): AllowlistEntry[] {
  return entriesFrom(payload)
    .map((raw): AllowlistEntry | null => {
      if (!raw || typeof raw !== 'object') return null;
      const record = raw as Record<string, unknown>;
      const addressValue = record.address ?? record.account ?? record.wallet ?? record.minter;
      if (!isAddress(addressValue)) return null;

      const proofValue = record.proof ?? record.merkleProof ?? record.merkleProofs ?? record.proofs;
      const proof = proofFrom(proofValue);
      if (!proof) return null;

      const mintParams =
        record.mintParams ?? record.mint_params ?? record.params ?? record.mintParamsJSON;
      const mintPrice =
        typeof record.mintPrice === 'string'
          ? record.mintPrice
          : typeof record.price === 'string'
            ? record.price
            : undefined;
      const signature =
        typeof record.signature === 'string' && /^0x[0-9a-fA-F]+$/.test(record.signature)
          ? (record.signature as `0x${string}`)
          : undefined;

      return {
        address: addressValue.toLowerCase() as `0x${string}`,
        proof,
        ...(mintParams !== undefined ? { mintParams } : {}),
        ...(mintPrice !== undefined ? { mintPrice } : {}),
        ...(signature !== undefined ? { signature } : {}),
        ...(asNumber(record.maxMintable) !== undefined
          ? { maxMintable: asNumber(record.maxMintable) }
          : asNumber(record.maxMints) !== undefined
            ? { maxMintable: asNumber(record.maxMints) }
            : asNumber(record.maxPerWallet) !== undefined
              ? { maxMintable: asNumber(record.maxPerWallet) }
              : {}),
        ...(asNumber(record.quantity) !== undefined ? { quantity: asNumber(record.quantity) } : {}),
        raw,
      };
    })
    .filter((entry): entry is AllowlistEntry => entry !== null);
}

export function verifyMerkleProof(
  leaf: `0x${string}`,
  proof: readonly `0x${string}`[],
  root: `0x${string}`,
): boolean {
  let node = leaf;
  for (const sibling of proof) {
    const [left, right] =
      node.toLowerCase() < sibling.toLowerCase() ? [node, sibling] : [sibling, node];
    node = keccak256(encodePacked(['bytes32', 'bytes32'], [left, right])) as `0x${string}`;
  }
  return node.toLowerCase() === root.toLowerCase();
}

export function allowlistAddressLeaf(address: `0x${string}`): `0x${string}` {
  return keccak256(
    encodePacked(['address'], [address.toLowerCase() as `0x${string}`]),
  ) as `0x${string}`;
}

export function resolveAllowlistWallet(
  payload: unknown,
  wallet: `0x${string}`,
  root: `0x${string}`,
): AllowlistResolution {
  const entries = parseAllowlistPayload(payload);
  const entry = entries.find((candidate) => candidate.address === wallet.toLowerCase());
  if (!entry) return { found: false, memberCount: entries.length };

  const record = entry.raw as Record<string, unknown>;
  const explicitLeaf =
    typeof record?.leaf === 'string' && /^0x[0-9a-fA-F]{64}$/.test(record.leaf)
      ? (record.leaf as `0x${string}`)
      : allowlistAddressLeaf(entry.address);

  return {
    found: verifyMerkleProof(explicitLeaf, entry.proof, root),
    ...(entry ? { entry } : {}),
    memberCount: entries.length,
  };
}

type JsonFetch = (url: string) => Promise<{
  ok: boolean;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export async function fetchAllowlistPayload(
  fetchImpl: JsonFetch,
  uri: string,
  gateways: readonly string[] = ['https://ipfs.io/ipfs/', 'https://cloudflare-ipfs.com/ipfs/'],
): Promise<unknown | null> {
  const url = uri.trim();
  if (url.startsWith('ipfs://')) {
    const path = url.slice('ipfs://'.length).replace(/^\/+/, '');
    for (const gateway of gateways) {
      const payload = await fetchAllowlistJson(fetchImpl, `${gateway.replace(/\/+$/, '')}/${path}`);
      if (payload) return payload;
    }
    return null;
  }

  const response = await fetchImpl(url);
  if (!response.ok) return null;
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) return null;
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function fetchAllowlistJson(fetchImpl: JsonFetch, url: string): Promise<unknown | null> {
  const response = await fetchImpl(url);
  if (!response.ok) return null;
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) return null;
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
