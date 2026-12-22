interface ShortMessageError extends Error {
  shortMessage?: unknown;
}

/**
 * Return a concise, user-facing error message. Wallet libraries such as viem
 * append duplicate "Details:" lines and their package version to raw errors;
 * the short message is enough for toasts and inline alerts.
 */
export function formatErrorMessage(cause: unknown, fallback = 'Something went wrong'): string {
  if (!(cause instanceof Error)) return fallback;

  const rawShort = (cause as ShortMessageError).shortMessage;
  const shortMessage = typeof rawShort === 'string' ? rawShort.trim() : '';
  const raw = cause.message.trim();

  if (
    /^user rejected the request\b/i.test(shortMessage) ||
    /^user rejected the request\b/i.test(raw)
  ) {
    return 'User rejected the request.';
  }

  if (shortMessage) return shortMessage;
  if (!raw) return fallback;

  const withoutDetails = raw.replace(/\s+Details:[\s\S]*$/i, '').trim();
  return withoutDetails || fallback;
}
