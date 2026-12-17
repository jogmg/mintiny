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

const WalletPanel = dynamic(() => import('./wallet-panel').then((module) => module.WalletPanel), {
  ssr: false,
  loading: () => <WalletDialogSkeleton />,
});

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ConnectWalletContextValue {
  openConnectWallet: () => void;
  closeConnectWallet: () => void;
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
  const openConnectWallet = useCallback(() => setOpen(true), []);
  const closeConnectWallet = useCallback(() => setOpen(false), []);

  // Old links to /connect redirect here with ?connect=1. Open the dialog and
  // remove the marker so closing and refreshing does not reopen it.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('connect') !== '1') return;
    setOpen(true);
    url.searchParams.delete('connect');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);

  return (
    <ConnectWalletContext.Provider value={{ openConnectWallet, closeConnectWallet }}>
      {children}
      <ConnectWalletDialog open={open} onClose={closeConnectWallet} />
    </ConnectWalletContext.Provider>
  );
}

export function ConnectWalletButton({
  children,
  onClick,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  const { openConnectWallet } = useConnectWallet();

  return (
    <button
      {...props}
      type={type}
      onClick={(event) => {
        onClick?.(event);
        openConnectWallet();
      }}
    >
      {children}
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
        aria-label="Connect wallet"
        className="wallet-dialog"
      >
        <WalletPanel embedded onClose={onClose} />
      </div>
    </div>
  );
}
