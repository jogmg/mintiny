import type { ChainReader } from '../types';
import {
  SEADROP_ABI,
  SEADROP_NFT_ABI,
  SEADROP_STANDARD_ADDRESS,
  ZERO_ADDRESS,
  ZERO_MERKLE_ROOT,
} from './abi';

export interface SeadropPublicDrop {
  mintPrice: bigint;
  startTime: number;
  endTime: number;
  maxTotalMintableByWallet: number;
  feeBps: number;
  restrictFeeRecipients: boolean;
}

export interface SeadropMintStats {
  minterNumMinted: bigint;
  currentTotalSupply: bigint;
  maxSupply: bigint;
}

export interface SeadropMechanisms {
  signers: string[];
  tokenGated: string[];
}

function asTuple(value: unknown): readonly unknown[] {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return Object.values(value as Record<string, unknown>);
  return [];
}

function asBigInt(value: unknown): bigint {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return BigInt(Math.trunc(value));
  if (typeof value === 'string' && value.length > 0) return BigInt(value);
  return 0n;
}

function asNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  if (typeof value === 'string' && value.length > 0) return Number(value);
  return 0;
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

export async function readSeadropMintStats(
  reader: ChainReader,
  nftContract: `0x${string}`,
  minter: `0x${string}` = ZERO_ADDRESS,
): Promise<SeadropMintStats> {
  const result = await reader.readContract({
    address: nftContract,
    abi: SEADROP_NFT_ABI,
    functionName: 'getMintStats',
    args: [minter],
  });

  const [minterNumMinted, currentTotalSupply, maxSupply] = asTuple(result);
  return {
    minterNumMinted: asBigInt(minterNumMinted),
    currentTotalSupply: asBigInt(currentTotalSupply),
    maxSupply: asBigInt(maxSupply),
  };
}

export async function readSeadropPublicDrop(
  reader: ChainReader,
  nftContract: `0x${string}`,
  seaDrop: `0x${string}` = SEADROP_STANDARD_ADDRESS,
): Promise<SeadropPublicDrop> {
  const result = await reader.readContract({
    address: seaDrop,
    abi: SEADROP_ABI,
    functionName: 'getPublicDrop',
    args: [nftContract],
  });

  const [mintPrice, startTime, endTime, maxTotalMintableByWallet, feeBps, restrictFeeRecipients] =
    asTuple(result);

  return {
    mintPrice: asBigInt(mintPrice),
    startTime: asNumber(startTime),
    endTime: asNumber(endTime),
    maxTotalMintableByWallet: asNumber(maxTotalMintableByWallet),
    feeBps: asNumber(feeBps),
    restrictFeeRecipients: Boolean(restrictFeeRecipients),
  };
}

export async function readSeadropAllowlistRoot(
  reader: ChainReader,
  nftContract: `0x${string}`,
  seaDrop: `0x${string}` = SEADROP_STANDARD_ADDRESS,
): Promise<`0x${string}` | null> {
  const result = await reader.readContract({
    address: seaDrop,
    abi: SEADROP_ABI,
    functionName: 'getAllowListMerkleRoot',
    args: [nftContract],
  });

  const root = typeof result === 'string' ? result.toLowerCase() : '';
  if (!root || root === ZERO_MERKLE_ROOT) return null;
  return root as `0x${string}`;
}

export async function readSeadropMechanisms(
  reader: ChainReader,
  nftContract: `0x${string}`,
  seaDrop: `0x${string}` = SEADROP_STANDARD_ADDRESS,
): Promise<SeadropMechanisms> {
  const [signers, tokenGated] = await Promise.all([
    reader
      .readContract({
        address: seaDrop,
        abi: SEADROP_ABI,
        functionName: 'getSigners',
        args: [nftContract],
      })
      .then(asStringArray)
      .catch(() => []),
    reader
      .readContract({
        address: seaDrop,
        abi: SEADROP_ABI,
        functionName: 'getTokenGatedAllowedTokens',
        args: [nftContract],
      })
      .then(asStringArray)
      .catch(() => []),
  ]);

  return { signers, tokenGated };
}

export async function readSeadropAllowedFeeRecipients(
  reader: ChainReader,
  nftContract: `0x${string}`,
  seaDrop: `0x${string}` = SEADROP_STANDARD_ADDRESS,
): Promise<`0x${string}`[]> {
  const result = await reader.readContract({
    address: seaDrop,
    abi: SEADROP_ABI,
    functionName: 'getAllowedFeeRecipients',
    args: [nftContract],
  });

  return asStringArray(result) as `0x${string}`[];
}

/**
 * Detect a SeaDrop collection without relying on a platform index.
 *
 * A SeaDrop NFT exposes `getMintStats(minter)`. The shared SeaDrop contract
 * returns the public drop configuration for it. Either signal is enough to
 * treat the contract as SeaDrop; both are cheap view calls.
 */
export async function resolveSeadropAddress(
  reader: ChainReader,
  nftContract: `0x${string}`,
  seaDrop: `0x${string}` = SEADROP_STANDARD_ADDRESS,
): Promise<`0x${string}` | null> {
  const [stats, publicDrop] = await Promise.all([
    readSeadropMintStats(reader, nftContract).catch(() => null),
    readSeadropPublicDrop(reader, nftContract, seaDrop).catch(() => null),
  ]);

  const configuredStats = stats !== null && (stats.maxSupply > 0n || stats.currentTotalSupply > 0n);
  const configuredDrop =
    publicDrop !== null &&
    (publicDrop.startTime > 0 || publicDrop.endTime > 0 || publicDrop.mintPrice > 0n);

  if (!configuredStats && !configuredDrop) return null;
  return seaDrop;
}
