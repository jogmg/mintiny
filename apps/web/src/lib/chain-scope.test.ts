import { describe, expect, it } from 'vitest';
import {
  addChainTokens,
  filterChainOptions,
  findUnsupportedChainTokens,
  isSupportedChainInput,
  resolveChainToken,
  unsupportedChainMessage,
  type ChainOption,
} from './chain-scope';

const OPTIONS: ChainOption[] = [
  { key: 'ethereum', name: 'Ethereum' },
  { key: 'base', name: 'Base' },
  { key: 'arbitrum', name: 'Arbitrum One' },
  { key: 'optimism', name: 'OP Mainnet' },
  { key: 'bsc', name: 'BNB Smart Chain' },
  { key: 'zora', name: 'Zora' },
];

describe('resolveChainToken', () => {
  it('maps keys and names case-insensitively to canonical keys', () => {
    expect(resolveChainToken('  BASE ', OPTIONS)).toBe('base');
    expect(resolveChainToken('Ethereum', OPTIONS)).toBe('ethereum');
    expect(resolveChainToken('arbitrum one', OPTIONS)).toBe('arbitrum');
  });

  it('returns null for unknown chains and blanks', () => {
    expect(resolveChainToken(' Solana ', OPTIONS)).toBeNull();
    expect(resolveChainToken('   ', OPTIONS)).toBeNull();
  });
});

describe('isSupportedChainInput', () => {
  it('accepts supported chain keys, names, and prefixes', () => {
    expect(isSupportedChainInput('BASE', OPTIONS)).toBe(true);
    expect(isSupportedChainInput('Ethereum', OPTIONS)).toBe(true);
    expect(isSupportedChainInput('ba', OPTIONS)).toBe(true);
    expect(isSupportedChainInput('mainnet', OPTIONS)).toBe(true);
  });

  it('rejects unsupported chains and blanks', () => {
    expect(isSupportedChainInput('solana', OPTIONS)).toBe(false);
    expect(isSupportedChainInput('  ', OPTIONS)).toBe(false);
  });
});

describe('filterChainOptions', () => {
  it('returns no suggestions for an empty or unsupported query', () => {
    expect(filterChainOptions('  ', [], OPTIONS)).toEqual([]);
    expect(filterChainOptions('solana', [], OPTIONS)).toEqual([]);
  });

  it('matches key and word prefixes while excluding selected chains', () => {
    expect(filterChainOptions('et', ['base'], OPTIONS).map((option) => option.key)).toEqual([
      'ethereum',
    ]);
    expect(filterChainOptions('eth', ['ethereum'], OPTIONS)).toEqual([]);
    expect(filterChainOptions('mainnet', [], OPTIONS).map((option) => option.key)).toEqual([
      'optimism',
    ]);
    expect(filterChainOptions('smart', [], OPTIONS).map((option) => option.key)).toEqual(['bsc']);
  });

  it('does not match unrelated mid-word substrings', () => {
    expect(filterChainOptions('b', [], OPTIONS).map((option) => option.key)).toEqual([
      'base',
      'bsc',
    ]);
  });

  it('prioritizes name or key prefixes before word-prefix matches', () => {
    expect(filterChainOptions('o', [], OPTIONS).map((option) => option.key)).toEqual([
      'optimism',
      'arbitrum',
    ]);
  });
});

describe('findUnsupportedChainTokens', () => {
  it('returns unique trimmed unsupported tokens in input order', () => {
    expect(
      findUnsupportedChainTokens(['solana', ' Base ', '  aptos ', 'SOLANA', ''], OPTIONS),
    ).toEqual(['solana', 'aptos']);
  });

  it('treats supported prefixes as supported', () => {
    expect(findUnsupportedChainTokens(['ba', 'mainnet'], OPTIONS)).toEqual([]);
  });
});

describe('unsupportedChainMessage', () => {
  it('explains why an unsupported chain cannot be added', () => {
    expect(unsupportedChainMessage(['solana'])).toBe(
      'Mintiny does not support “solana” yet. Only supported chains can be added to chain scope.',
    );
    expect(unsupportedChainMessage(['solana', 'aptos'])).toContain('“solana”, “aptos”');
  });
});

describe('addChainTokens', () => {
  it('canonicalizes, deduplicates, and preserves existing order', () => {
    expect(addChainTokens(['base'], ['Ethereum', ' base ', 'BASE', ''], OPTIONS)).toEqual([
      'base',
      'ethereum',
    ]);
  });

  it('resolves unique prefixes and first matching suggestions', () => {
    expect(addChainTokens([], ['ba', 'o'], OPTIONS)).toEqual(['base', 'optimism']);
    expect(addChainTokens(['base'], ['b'], OPTIONS)).toEqual(['base', 'bsc']);
  });

  it('prevents unsupported chains from being added', () => {
    expect(addChainTokens([], ['solana', 'ba', 'custom-chain'], OPTIONS)).toEqual(['base']);
  });
});
