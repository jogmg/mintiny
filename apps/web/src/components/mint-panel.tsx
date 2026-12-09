'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { encodeFunctionData, erc20Abi, formatUnits, type Hex } from 'viem';
import { apiFetch } from '@/lib/api';
import type { StageView } from '@/lib/collections';
import { useAccount, usePublicClient, useSendTransaction, useSwitchChain } from 'wagmi';

interface WalletSummary {
  id: string;
  address: string;
  label?: string;
  custody: 'generated' | 'imported' | 'external';
  chainScope: string[];
}

interface MeResponse {
  user: { id: string; plan?: string };
  wallets: WalletSummary[];
  session?: { address: string };
}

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
};

export function MintPanel({
  collectionChain,
  stages,
}: {
  collectionChain: string;
  stages: StageView[];
}) {
  const vaultWallet = (wallet: WalletSummary) =>
    (wallet.custody === 'generated' || wallet.custody === 'imported') &&
    (wallet.chainScope.length === 0 || wallet.chainScope.includes(collectionChain));

  const { address: connectedAddress, isConnected } = useAccount();
  const { sendTransactionAsync } = useSendTransaction();
  const { switchChainAsync } = useSwitchChain();
  const publicClient = usePublicClient({ chainId: chainIds[collectionChain] });

  const [me, setMe] = useState<MeResponse | null>(null);
  const [stageId, setStageId] = useState(stages[0]?.id ?? '');
  const [walletId, setWalletId] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [protection, setProtection] = useState<'auto' | 'free' | 'off'>('auto');
  const [quote, setQuote] = useState<MintQuote | null>(null);
  const [execution, setExecution] = useState<MintExecution | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch<MeResponse>('/v1/auth/me')
      .then((response) => {
        setMe(response);
        const eligible = response.wallets.filter(
          (wallet) =>
            vaultWallet(wallet) ||
            (wallet.custody === 'external' &&
              wallet.address.toLowerCase() === response.session?.address?.toLowerCase() &&
              isConnected &&
              connectedAddress?.toLowerCase() === response.session?.address?.toLowerCase()),
        );
        setWalletId(eligible[0]?.id ?? '');
      })
      .catch(() => setMe(null));
  }, [collectionChain, connectedAddress, isConnected]);

  useEffect(() => {
    if (!execution || ['confirmed', 'reverted', 'failed'].includes(execution.status)) return;
    let active = true;
    const timer = window.setInterval(async () => {
      try {
        const refreshed = await apiFetch<MintExecution>(`/v1/mints/${execution.executionId}`);
        if (active) setExecution(refreshed);
      } catch (cause) {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Could not refresh the receipt');
      }
    }, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [execution?.executionId, execution?.status]);

  const selectedStage = stages.find((stage) => stage.id === stageId);
  const eligibleWallets =
    me?.wallets.filter(
      (wallet) =>
        vaultWallet(wallet) ||
        (wallet.custody === 'external' &&
          wallet.address.toLowerCase() === me.session?.address?.toLowerCase() &&
          isConnected &&
          connectedAddress?.toLowerCase() === me.session?.address?.toLowerCase()),
    ) ?? [];
  const selectedWallet = eligibleWallets.find((wallet) => wallet.id === walletId);

  async function createQuote() {
    if (!selectedStage || !walletId) return;
    setBusy(true);
    setError(null);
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
      setError(cause instanceof Error ? cause.message : 'Could not prepare the mint');
    } finally {
      setBusy(false);
    }
  }

  async function executeMint() {
    if (!quote) return;
    setBusy(true);
    setError(null);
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
      setError(cause instanceof Error ? cause.message : 'Mint execution failed');
    } finally {
      setBusy(false);
    }
  }

  if (!me) {
    return (
      <div>
        <h2 className="text-sm font-semibold">Mint now</h2>
        <p className="text-muted mt-2 text-sm">
          Sign in and select a vault wallet before building a quote.
        </p>
        <Link className="btn btn-primary mt-5 w-full" href="/connect">
          Connect and sign in
        </Link>
      </div>
    );
  }

  if (eligibleWallets.length === 0) {
    return (
      <div>
        <h2 className="text-sm font-semibold">Mint now</h2>
        <p className="text-muted mt-2 text-sm">
          Connect a matching external wallet or generate/import a vault wallet before minting on{' '}
          {collectionChain}.
        </p>
        <Link className="btn btn-primary mt-5 w-full" href="/connect">
          Manage vault wallets
        </Link>
      </div>
    );
  }

  return (
    <div>
      <h2 className="text-sm font-semibold">Mint now</h2>
      {stages.length === 0 ? (
        <p className="text-muted mt-2 text-sm">No executable stage is available for this drop.</p>
      ) : (
        <div className="mt-4 space-y-3">
          <label className="block text-xs font-medium">
            Stage
            <select
              className="input mt-1 w-full"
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
          </label>
          <label className="block text-xs font-medium">
            Signing wallet
            <select
              className="input mt-1 w-full"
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
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-medium">
              Quantity
              <input
                className="input mt-1 w-full"
                type="number"
                min={1}
                max={100}
                value={quantity}
                onChange={(event) => {
                  setQuantity(Math.max(1, Math.min(100, Number(event.target.value) || 1)));
                  setQuote(null);
                }}
              />
            </label>
            <label className="block text-xs font-medium">
              Protection
              <select
                className="input mt-1 w-full"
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
            </label>
          </div>

          {quote ? (
            <div className="border-line rounded-xl border p-4">
              <p className="text-xs font-semibold">Simulated quote</p>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Mint value</dt>
                  <dd>
                    {formatWei(quote.totalPriceWei, quote.currency.decimals, quote.currency.symbol)}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted">Est. gas</dt>
                  <dd>
                    {formatWei(
                      quote.estimatedGasWei,
                      quote.currency.decimals,
                      quote.currency.symbol,
                    )}
                  </dd>
                </div>
                <div className="flex justify-between gap-3 font-semibold">
                  <dt>Total estimate</dt>
                  <dd>
                    {formatWei(
                      quote.estimatedTotalWei,
                      quote.currency.decimals,
                      quote.currency.symbol,
                    )}
                  </dd>
                </div>
              </dl>
              {quote.prepared.approvalRequired && quote.prepared.approval ? (
                <p className="bg-brand/10 mt-3 rounded-lg p-3 text-[11px]">
                  This mint needs an ERC-20 approval for{' '}
                  {formatWei(
                    quote.prepared.approval.amount,
                    quote.currency.decimals,
                    quote.currency.symbol,
                  )}{' '}
                  before the mint can be broadcast.
                </p>
              ) : null}
              <p className="text-muted mt-3 text-[11px]">
                Quote expires {new Date(quote.expiresAt).toLocaleTimeString()}
              </p>
              <button
                className="btn btn-primary mt-4 w-full"
                type="button"
                disabled={busy || Boolean(execution)}
                onClick={executeMint}
              >
                {busy
                  ? 'Broadcasting…'
                  : selectedWallet?.custody === 'external' && quote.prepared.approvalRequired
                    ? 'Approve & mint'
                    : 'Confirm & mint'}
              </button>
            </div>
          ) : (
            <button
              className="btn btn-primary w-full"
              type="button"
              disabled={busy}
              onClick={createQuote}
            >
              {busy ? 'Simulating…' : 'Build & simulate quote'}
            </button>
          )}
        </div>
      )}

      {execution ? <ReceiptSummary execution={execution} /> : null}
      {error ? (
        <p className="mt-3 rounded-lg bg-danger/10 p-3 text-xs text-danger">{error}</p>
      ) : null}

      <div className="border-line text-muted mt-6 border-t pt-4 text-xs leading-relaxed">
        <p>
          Execution signs with the selected connected or encrypted vault wallet. Reverted or failed
          sends do not retry automatically.
        </p>
      </div>
    </div>
  );
}

