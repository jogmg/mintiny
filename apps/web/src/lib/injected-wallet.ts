'use client';

import { useCallback, useState } from 'react';
import { ConnectorAlreadyConnectedError, useConnect, useDisconnect } from 'wagmi';
import { formatErrorMessage } from './errors';
import { wagmiConfig } from './wagmi';

function errorMessage(cause: unknown): string {
  const message = formatErrorMessage(cause, 'Something went wrong while connecting your wallet.');
  if (/provider not found/i.test(message)) {
    return 'No browser wallet found. Install MetaMask, Rabby, or another browser wallet, then try again.';
  }
  return message;
}

/**
 * Disconnect the injected wallet. Some wallets refuse to revoke permissions, so
 * fall back to forcing wagmi into a clean state; otherwise the next connect can
 * fail with "Connector already connected".
 */
export async function disconnectInjectedWallet(
  disconnectAsync: () => Promise<void>,
): Promise<void> {
  try {
    await disconnectAsync();
  } catch {
    wagmiConfig.setState((state) => ({
      ...state,
      connections: new Map(),
      current: null,
      status: 'disconnected',
    }));
  }
}

/**
 * Connect and disconnect the injected browser wallet. The connect CTAs use this
 * to trigger the wallet prompt directly; the wallet panel uses the disconnect
 * helper when signing out.
 */
export function useInjectedWallet() {
  const { connectors, connectAsync, isPending: connecting } = useConnect();
  const { disconnectAsync, isPending: disconnecting } = useDisconnect();
  const [connectError, setConnectError] = useState<string | null>(null);

  const clearConnectError = useCallback(() => setConnectError(null), []);
  const disconnect = useCallback(
    () => disconnectInjectedWallet(disconnectAsync),
    [disconnectAsync],
  );

  const connect = useCallback(async (): Promise<boolean> => {
    const connector = connectors[0];
    if (!connector) {
      setConnectError(
        'No browser wallet found. Install MetaMask, Rabby, or another browser wallet, then try again.',
      );
      return false;
    }
    setConnectError(null);

    try {
      await connectAsync({ connector });
      return true;
    } catch (cause) {
      const alreadyConnected =
        cause instanceof ConnectorAlreadyConnectedError ||
        (cause instanceof Error && /already connected/i.test(cause.message));

      if (!alreadyConnected) {
        setConnectError(errorMessage(cause));
        return false;
      }

      // Stale wagmi state: reset the connection, then retry once.
      await disconnect();
      try {
        await connectAsync({ connector });
        return true;
      } catch (retryCause) {
        setConnectError(errorMessage(retryCause));
        return false;
      }
    }
  }, [connectors, connectAsync, disconnect]);

  return {
    connect,
    disconnect,
    connecting,
    disconnecting,
    connectError,
    clearConnectError,
  };
}
