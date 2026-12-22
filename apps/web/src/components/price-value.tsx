'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useUsdRates } from '@/lib/queries';
import {
  formatRateAge,
  formatTokenAmount,
  formatUsd,
  lookupUsdPrice,
  tokenAmountFromWei,
  usdValueFor,
} from '@/lib/prices';

const VIEWPORT_MARGIN = 12;
const PANEL_GAP = 6;

interface PanelPosition {
  left: number;
  top: number;
}

/**
 * Display a native-token amount and reveal its USD equivalent in a portaled
 * panel when the copy is hovered or focused. The native price stays in the
 * layout so rows keep their scan-friendly rhythm; the panel carries the USD
 * value, the current rate, freshness, and any provenance detail.
 */
export function PriceValue({
  symbol,
  amount,
  wei,
  decimals = 18,
  label,
  detail,
  className = '',
  interactive = true,
}: {
  symbol: string;
  /** Decimal token amount, e.g. "0.42". Used when no wei value is given. */
  amount?: string | number;
  /** Raw wei amount. Takes precedence for the USD conversion. */
  wei?: string | bigint;
  decimals?: number;
  /** Visible native amount; defaults to the formatted wei or amount + symbol. */
  label?: ReactNode;
  /** Extra context shown in the hover panel, such as floor provenance. */
  detail?: ReactNode;
  className?: string;
  interactive?: boolean;
}) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [position, setPosition] = useState<PanelPosition | null>(null);

  const { data: rates, isPending, isError } = useUsdRates();

  useEffect(() => {
    if (!isOpen) return;
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;

    const updatePosition = () => {
      const triggerRect = trigger.getBoundingClientRect();
      const panelWidth = panel.offsetWidth;
      const panelHeight = panel.offsetHeight;
      const viewportWidth = document.documentElement.clientWidth;
      const viewportHeight = window.innerHeight;

      const preferredLeft = triggerRect.right - panelWidth;
      const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - VIEWPORT_MARGIN - panelWidth);
      const left = Math.min(Math.max(preferredLeft, VIEWPORT_MARGIN), maxLeft);

      let top = triggerRect.bottom + PANEL_GAP;
      if (top + panelHeight > viewportHeight - VIEWPORT_MARGIN) {
        const above = triggerRect.top - PANEL_GAP - panelHeight;
        top =
          above >= VIEWPORT_MARGIN
            ? above
            : Math.max(VIEWPORT_MARGIN, viewportHeight - VIEWPORT_MARGIN - panelHeight);
      }
      const maxTop = Math.max(VIEWPORT_MARGIN, viewportHeight - VIEWPORT_MARGIN - panelHeight);
      top = Math.min(Math.max(top, VIEWPORT_MARGIN), maxTop);

      const next = { left: Math.round(left), top: Math.round(top) };
      setPosition((previous) =>
        previous && previous.left === next.left && previous.top === next.top ? previous : next,
      );
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    window.visualViewport?.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('scroll', updatePosition);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      window.visualViewport?.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('scroll', updatePosition);
    };
  }, [isOpen]);

  const nativeLabel =
    label ??
    (wei !== undefined
      ? formatTokenAmount(wei, decimals, symbol)
      : amount !== undefined
        ? `${amount} ${symbol}`
        : '—');

  if (!interactive) {
    return <span className={className}>{nativeLabel}</span>;
  }

  const tokenAmount =
    wei !== undefined
      ? tokenAmountFromWei(wei, decimals)
      : typeof amount === 'number'
        ? amount
        : amount !== undefined && amount.trim() !== '' && Number.isFinite(Number(amount))
          ? Number(amount)
          : undefined;
  const rate = lookupUsdPrice(rates?.prices, symbol);
  const usd = usdValueFor(tokenAmount, rates?.prices, symbol);

  const open = () => setIsOpen(true);
  const close = () => {
    setIsOpen(false);
    setPosition(null);
  };

  const panel = isOpen
    ? createPortal(
        <div
          ref={panelRef}
          id={panelId}
          className="info-tip-panel price-tip-panel"
          style={position ? { left: position.left, top: position.top } : { visibility: 'hidden' }}
          role="tooltip"
        >
          <p className="price-tip-value">
            {usd !== undefined
              ? `≈ ${formatUsd(usd)}`
              : isPending
                ? 'Checking USD value…'
                : 'USD value unavailable'}
          </p>
          {rate !== undefined ? (
            <p className="price-tip-rate">
              1 {symbol} ≈ {formatUsd(rate)}
            </p>
          ) : null}
          {rates ? (
            <p className="price-tip-meta">
              {rates.stale ? 'Cached CoinGecko rate; live refresh failed' : 'CoinGecko rate'} ·{' '}
              {formatRateAge(rates.updatedAt)}
            </p>
          ) : isError ? (
            <p className="price-tip-meta">USD rates are temporarily unavailable.</p>
          ) : null}
          {rates && rate === undefined && !isPending ? (
            <p className="price-tip-meta">No USD rate is published for {symbol}.</p>
          ) : null}
          {detail ? <p className="price-tip-detail">{detail}</p> : null}
        </div>,
        document.body,
      )
    : null;

  return (
    <>
      <span
        ref={triggerRef}
        className={`price-value ${className}`.trim()}
        tabIndex={0}
        aria-describedby={isOpen ? panelId : undefined}
        onMouseEnter={open}
        onMouseLeave={close}
        onFocus={open}
        onBlur={close}
        onKeyDown={(event) => {
          if (event.key === 'Escape') close();
        }}
      >
        {nativeLabel}
      </span>
      {panel}
    </>
  );
}