function ReceiptSummary({ execution }: { execution: MintExecution }) {
  const terminal = ['confirmed', 'reverted', 'failed'].includes(execution.status);
  return (
    <div className="border-line mt-4 rounded-xl border p-4 text-xs">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold">Mint receipt</p>
        <span
          className={`pill px-2 py-0.5 ${terminal ? 'bg-surface-muted' : 'bg-brand/15 text-brand'}`}
        >
          {execution.status}
        </span>
      </div>
      {execution.txHash ? (
        <div className="mt-3 space-y-2">
          <p className="text-muted break-all">Tx {execution.txHash}</p>
          {execution.explorer ? (
            <a
              className="text-brand hover:underline"
              href={execution.explorer}
              target="_blank"
              rel="noreferrer"
            >
              View on explorer
            </a>
          ) : null}
          {execution.blockNumber ? <p>Block {execution.blockNumber}</p> : null}
        </div>
      ) : null}
      {execution.errorMessage ? <p className="mt-3 text-danger">{execution.errorMessage}</p> : null}
      <Link
        className="text-brand mt-3 inline-block hover:underline"
        href={`/app/mint/${execution.executionId}`}
      >
        Open receipt
      </Link>
    </div>
  );
}

function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function formatWei(value: string, decimals: number, symbol: string): string {
  try {
    const amount = formatUnits(BigInt(value), decimals);
    const trimmed = amount.includes('.') ? amount.replace(/\.?0+$/, '') : amount;
    return `${trimmed || '0'} ${symbol}`;
  } catch {
    return `${value} wei`;
  }
}
