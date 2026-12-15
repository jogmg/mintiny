import { formatNativeAmount, nativeCurrencyFor, type ChainKey } from '@mintiny/chains';

export type WalletFundingStatus = 'ok' | 'short' | 'unknown';

export interface WalletFundingView {
  walletId: string;
  address: string;
  status: WalletFundingStatus;
  /** The payment leg this wallet is expected to send. */
  priceWei: string;
  balanceWei?: string;
  /** Present only when the stage was open enough to estimate gas. */
  gasWei?: string;
  /** Balance the wallet needs for the parts that are known. */
  requiredWei?: string;
  message: string;
}

export interface JobFundingView {
  checkedAt: string;
  chain: string;
  symbol: string;
  decimals: number;
  gasKnown: boolean;
  summary: string;
  shortWalletIds: string[];
  wallets: WalletFundingView[];
}

/**
 * Compare one wallet's native balance with what the mint is known to cost.
 *
 * When gas could not be estimated the status only reflects the mint price, and
 * a zero balance is still a shortfall: it can never pay for gas. A failed
 * balance read is `unknown`, never `short`, so an RPC hiccup cannot look like
 * an empty wallet.
 */
export function assessWalletFunding(args: {
  walletId: string;
  address: string;
  chain: ChainKey;
  priceWei: bigint;
  balanceWei?: bigint;
  gasWei?: bigint;
}): WalletFundingView {
  const { walletId, address, chain, priceWei, balanceWei, gasWei } = args;
  const format = (value: bigint) => formatNativeAmount(value, chain);
  const base = {
    walletId,
    address,
    priceWei: priceWei.toString(),
    ...(gasWei !== undefined ? { gasWei: gasWei.toString() } : {}),
  };

  if (balanceWei === undefined) {
    return {
      ...base,
      status: 'unknown',
      message: 'The balance could not be read; the quote will check it again.',
    };
  }

  if (gasWei !== undefined) {
    const requiredWei = priceWei + gasWei;
    const required = requiredWei.toString();
    if (balanceWei >= requiredWei) {
      return {
        ...base,
        status: 'ok',
        balanceWei: balanceWei.toString(),
        requiredWei: required,
        message: `Has ${format(balanceWei)} and needs ${format(requiredWei)}.`,
      };
    }
    return {
      ...base,
      status: 'short',
      balanceWei: balanceWei.toString(),
      requiredWei: required,
      message: `Has ${format(balanceWei)} but needs about ${format(requiredWei)} for the mint and gas.`,
    };
  }

  if (balanceWei === 0n) {
    const { symbol } = nativeCurrencyFor(chain);
    return {
      ...base,
      status: 'short',
      balanceWei: '0',
      requiredWei: priceWei.toString(),
      message: `This wallet has no ${symbol} for gas. Top it up before the mint.`,
    };
  }

  if (balanceWei >= priceWei) {
    return {
      ...base,
      status: 'ok',
      balanceWei: balanceWei.toString(),
      requiredWei: priceWei.toString(),
      message: `Covers the ${format(priceWei)} mint price; gas is checked again at prewarm.`,
    };
  }

  return {
    ...base,
    status: 'short',
    balanceWei: balanceWei.toString(),
    requiredWei: priceWei.toString(),
    message: `Has ${format(balanceWei)} but the mint price is ${format(priceWei)}.`,
  };
}

export function summarizeFunding(wallets: WalletFundingView[], gasKnown: boolean): string {
  const total = wallets.length;
  const short = wallets.filter((wallet) => wallet.status === 'short').length;
  const unknown = wallets.filter((wallet) => wallet.status === 'unknown').length;
  const noun = total === 1 ? 'wallet' : 'wallets';

  if (short > 0) {
    return `${short} of ${total} ${noun} ${short === 1 ? 'needs' : 'need'} funds`;
  }
  if (unknown > 0) {
    return `${unknown} of ${total} ${noun} could not be checked`;
  }
  if (total === 1) {
    return gasKnown ? 'Wallet funded' : 'Wallet covers the mint price';
  }
  return gasKnown ? `All ${total} wallets funded` : `All ${total} wallets cover the mint price`;
}

/** Map the scheduler's preset names onto the gas estimator's presets. */
export function toChainGasPreset(
  preset: 'calm' | 'standard' | 'fast' | 'aggressive',
): 'low' | 'standard' | 'fast' {
  if (preset === 'calm') return 'low';
  if (preset === 'aggressive') return 'fast';
  return preset;
}
