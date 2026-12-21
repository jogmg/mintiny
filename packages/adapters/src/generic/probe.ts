import { encodeFunctionData, type Abi } from 'viem';
import { ERC721_METADATA_ABI } from '../common-abi';
import type { ChainReader } from '../types';
import {
  MAX_SUPPLY_ABI,
  MAX_SUPPLY_FUNCTIONS,
  MINT_CANDIDATES,
  PRICE_ABI,
  PRICE_FUNCTIONS,
  type MintCandidate,
} from './abi';

export interface GenericSupply {
  totalSupply?: bigint;
  maxSupply?: bigint;
}

export interface GenericMetadata extends GenericSupply {
  name?: string;
  symbol?: string;
  owner?: `0x${string}`;
}

export interface GenericProbe extends GenericMetadata {
  signature?: string;
  priceWei?: bigint;
}

function asBigInt(value: unknown): bigint | undefined {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return BigInt(Math.trunc(value));
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  return undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asAddress(value: unknown): `0x${string}` | undefined {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value)
    ? (value.toLowerCase() as `0x${string}`)
    : undefined;
}

function functionName(candidate: MintCandidate): string {
  const index = candidate.id.indexOf('(');
  return index === -1 ? candidate.id : candidate.id.slice(0, index);
}

/**
 * Pull revert data out of the nested error objects viem and providers use.
 * Empty revert data means "function not found", which is not a match.
 */
export function revertData(error: unknown): `0x${string}` | undefined {
  const seen = new Set<unknown>();
  let current: unknown = error;

  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const record = current as Record<string, unknown>;
    for (const key of ['data', 'returnData', 'revertData']) {
      const value = record[key];
      if (typeof value === 'string' && value.startsWith('0x')) {
        return value as `0x${string}`;
      }
    }
    current = record.cause;
  }

  return undefined;
}

/**
 * Check whether an address actually has bytecode on the chain behind `reader`.
 * RPC failures are treated as "unknown" so callers can fall through to their
 * normal reads instead of reporting a missing contract.
 */
export async function hasContractCode(
  reader: ChainReader,
  contract: `0x${string}`,
): Promise<boolean> {
  try {
    const code = await reader.getCode(contract);
    return Boolean(code && !/^0x0*$/i.test(code));
  } catch {
    return true;
  }
}

/**
 * Read supply metadata from common NFT getters. `maxSupply` is the primary
 * getter; contracts that only expose the Solidity-style `MAX_SUPPLY` constant
 * are also supported. A zero max supply is treated as unset/uncapped so it is
 * not displayed as a hard cap of zero.
 */
export async function readGenericSupply(
  reader: ChainReader,
  contract: `0x${string}`,
): Promise<GenericSupply> {
  const [totalSupply, maxSupply] = await Promise.all([
    reader
      .readContract({ address: contract, abi: ERC721_METADATA_ABI, functionName: 'totalSupply' })
      .then(asBigInt)
      .catch(() => undefined),
    readMaxSupply(reader, contract),
  ]);

  return {
    ...(totalSupply !== undefined ? { totalSupply } : {}),
    ...(maxSupply !== undefined ? { maxSupply } : {}),
  };
}

async function readMaxSupply(
  reader: ChainReader,
  contract: `0x${string}`,
): Promise<bigint | undefined> {
  for (const functionName of MAX_SUPPLY_FUNCTIONS) {
    try {
      const value = asBigInt(
        await reader.readContract({ address: contract, abi: MAX_SUPPLY_ABI, functionName }),
      );
      if (value !== undefined && value > 0n) return value;
    } catch {
      // Try the next max-supply getter.
    }
  }

  return undefined;
}

export async function readGenericMetadata(
  reader: ChainReader,
  contract: `0x${string}`,
): Promise<GenericMetadata> {
  const [name, symbol, supply, owner] = await Promise.all([
    reader
      .readContract({ address: contract, abi: ERC721_METADATA_ABI, functionName: 'name' })
      .then(asString)
      .catch(() => undefined),
    reader
      .readContract({ address: contract, abi: ERC721_METADATA_ABI, functionName: 'symbol' })
      .then(asString)
      .catch(() => undefined),
    readGenericSupply(reader, contract),
    reader
      .readContract({ address: contract, abi: ERC721_METADATA_ABI, functionName: 'owner' })
      .then(asAddress)
      .catch(() => undefined),
  ]);

  return { name, symbol, ...supply, owner };
}

export async function detectMintFunction(
  reader: ChainReader,
  contract: `0x${string}`,
): Promise<MintCandidate | undefined> {
  for (const candidate of MINT_CANDIDATES) {
    let data: `0x${string}`;
    try {
      data = encodeFunctionData({
        abi: candidate.abi as Abi,
        functionName: functionName(candidate),
        args: [...candidate.args(1n)],
      } as never);
    } catch {
      continue;
    }

    try {
      await reader.call({ to: contract, data });
      return candidate;
    } catch (error) {
      const revert = revertData(error);
      if (revert && revert !== '0x') return candidate;
    }
  }

  return undefined;
}

export async function readMintPrice(
  reader: ChainReader,
  contract: `0x${string}`,
): Promise<bigint | undefined> {
  for (const [index, name] of PRICE_FUNCTIONS.entries()) {
    const abi = [PRICE_ABI[index]];
    try {
      const result = await reader.readContract({
        address: contract,
        abi,
        functionName: name,
      });
      const price = asBigInt(result);
      if (price !== undefined) return price;
    } catch {
      // Try the next price function.
    }
  }

  return undefined;
}

export async function probeGenericDrop(
  reader: ChainReader,
  contract: `0x${string}`,
): Promise<GenericProbe> {
  const [metadata, candidate, priceWei] = await Promise.all([
    readGenericMetadata(reader, contract),
    detectMintFunction(reader, contract),
    readMintPrice(reader, contract),
  ]);

  return {
    ...metadata,
    ...(candidate ? { signature: candidate.id } : {}),
    ...(priceWei !== undefined ? { priceWei } : {}),
  };
}
