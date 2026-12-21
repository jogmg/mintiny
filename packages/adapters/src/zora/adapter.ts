import { encodeAbiParameters, encodeFunctionData, parseAbiParameters, type Abi } from 'viem';
import type {
  AdapterContext,
  ChainReader,
  MintAdapter,
  MintBuildArgs,
  MintExplanation,
  NormalizedDrop,
  PreparedMint,
  ResolvedCollection,
  TargetHint,
} from '../types';
import { makeDrop, makeStage, nativeCurrency, unixToDate } from '../normalize';
import { chainIdFor } from '../chain-id';
import { hasContractCode, readGenericMetadata, probeGenericDrop } from '../generic/probe';

/**
 * Zora's fixed-price sale strategy. The address is deployed deterministically
 * across supported chains (verified on Base); the strategy is only valid for
 * Zora 1155 collections that registered it as a minter.
 */
const ZORA_FIXED_PRICE_SALE_STRATEGY = '0x04E2516A2c207E84a1839755675dfd8eF6302F0a' as const;

/**
 * `MINT_FEE` is an immutable constant in `ZoraCreator1155Impl` (0.000111 ETH
 * per token). Read `mintFee()` first and use this only as a fallback so quotes
 * remain buildable when a public RPC truncates the read.
 */
const ZORA_MINT_FEE_FALLBACK = 111_000_000_000_000n;

const ZORA_SALE_ABI = [
  {
    type: 'function',
    name: 'sale',
    stateMutability: 'view',
    inputs: [
      { name: 'tokenContract', type: 'address' },
      { name: 'tokenId', type: 'uint256' },
    ],
    outputs: [
      {
        name: 'salesConfig',
        type: 'tuple',
        components: [
          { name: 'saleStart', type: 'uint64' },
          { name: 'saleEnd', type: 'uint64' },
          { name: 'maxTokensPerAddress', type: 'uint64' },
          { name: 'pricePerToken', type: 'uint96' },
          { name: 'fundsRecipient', type: 'address' },
        ],
      },
    ],
  },
] as const;

const ZORA_MINT_FEE_ABI = [
  {
    type: 'function',
    name: 'mintFee',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: 'fee', type: 'uint256' }],
  },
] as const;

const ZORA_1155_MINT_ABI = [
  {
    type: 'function',
    name: 'mint',
    stateMutability: 'payable',
    inputs: [
      { name: 'minter', type: 'address' },
      { name: 'tokenId', type: 'uint256' },
      { name: 'quantity', type: 'uint256' },
      { name: 'rewardsRecipients', type: 'address[]' },
      { name: 'minterArguments', type: 'bytes' },
    ],
    outputs: [],
  },
] as const;

interface ZoraSaleConfig {
  saleStart: bigint;
  saleEnd: bigint;
  maxTokensPerAddress: bigint;
  pricePerToken: bigint;
  fundsRecipient?: `0x${string}`;
}

interface ZoraRaw {
  tokenId?: string;
  sale?: ZoraSaleConfig;
  mintFee?: bigint;
}

export class ZoraAdapter implements MintAdapter {
  readonly platform = 'zora' as const;
  readonly capability = 'best-effort' as const;

  supports(hint: TargetHint): boolean {
    return hint.platform === 'zora' && Boolean(hint.contract);
  }

  async resolve(hint: TargetHint, ctx: AdapterContext): Promise<ResolvedCollection | null> {
    if (!hint.contract) return null;
    const chain = hint.chain ?? 'zora';
    const reader = ctx.getReader(chain);
    if (!(await hasContractCode(reader, hint.contract))) return null;
    const metadata = await readGenericMetadata(reader, hint.contract);

    return {
      chain,
      contract: hint.contract,
      platform: 'zora',
      name: metadata.name ?? 'Zora collection',
      verified: false,
      ...(metadata.maxSupply !== undefined ? { maxSupply: metadata.maxSupply.toString() } : {}),
      ...(metadata.totalSupply !== undefined
        ? { totalSupply: metadata.totalSupply.toString() }
        : {}),
      socials: {},
      ...(metadata.owner ? { deployer: metadata.owner } : {}),
      capability: 'best-effort',
      raw: { tokenId: hint.tokenId },
    };
  }

