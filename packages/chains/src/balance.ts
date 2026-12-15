import { formatUnits, type PublicClient } from 'viem';
import { getChain, type ChainKey } from './registry';

/**
 * Read a wallet's native balance.
 *
 * A failed read returns `undefined` rather than throwing: callers use this to
 * warn about funding, and an RPC hiccup must never look like an empty wallet.
 */
export async function readNativeBalance(
  client: Pick<PublicClient, 'getBalance'>,
  address: `0x${string}`,
): Promise<bigint | undefined> {
  try {
    return await client.getBalance({ address });
  } catch {
    return undefined;
  }
}

/** Render a native amount without the padded zeros `formatUnits` produces. */
export function formatNativeAmount(wei: bigint, chainKey: ChainKey): string {
  const currency = getChain(chainKey).chain.nativeCurrency;
  const amount = formatUnits(wei, currency.decimals);
  const trimmed = amount.includes('.') ? amount.replace(/\.?0+$/, '') : amount;
  return `${trimmed || '0'} ${currency.symbol}`;
}

/** The native currency metadata used to format balances on a chain. */
export function nativeCurrencyFor(chainKey: ChainKey): {
  symbol: string;
  decimals: number;
} {
  const currency = getChain(chainKey).chain.nativeCurrency;
  return { symbol: currency.symbol, decimals: currency.decimals };
}
