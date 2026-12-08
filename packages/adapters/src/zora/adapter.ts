import type {
  AdapterContext,
  MintAdapter,
  NormalizedDrop,
  ResolvedCollection,
  TargetHint,
  MintBuildArgs,
  PreparedMint,
  MintExplanation,
} from '../types';
import { makeDrop, makeStage, nativeCurrency } from '../normalize';
import { readGenericMetadata, probeGenericDrop } from '../generic/probe';
import { encodeAbiParameters, encodeFunctionData, parseAbiParameters, type Abi } from 'viem';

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
    const tokenId = (collection.raw as { tokenId?: string } | undefined)?.tokenId;
    let zoraPrice = probe.priceWei;
    if (tokenId && /^\d+$/.test(tokenId)) {
      const fixedPriceMinter = '0x04E2516A2c207E84a1839755675dfd8eF6302F0a' as const;
      try {
        const sale = (await reader.readContract({
          address: fixedPriceMinter,
          abi: [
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
          ],
          functionName: 'sale',
          args: [collection.contract, BigInt(tokenId)],
        })) as unknown;
        const record =
          sale && typeof sale === 'object' ? (sale as Record<string, unknown>) : undefined;
        const price = record?.pricePerToken ?? (Array.isArray(sale) ? sale[3] : undefined);
        if (typeof price === 'bigint') zoraPrice = price;
        if (typeof price === 'number') zoraPrice = BigInt(price);
        if (typeof price === 'string' && /^\d+$/.test(price)) zoraPrice = BigInt(price);
      } catch {
        // Fall back to the generic probe price.
      }
    }
    const stages = probe.signature
      ? [
          makeStage({
            index: 0,
            type: 'public',
            label: tokenId ? `Collect #${tokenId}` : 'Collect',
            priceWei: zoraPrice ?? 0n,
            currency: nativeCurrency(collection.chain),
            raw: { ...probe, tokenId },
          }),
        ]
      : [];

    return makeDrop({
      platform: 'zora',
      platformRef: tokenId,
      stages,
      capability: probe.signature ? 'best-effort' : 'experimental',
      raw: { ...probe, tokenId },
    });
  }

  async buildMint(args: MintBuildArgs): Promise<PreparedMint> {
    if (!Number.isInteger(args.quantity) || args.quantity < 1) {
      throw new Error('Mint quantity must be a positive integer');
    }

    const tokenIdText = (args.collection.raw as { tokenId?: string } | undefined)?.tokenId;
    if (!tokenIdText || !/^\d+$/.test(tokenIdText)) {
      throw new Error('A Zora token ID is required');
    }
    const tokenId = BigInt(tokenIdText);
    const fixedPriceMinter = '0x04E2516A2c207E84a1839755675dfd8eF6302F0a' as const;
    const zeroAddress = '0x0000000000000000000000000000000000000000' as const;
    const minterArguments = encodeAbiParameters(parseAbiParameters('address'), [args.wallet]);

    const value =
      BigInt(args.stage.priceWei) * BigInt(args.quantity) +
      111000000000000n * BigInt(args.quantity);
    let data: `0x${string}`;
    try {
      data = encodeFunctionData({
        abi: [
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
        ] as Abi,
        functionName: 'mint',
        args: [fixedPriceMinter, tokenId, BigInt(args.quantity), [zeroAddress], minterArguments],
      });
    } catch {
      throw new Error('Zora 1155 mint calldata could not be prepared');
    }

    return {
      chainId: chainId(args.collection.chain),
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

function chainId(chain: string): number {
  const ids: Record<string, number> = {
    ethereum: 1,
    base: 8453,
    polygon: 137,
    arbitrum: 42161,
    optimism: 10,
    zora: 7777777,
    bsc: 56,
    avalanche: 43114,
    bera: 80094,
    ink: 57073,
    robinhood: 4663,
  };
  return ids[chain] ?? 7777777;
}
