export interface ChainOption {
  key: string;
  name: string;
}

export function normalizeChainToken(raw: string): string {
  return raw.trim().toLowerCase();
}

function findExactChainOption(
  token: string,
  options: readonly ChainOption[],
): ChainOption | undefined {
  return options.find(
    (option) => option.key.toLowerCase() === token || option.name.toLowerCase() === token,
  );
}

function nameWords(name: string): string[] {
  return name.toLowerCase().split(/[\s-]+/);
}

function matchesChainPrefix(option: ChainOption, needle: string): boolean {
  const key = option.key.toLowerCase();
  const name = option.name.toLowerCase();
  return (
    key.startsWith(needle) ||
    name.startsWith(needle) ||
    nameWords(option.name).some((word) => word.startsWith(needle))
  );
}

export function resolveChainToken(
  raw: string,
  options: readonly ChainOption[],
): string | null {
  const token = normalizeChainToken(raw);
  if (!token) return null;
  return findExactChainOption(token, options)?.key ?? null;
}

export function isSupportedChainInput(
  raw: string,
  options: readonly ChainOption[],
): boolean {
  const token = normalizeChainToken(raw);
  if (!token) return false;
  return (
    Boolean(findExactChainOption(token, options)) ||
    filterChainOptions(token, [], options).length > 0
  );
}

export function filterChainOptions(
  query: string,
  selected: readonly string[],
  options: readonly ChainOption[],
): ChainOption[] {
  const needle = normalizeChainToken(query);
  if (!needle) return [];
  const selectedKeys = new Set(selected.map((key) => key.toLowerCase()));
  const matches = options.filter(
    (option) =>
      !selectedKeys.has(option.key.toLowerCase()) && matchesChainPrefix(option, needle),
  );
  return matches.sort((a, b) => {
    const aPrimary =
      a.key.toLowerCase().startsWith(needle) || a.name.toLowerCase().startsWith(needle);
    const bPrimary =
      b.key.toLowerCase().startsWith(needle) || b.name.toLowerCase().startsWith(needle);
    return Number(bPrimary) - Number(aPrimary);
  });
}

export function findUnsupportedChainTokens(
  rawParts: readonly string[],
  options: readonly ChainOption[],
): string[] {
  const seen = new Set<string>();
  const unsupported: string[] = [];
  for (const part of rawParts) {
    const token = normalizeChainToken(part);
    if (!token || seen.has(token)) continue;
    if (isSupportedChainInput(token, options)) continue;
    seen.add(token);
    unsupported.push(part.trim());
  }
  return unsupported;
}

export function unsupportedChainMessage(tokens: readonly string[]): string {
  const labels = tokens.map((token) => `“${token.trim()}”`).join(', ');
  return `Mintiny does not support ${labels} yet. Only supported chains can be added to chain scope.`;
}

export function addChainTokens(
  current: readonly string[],
  rawParts: readonly string[],
  options: readonly ChainOption[],
): string[] {
  const next = [...current];
  const seen = new Set(next.map((key) => key.toLowerCase()));
  for (const part of rawParts) {
    const token = normalizeChainToken(part);
    if (!token) continue;
    const exact = findExactChainOption(token, options);
    const key = exact?.key ?? filterChainOptions(token, next, options)[0]?.key;
    if (!key || seen.has(key.toLowerCase())) continue;
    seen.add(key.toLowerCase());
    next.push(key);
  }
  return next;
}