  async fetchDrop(collection: ResolvedCollection, ctx: AdapterContext): Promise<NormalizedDrop> {
    const reader = ctx.getReader(collection.chain);
    const probe = await probeGenericDrop(reader, collection.contract);
    const tokenId = normalizeTokenId((collection.raw as ZoraRaw | undefined)?.tokenId);

    const [sale, mintFee]: [ZoraSaleConfig | undefined, bigint] = tokenId
      ? await Promise.all([
          readSale(reader, collection.contract, BigInt(tokenId)),
          readMintFee(reader, collection.contract),
        ])
      : [undefined, ZORA_MINT_FEE_FALLBACK];

    // A fixed-price sale with `saleEnd == 0` can never mint (the strategy
    // reverts once `block.timestamp > saleEnd`), so it is not a live stage.
    const hasConfiguredSale = sale !== undefined && sale.saleEnd > 0n;
    const hasStage = hasConfiguredSale || Boolean(probe.signature);
    const pricePerToken = sale?.pricePerToken ?? probe.priceWei ?? 0n;
    const unitPrice = pricePerToken + mintFee;

    const stages = hasStage
      ? [
          makeStage({
            index: 0,
            type: 'public',
            label: tokenId ? `Collect #${tokenId}` : 'Collect',
            startTime: unixToDate(sale?.saleStart),
            endTime: unixToDate(sale?.saleEnd),
            priceWei: unitPrice,
            currency: nativeCurrency(collection.chain),
            ...(sale && sale.maxTokensPerAddress > 0n && sale.maxTokensPerAddress <= MAX_SAFE_BIGINT
              ? { maxPerWallet: Number(sale.maxTokensPerAddress) }
              : {}),
            raw: { ...probe, tokenId, sale, mintFee },
          }),
        ]
      : [];

    return makeDrop({
      platform: 'zora',
      platformRef: tokenId,
      stages,
      capability: hasStage ? 'best-effort' : 'experimental',
      raw: { ...probe, tokenId, sale, mintFee },
    });
  }

  async buildMint(args: MintBuildArgs): Promise<PreparedMint> {
    if (!Number.isInteger(args.quantity) || args.quantity < 1) {
      throw new Error('Mint quantity must be a positive integer');
    }

    const tokenIdText = resolveTokenId(args);
    if (!tokenIdText) {
      throw new Error('A Zora token ID is required');
    }
    const tokenId = BigInt(tokenIdText);
    const reader = args.ctx.getReader(args.collection.chain);

    const [sale, mintFee, blockTime] = await Promise.all([
      readSale(reader, args.collection.contract, tokenId),
      readMintFee(reader, args.collection.contract),
      reader
        .getBlockTimestamp()
        .then((value) => value)
        .catch(() => undefined),
    ]);

    assertSaleWindow(sale, blockTime, args.stage.startTime, args.stage.endTime);

    const quantity = BigInt(args.quantity);
    const value = sale
      ? (sale.pricePerToken + mintFee) * quantity
      : BigInt(args.stage.priceWei) * quantity;

    const minterArguments = encodeAbiParameters(parseAbiParameters('address'), [args.wallet]);
    let data: `0x${string}`;
    try {
      data = encodeFunctionData({
        abi: ZORA_1155_MINT_ABI as Abi,
        functionName: 'mint',
        // An empty rewards array avoids taking a mint referral cut; the
        // strategy defaults referrals to Zora's reward recipient.
        args: [ZORA_FIXED_PRICE_SALE_STRATEGY, tokenId, quantity, [], minterArguments],
      });
    } catch {
      throw new Error('Zora 1155 mint calldata could not be prepared');
    }

    return {
      chainId: chainIdFor(args.collection.chain),
      to: args.collection.contract,
      data,
      value,
      description: `zora collect #${tokenIdText} × ${args.quantity}`,
    };
  }

  explainError(error: unknown): MintExplanation {
    const text = error instanceof Error ? error.message : String(error);
    if (/insufficient funds/i.test(text)) {
      return {
        code: 'INSUFFICIENT_FUNDS',
        message: 'The wallet does not have enough native currency for this collect.',
        retryable: false,
      };
    }
    return {
      code: 'SIMULATION_REVERTED',
      message: text || 'The Zora collect transaction would revert.',
      retryable: false,
    };
  }
}

const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

