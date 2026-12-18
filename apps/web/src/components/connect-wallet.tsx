'use client';

import dynamic from 'next/dynamic';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import { useAccount } from 'wagmi';
import { LuOctagonAlert, LuX } from 'react-icons/lu';
import { useInjectedWallet } from '@/lib/injected-wallet';

const WalletPanel = dynamic(() => import('./wallet-panel').then((module) => module.WalletPanel), {
  ssr: false,
  loading: () => <WalletDialogSkeleton />,
});

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ConnectWalletContextValue {
  isConnected: boolean;
  connecting: boolean;
  connectOrOpenWallet: () => Promise<void>;
}

const ConnectWalletContext = createContext<ConnectWalletContextValue | null>(null);

export function useConnectWallet(): ConnectWalletContextValue {
  const context = useContext(ConnectWalletContext);
  if (!context) {
    throw new Error('useConnectWallet must be used inside ConnectWalletProvider');
  }
  return context;
}

export function ConnectWalletProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const { isConnected } = useAccount();
  const { connect, connecting, connectError, clearConnectError } = useInjectedWallet();

  const closeConnectWallet = useCallback(() => setOpen(false), []);

  const connectOrOpenWallet = useCallback(async () => {
    if (connecting) return;
    if (isConnected) {
      clearConnectError();
      setOpen(true);
      return;
    }
    // Connect first; the dialog only opens once a wallet is connected.
    const connected = await connect();
    if (connected) setOpen(true);
  }, [clearConnectError, connect, connecting, isConnected]);

  // If the wallet disconnects (extension, Disconnect, or Sign out), hide the
  // dialog so it only ever shows connected wallet states. Only react to a
  // true -> false transition so the post-connect open is never clobbered while
  // wagmi's isConnected update is still propagating.
  const wasConnected = useRef(isConnected);
  useEffect(() => {
    if (wasConnected.current && !isConnected) setOpen(false);
    wasConnected.current = isConnected;
  }, [isConnected]);

  return (
    <ConnectWalletContext.Provider value={{ isConnected, connecting, connectOrOpenWallet }}>
      {children}
      <ConnectWalletDialog open={open && isConnected} onClose={closeConnectWallet} />
      {connectError ? (
        <div className="connect-toast">
          <div className="note note-danger" role="alert">
            <LuOctagonAlert className="note-icon" aria-hidden="true" />
            <span className="connect-toast-copy">{connectError}</span>
            <button
              type="button"
              className="window-close"
              aria-label="Dismiss connection error"
              title="Dismiss connection error"
              onClick={clearConnectError}
            >
              <LuX aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
    </ConnectWalletContext.Provider>
  );
}

export function ConnectWalletButton({
  children,
  connectedLabel,
  onClick,
  type = 'button',
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  children: ReactNode;
  connectedLabel?: ReactNode;
}) {
  const { isConnected, connecting, connectOrOpenWallet } = useConnectWallet();

  return (
    <button
      {...props}
      type={type}
      disabled={disabled || connecting}
      aria-busy={connecting || undefined}
      onClick={(event) => {
        onClick?.(event);
        void connectOrOpenWallet();
      }}
    >
      {isConnected && connectedLabel ? connectedLabel : children}
    </button>
  );
}

function WalletDialogSkeleton() {
  return (
    <section className="window" aria-busy="true" aria-label="Loading wallet console">
      <div className="window-bar">
        <span className="window-bar-dot" aria-hidden="true" />
        <span className="window-bar-dot" aria-hidden="true" />
        <span className="window-bar-dot window-bar-dot-accent" aria-hidden="true" />
        <span className="window-bar-title">Wallet console</span>
        <span className="window-bar-meta">LOADING</span>
      </div>
      <div className="window-body grid gap-3">
        <span className="skeleton skeleton-title w-40" />
        <span className="skeleton skeleton-block w-full" />
        <span className="skeleton skeleton-line w-2/3" />
      </div>
    </section>
  );
}

function ConnectWalletDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.querySelector<HTMLButtonElement>('[data-wallet-close]')?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      // A nested confirmation dialog owns Escape and Tab while it is open.
      if (document.querySelectorAll('[role="dialog"][aria-modal="true"]').length > 1) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;

      const root = dialogRef.current;
      if (!root) return;
      const focusable = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-layer"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Wallet"
        className="wallet-dialog"
      >
        <WalletPanel embedded onClose={onClose} />
      </div>
    </div>
  );
}
