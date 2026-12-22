'use client';

import { isChainKey, nativeCurrencyFor } from '@mintiny/chains';
import { formatErrorMessage } from '@/lib/errors';
import { apiFetch } from '@/lib/api';
import type { StageView } from '@/lib/collections';
import { formatTokenAmount } from '@/lib/prices';
import { useMe } from '@/lib/queries';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LuArrowRight } from 'react-icons/lu';
import { toast } from 'sonner';
import { encodeFunctionData, erc20Abi, type Hex } from 'viem';
import { useAccount, usePublicClient, useSendTransaction, useSwitchChain } from 'wagmi';
import { ConnectWalletButton } from './connect-wallet';
import { InfoTip } from './info-tip';
import { PriceValue } from './price-value';
import { Loader, Note, WarningHint } from './ui';

interface MintQuote {
  quoteId: string;
  stage: { id: string; type: string; label: string };
  quantity: number;
  unitPriceWei: string;
  totalPriceWei: string;
  estimatedGasUnits: string;
  estimatedGasWei: string;
  estimatedTotalWei: string;
  currency: { symbol: string; address?: string; decimals: number };
  simulation: { ok: true };
  expiresAt: string;
  prepared: {
    chainId: number;
    to: Hex;
    data: Hex;
    value: string;
    approvalRequired?: boolean;
    approval?: { token: Hex; spender: Hex; amount: string };
  };
}

interface MintExecution {
  executionId: string;
  quoteId: string;
  walletId: string;
  chain: string;
  status: 'preparing' | 'sent' | 'confirmed' | 'reverted' | 'failed';
  txHash?: string;
  explorer?: string;
  blockNumber?: number;
  gasUsed?: string;
  errorCode?: string;
  errorMessage?: string;
}

const chainIds: Record<string, number> = {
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
  arc: 5042,
};