function normalizeTokenId(value: unknown): string | undefined {
  if (typeof value === 'bigint') return value >= 0n ? value.toString() : undefined;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) {
    return String(value);
  }
  if (typeof value === 'string' && /^\d+$/.test(value)) return value;
  return undefined;
}

/**
 * The quote flow only persists `drop.platformRef` and `stage.raw`; it does not
 * persist `collection.raw`. Accept every location so the builder works from
 * both a fresh resolve and a stored quote.
 */
function resolveTokenId(args: MintBuildArgs): string | undefined {
  const raws = [
    args.stage.raw as ZoraRaw | undefined,
    args.drop.raw as ZoraRaw | undefined,
    args.collection.raw as ZoraRaw | undefined,
  ];
  for (const raw of raws) {
    const tokenId = normalizeTokenId(raw?.tokenId);
    if (tokenId) return tokenId;
  }
  return normalizeTokenId(args.drop.platformRef);
}

async function readSale(
  reader: ChainReader,
  contract: `0x${string}`,
  tokenId: bigint,
): Promise<ZoraSaleConfig | undefined> {
  try {
    const result = await reader.readContract({
      address: ZORA_FIXED_PRICE_SALE_STRATEGY,
      abi: ZORA_SALE_ABI,
      functionName: 'sale',
      args: [contract, tokenId],
    });
    return parseSale(result);
  } catch {
    return undefined;
  }
}

async function readMintFee(reader: ChainReader, contract: `0x${string}`): Promise<bigint> {
  try {
    const result = await reader.readContract({
      address: contract,
      abi: ZORA_MINT_FEE_ABI,
      functionName: 'mintFee',
    });
    const fee = toBigInt(result);
    return fee !== undefined && fee >= 0n ? fee : ZORA_MINT_FEE_FALLBACK;
  } catch {
    return ZORA_MINT_FEE_FALLBACK;
  }
}

function parseSale(value: unknown): ZoraSaleConfig | undefined {
  const record = Array.isArray(value)
    ? {
        saleStart: value[0],
        saleEnd: value[1],
        maxTokensPerAddress: value[2],
        pricePerToken: value[3],
        fundsRecipient: value[4],
      }
    : value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : undefined;
  if (!record) return undefined;

  const saleStart = toBigInt(record.saleStart);
  const saleEnd = toBigInt(record.saleEnd);
  const maxTokensPerAddress = toBigInt(record.maxTokensPerAddress);
  const pricePerToken = toBigInt(record.pricePerToken);
  if (
    saleStart === undefined ||
    saleEnd === undefined ||
    maxTokensPerAddress === undefined ||
    pricePerToken === undefined
  ) {
    return undefined;
  }

  const fundsRecipient =
    typeof record.fundsRecipient === 'string' && /^0x[0-9a-fA-F]{40}$/.test(record.fundsRecipient)
      ? (record.fundsRecipient.toLowerCase() as `0x${string}`)
      : undefined;

  return {
    saleStart,
    saleEnd,
    maxTokensPerAddress,
    pricePerToken,
    ...(fundsRecipient ? { fundsRecipient } : {}),
  };
}

function assertSaleWindow(
  sale: ZoraSaleConfig | undefined,
  blockTime: number | undefined,
  stageStart: Date | undefined,
  stageEnd: Date | undefined,
): void {
  if (sale && blockTime !== undefined) {
    if (blockTime < Number(sale.saleStart)) {
      throw new Error('The Zora fixed-price sale has not started');
    }
    // `saleEnd == 0` is an ended/unconfigured sale: the strategy reverts for
    // every block after zero.
    if (blockTime > Number(sale.saleEnd)) {
      throw new Error('The Zora fixed-price sale has ended');
    }
    return;
  }

  const start = stageStart ? Math.floor(stageStart.getTime() / 1_000) : undefined;
  const end = stageEnd ? Math.floor(stageEnd.getTime() / 1_000) : undefined;
  if (blockTime !== undefined && start !== undefined && blockTime < start) {
    throw new Error('The Zora fixed-price sale has not started');
  }
  if (blockTime !== undefined && end !== undefined && blockTime > end) {
    throw new Error('The Zora fixed-price sale has ended');
  }
}

function toBigInt(value: unknown): bigint | undefined {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^\d+$/.test(value)) return BigInt(value);
  return undefined;
}
