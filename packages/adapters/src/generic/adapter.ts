import { encodeFunctionData, type Abi } from 'viem';
import type {
  AdapterContext,
  MintAdapter,
  MintBuildArgs,
  MintExplanation,
  NormalizedDrop,
  PreparedMint,
  ResolvedCollection,
  TargetHint,
} from '../types';
import { makeDrop, makeStage, nativeCurrency } from '../normalize';
import { MINT_CANDIDATES } from './abi';
import { probeGenericDrop, readGenericMetadata } from './probe';

export class GenericAdapter implements MintAdapter {
  readonly platform = 'generic' as const;
  readonly capability = 'experimental' as const;

  supports(hint: TargetHint): boolean {
    return Boolean(hint.contract);
  }

  async resolve(hint: TargetHint, ctx: AdapterContext): Promise<ResolvedCollection | null> {
    if (!hint.contract) return null;

    const chain = hint.chain ?? 'ethereum';
    const reader = ctx.getReader(chain);
    const metadata = await readGenericMetadata(reader, hint.contract);

    return {
      chain,
      contract: hint.contract,
      platform: 'generic',
      name: metadata.name ?? 'Untitled collection',
      verified: false,
      ...(metadata.maxSupply !== undefined ? { maxSupply: metadata.maxSupply.toString() } : {}),
      ...(metadata.totalSupply !== undefined
        ? { totalSupply: metadata.totalSupply.toString() }
        : {}),
      socials: {},
      ...(metadata.owner ? { deployer: metadata.owner } : {}),
      capability: 'experimental',
      raw: metadata.symbol ? { symbol: metadata.symbol } : undefined,
    };
  }

  async fetchDrop(collection: ResolvedCollection, ctx: AdapterContext): Promise<NormalizedDrop> {
    const reader = ctx.getReader(collection.chain);
    const probe = await probeGenericDrop(reader, collection.contract);

    const stages = probe.signature
      ? [
          makeStage({
            index: 0,
            type: 'public',
            label: 'Public',
            priceWei: probe.priceWei ?? 0n,
            currency: nativeCurrency(collection.chain),
            raw: probe,
          }),
        ]
      : [];

    return makeDrop({
      platform: 'generic',
      stages,
      capability: probe.signature && probe.priceWei !== undefined ? 'best-effort' : 'experimental',
      raw: probe,
    });
  }

  async buildMint(args: MintBuildArgs): Promise<PreparedMint> {
    if (!Number.isInteger(args.quantity) || args.quantity < 1) {
      throw new Error('Mint quantity must be a positive integer');
    }

    const probe = args.drop.raw as { signature?: string } | undefined;
    const signature = probe?.signature;
    const candidate = MINT_CANDIDATES.find((item) => item.id === signature);
    if (!candidate) {
      throw new Error('No verified generic mint function is available');
    }

    const data = encodeFunctionData({
      abi: candidate.abi as Abi,
      functionName: candidate.id.slice(0, candidate.id.indexOf('(')),
      args: [...candidate.args(BigInt(args.quantity), args.wallet)],
    } as never);

    const unitPrice = BigInt(args.stage.priceWei);
    return {
      chainId: this.chainId(args.collection.chain),
      to: args.collection.contract,
      data,
      value: unitPrice * BigInt(args.quantity),
      description: `generic ${candidate.id} × ${args.quantity}`,
    };
  }

  explainError(error: unknown): MintExplanation {
    const text = error instanceof Error ? error.message : String(error);
    if (/insufficient funds/i.test(text)) {
      return {
        code: 'INSUFFICIENT_FUNDS',
        message: 'The wallet does not have enough native currency for this mint.',
        retryable: false,
      };
    }
    return {
      code: 'SIMULATION_REVERTED',
      message: text || 'The generic mint transaction would revert.',
      retryable: false,
    };
  }

  private chainId(chain: string): number {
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
    return ids[chain] ?? 1;
  }
}