export function MintPanel({
  collectionChain,
  stages,
}: {
  collectionChain: string;
  stages: StageView[];
}) {
  const { address: connectedAddress, isConnected } = useAccount();
  const { sendTransactionAsync } = useSendTransaction();
  const { switchChainAsync } = useSwitchChain();
  const publicClient = usePublicClient({ chainId: chainIds[collectionChain] });
  const router = useRouter();

  const { data: me = null, isPending: meLoading } = useMe();
  const nativeCurrency = isChainKey(collectionChain)
    ? nativeCurrencyFor(collectionChain)
    : undefined;
  const [stageId, setStageId] = useState(stages[0]?.id ?? '');
  const [walletId, setWalletId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [protection, setProtection] = useState<'auto' | 'free' | 'off'>('auto');
  const [quote, setQuote] = useState<MintQuote | null>(null);
  const [execution, setExecution] = useState<MintExecution | null>(null);
  const [busy, setBusy] = useState(false);
  const pollErrorShownRef = useRef<string | null>(null);
  const announcedStatusRef = useRef<string | null>(null);

  const eligibleWallets = useMemo(
    () =>
      me?.wallets.filter((wallet) => {
        if (
          (wallet.custody === 'generated' || wallet.custody === 'imported') &&
          ((wallet.chainScope ?? []).length === 0 ||
            (wallet.chainScope ?? []).includes(collectionChain))
        ) {
          return true;
        }
        return (
          wallet.custody === 'external' &&
          wallet.address.toLowerCase() === me.session?.address?.toLowerCase() &&
          isConnected &&
          connectedAddress?.toLowerCase() === me.session?.address?.toLowerCase()
        );
      }) ?? [],
    [me, collectionChain, isConnected, connectedAddress],
  );

  // Keep the signing wallet valid as the connected wallet or vault list
  // changes, including right after sign-in refreshes the shared account query.
  useEffect(() => {
    setWalletId((current) => {
      if (current && eligibleWallets.some((wallet) => wallet.id === current)) return current;
      return eligibleWallets[0]?.id ?? '';
    });
  }, [eligibleWallets]);

  useEffect(() => {
    if (!execution || ['confirmed', 'reverted', 'failed'].includes(execution.status)) return;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const refreshed = await apiFetch<MintExecution>(`/v1/mints/${execution.executionId}`);
        pollErrorShownRef.current = null;
        if (active) setExecution(refreshed);
      } catch (cause) {
        if (!active) return;
        if (pollErrorShownRef.current !== execution.executionId) {
          pollErrorShownRef.current = execution.executionId;
          toast.error('Could not refresh receipt', {
            description: formatErrorMessage(cause, 'Could not refresh the receipt'),
          });
        }
      }
    }, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [execution?.executionId, execution?.status]);

  // Announce each meaningful execution phase once, including updates that
  // arrive from the receipt poller.
  useEffect(() => {
    if (!execution) return;
    const key = `${execution.executionId}:${execution.status}`;
    if (announcedStatusRef.current === key) return;
    const receiptPath = `/app/mint/${encodeURIComponent(execution.executionId)}`;
    const action = {
      label: 'Open receipt',
      onClick: () => router.push(receiptPath),
    };

    if (execution.status === 'sent') {
      announcedStatusRef.current = key;
      toast.success('Mint submitted', {
        description: execution.txHash
          ? `Tx ${shortAddress(execution.txHash)} on ${execution.chain}.`
          : `Submitted on ${execution.chain}.`,
        action,
        duration: 8000,
      });
    } else if (execution.status === 'confirmed') {
      announcedStatusRef.current = key;
      toast.success('Mint confirmed', {
        description: execution.txHash
          ? `Confirmed on ${execution.chain} · ${shortAddress(execution.txHash)}.`
          : `Confirmed on ${execution.chain}.`,
        action,
        duration: 8000,
      });
    } else if (execution.status === 'reverted' || execution.status === 'failed') {
      announcedStatusRef.current = key;
      toast.error(execution.status === 'reverted' ? 'Mint reverted' : 'Mint failed', {
        description:
          execution.errorMessage ??
          `The transaction ${execution.status} on ${execution.chain}.`,
        action,
        duration: 8000,
      });
    }
  }, [execution, router]);

  const selectedStage = stages.find((stage) => stage.id === stageId);
  const selectedWallet = eligibleWallets.find((wallet) => wallet.id === walletId);

  async function createQuote() {
    if (!selectedStage || !walletId) return;
    setBusy(true);
    setQuote(null);
    setExecution(null);
    try {
      const result = await apiFetch<MintQuote>('/v1/mints/quote', {
        method: 'POST',
        body: JSON.stringify({
          stageId,
          walletId,
          quantity,
          protection: { mode: protection },
          gasPreset: 'standard',
        }),
      });
      setQuote(result);
    } catch (cause) {
      toast.error('Could not get a quote', {
        description: formatErrorMessage(cause, 'Could not get a quote'),
      });
    } finally {
      setBusy(false);
    }
  }

  async function executeMint() {
    if (!quote) return;
    setBusy(true);
    try {
      const wallet = eligibleWallets.find((item) => item.id === walletId);
      if (wallet?.custody === 'external') {
        const chainId = chainIds[collectionChain];
        if (!chainId) throw new Error(`Unsupported external signing chain: ${collectionChain}`);
        await switchChainAsync({ chainId });

        // External wallets must approve the ERC-20 allowance themselves. Wait
        // for the approval receipt before asking the wallet to send the mint.
        if (quote.prepared.approvalRequired && quote.prepared.approval) {
          if (!publicClient)
            throw new Error('A public RPC client is required to wait for receipts');
          const approval = quote.prepared.approval;
          const approvalHash = await sendTransactionAsync({
            to: approval.token,
            data: encodeFunctionData({
              abi: erc20Abi,
              functionName: 'approve',
              args: [approval.spender, BigInt(approval.amount)],
            }),
            chainId,
          });
          const approvalReceipt = await publicClient.waitForTransactionReceipt({
            hash: approvalHash,
          });
          if (approvalReceipt.status !== 'success') {
            throw new Error('The ERC-20 approval transaction reverted');
          }
        }

        const txHash = await sendTransactionAsync({
          to: quote.prepared.to,
          data: quote.prepared.data,
          value: BigInt(quote.prepared.value),
          chainId,
        });
        const result = await apiFetch<MintExecution>('/v1/mints/external-broadcast', {
          method: 'POST',
          body: JSON.stringify({ quoteId: quote.quoteId, txHash }),
        });
        setExecution(result);
      } else {
        const result = await apiFetch<MintExecution>(`/v1/quotes/${quote.quoteId}/execute`, {
          method: 'POST',
        });
        setExecution(result);
      }
    } catch (cause) {
      toast.error('Could not complete the mint', {
        description: formatErrorMessage(cause, 'Could not complete the mint'),
      });
    } finally {
      setBusy(false);
    }
  }

  if (meLoading) {
    return (
      <div>
        <div className="panel-heading">
          <h2 className="panel-heading-title">Mint now</h2>
          <span className="panel-heading-meta">Loading</span>
        </div>
        <div className="grid gap-2" aria-busy="true">
          <span className="skeleton skeleton-title w-2/3" />
          <span className="skeleton skeleton-block" />
          <span className="skeleton skeleton-line w-1/2" />
        </div>
        <p className="field-hint mt-3">Checking your session and vault wallets…</p>
      </div>
    );
  }

  if (!me) {
    return (
      <div className="empty-state">
        <p className="empty-state-title">Mint now</p>
        <p className="empty-state-copy">
          Sign in and select a vault wallet before getting a quote.
        </p>
        <ConnectWalletButton className="btn btn-primary mt-1">
          Connect and sign in
        </ConnectWalletButton>
      </div>
    );
  }

  if (eligibleWallets.length === 0) {
    return (
      <div className="empty-state">
        <p className="empty-state-title">No signing wallet for {collectionChain}</p>
        <p className="empty-state-copy">
          Connect a matching external wallet or generate/import a vault wallet before minting on{' '}
          {collectionChain}.
        </p>
        <ConnectWalletButton className="btn btn-primary mt-1">
          Manage vault wallets
        </ConnectWalletButton>
      </div>
    );
  }

  return (
    <div>
      <div className="panel-heading">
        <h2 className="panel-heading-title">Mint now</h2>
        <span className="panel-heading-meta">Quote → mint</span>
      </div>
      {stages.length === 0 ? (
        <Note tone="muted">No executable stage is available for this drop.</Note>
      ) : (
        <div className="form-stack">
          <div className="field">
            <label className="field-label" htmlFor="mint-stage">
              Stage
            </label>
            <select
              id="mint-stage"
              className="select"
              value={stageId}
              onChange={(event) => {
                setStageId(event.target.value);
                setQuote(null);
                setExecution(null);
              }}
            >
              {stages.map((stage) => (
                <option key={stage.id} value={stage.id}>
                  {stage.label} · {stage.status}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="field-label" htmlFor="mint-wallet">
              Signing wallet
            </label>
            <select
              id="mint-wallet"
              className="select"
              value={walletId}
              onChange={(event) => {
                setWalletId(event.target.value);
                setQuote(null);
              }}
            >
              {eligibleWallets.map((wallet) => (
                <option key={wallet.id} value={wallet.id}>
                  {wallet.label ?? shortAddress(wallet.address)} · {wallet.address}
                </option>
              ))}
            </select>
          </div>
          <div className="form-grid-2">
            <div className="field">
              <div className="flex min-h-[22px] items-center gap-1">
                <label className="field-label" htmlFor="mint-quantity">
                  Quantity
                </label>
              </div>
              <input
                id="mint-quantity"
                className="input"
                type="number"
                min={1}
                max={100}
                value={quantity}
                onChange={(event) => {
                  setQuantity(Math.max(1, Math.min(100, Number(event.target.value) || 1)));
                  setQuote(null);
                }}
              />
            </div>
            <div className="field">
              <div className="flex min-h-[22px] items-center gap-1">
                <label className="field-label" htmlFor="mint-protection">
                  Protection
                </label>
                <InfoTip label="About protection">
                  <p>
                    Protection helps prevent paying more than expected. Auto-lock checks the price
                    shown before you confirm and stops if it rises. Free only lets the mint proceed
                    when it costs nothing, and Off skips protection.
                  </p>
                </InfoTip>
              </div>
              <select
                id="mint-protection"
                className="select"
                value={protection}
                onChange={(event) => {
                  setProtection(event.target.value as 'auto' | 'free' | 'off');
                  setQuote(null);
                }}
              >
                <option value="auto">Auto-lock</option>
                <option value="free">Free only</option>
                <option value="off">Off</option>
              </select>
              {protection === 'off' ? (
                <WarningHint>
                  Protection is off. Mintiny will not stop the mint if the price is higher than
                  expected.
                </WarningHint>
              ) : null}
            </div>
          </div>

          {quote ? (
            <div className="surface p-4">
              <div className="panel-heading mb-2">
                <p className="panel-heading-title text-[13px]">Your quote</p>
                <span className="badge badge-success">Ready</span>
              </div>
              <dl className="m-0 grid gap-2 text-xs">
                <div className="flex justify-between gap-3">
                  <dt className="text-[var(--text-muted)]">Mint value</dt>
                  <dd className="tabular m-0 font-mono font-semibold">
                    <PriceValue
                      wei={quote.totalPriceWei}
                      decimals={quote.currency.decimals}
                      symbol={quote.currency.symbol}
                      label={formatTokenAmount(
                        quote.totalPriceWei,
                        quote.currency.decimals,
                        quote.currency.symbol,
                      )}
                      detail={`Mint price for ${quote.quantity} × ${quote.stage.label}.`}
                    />
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-[var(--text-muted)]">Est. gas</dt>
                  <dd className="tabular m-0 font-mono font-semibold">
                    <PriceValue
                      wei={quote.estimatedGasWei}
                      decimals={nativeCurrency?.decimals ?? quote.currency.decimals}
                      symbol={nativeCurrency?.symbol ?? quote.currency.symbol}
                      label={formatTokenAmount(
                        quote.estimatedGasWei,
                        nativeCurrency?.decimals ?? quote.currency.decimals,
                        nativeCurrency?.symbol ?? quote.currency.symbol,
                      )}
                      detail={`Estimated network fee for ${quote.estimatedGasUnits} gas units.`}
                    />
                  </dd>
                </div>
                {isTokenCurrency(quote.currency) ? null : (
                  <div className="mt-1 flex justify-between gap-3 border-t-2 border-dashed border-[var(--border-soft)] pt-2 font-semibold">
                    <dt>Total estimate</dt>
                    <dd className="tabular m-0 font-mono font-bold">
                      <PriceValue
                        wei={quote.estimatedTotalWei}
                        decimals={quote.currency.decimals}
                        symbol={quote.currency.symbol}
                        label={formatTokenAmount(
                          quote.estimatedTotalWei,
                          quote.currency.decimals,
                          quote.currency.symbol,
                        )}
                        detail="Mint value plus the estimated gas fee."
                      />
                    </dd>
                  </div>
                )}
              </dl>
              {quote.prepared.approvalRequired && quote.prepared.approval ? (
                <Note tone="warning" className="mt-3 text-[11px]">
                  This mint needs an ERC-20 approval for{' '}
                  <PriceValue
                    wei={quote.prepared.approval.amount}
                    decimals={quote.currency.decimals}
                    symbol={quote.currency.symbol}
                    label={formatTokenAmount(
                      quote.prepared.approval.amount,
                      quote.currency.decimals,
                      quote.currency.symbol,
                    )}
                    detail="Token allowance required before the mint can be sent."
                  />{' '}
                  before you can mint.
                </Note>
              ) : null}
              <p className="field-hint mt-3 mb-0">
                Quote expires {new Date(quote.expiresAt).toLocaleTimeString()}
              </p>
              <button
                className="btn btn-primary btn-block mt-4"
                type="button"
                disabled={busy || Boolean(execution)}
                onClick={executeMint}
              >
                {busy ? (
                  <>
                    <Loader />{' '}
                    {selectedWallet?.custody === 'external' && quote.prepared.approvalRequired
                      ? 'Approving & minting…'
                      : 'Minting…'}
                  </>
                ) : selectedWallet?.custody === 'external' && quote.prepared.approvalRequired ? (
                  'Approve & mint'
                ) : (
                  'Mint now'
                )}
              </button>
            </div>
          ) : (
            <button
              className="btn btn-primary btn-block"
              type="button"
              disabled={busy}
              onClick={createQuote}
            >
              {busy ? (
                <>
                  <Loader /> Getting quote…
                </>
              ) : (
                'Get quote'
              )}
            </button>
          )}
        </div>
      )}

      {execution ? <ReceiptSummary execution={execution} /> : null}
    </div>
  );
}

function ReceiptSummary({ execution }: { execution: MintExecution }) {
  const terminal = ['confirmed', 'reverted', 'failed'].includes(execution.status);
  const tone = !terminal
    ? 'badge-upcoming'
    : execution.status === 'confirmed'
      ? 'badge-success'
      : 'badge-danger';
  return (
    <div className="surface mt-4 p-4 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="panel-heading-title text-[13px]">Mint receipt</p>
        <span className={`badge ${tone}`}>{execution.status}</span>
      </div>
      {execution.txHash ? (
        <div className="mt-3 grid gap-2">
          <p className="m-0 font-mono text-[11px] break-all text-[var(--text-muted)]">
            Tx {execution.txHash}
          </p>
          {execution.explorer ? (
            <a
              className="text-link text-xs"
              href={execution.explorer}
              target="_blank"
              rel="noreferrer"
            >
              View on explorer
            </a>
          ) : null}
          {execution.blockNumber ? (
            <p className="m-0 font-mono text-[11px]">Block {execution.blockNumber}</p>
          ) : null}
        </div>
      ) : null}
      {execution.errorMessage ? (
        <Note tone="danger" className="mt-3">
          {execution.errorMessage}
        </Note>
      ) : null}
      <Link className="btn btn-secondary btn-sm mt-3" href={`/app/mint/${execution.executionId}`}>
        Open receipt <LuArrowRight className="inline-icon" aria-hidden="true" />
      </Link>
    </div>
  );
}

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * True when a stage is priced in an ERC-20 token rather than the chain's
 * native currency. The quote total adds the mint price to the native gas
 * estimate, so it is only meaningful when both legs are the native currency.
 */
function isTokenCurrency(currency: { address?: string }): boolean {
  return Boolean(currency.address && currency.address.toLowerCase() !== ZERO_ADDRESS);
}
