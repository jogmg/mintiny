import { describe, expect, it } from 'vitest';
import {
  derivePrivateKeyFromSeedPhrase,
  isValidSeedPhrase,
  normalizeSeedPhrase,
  resolveImportKey,
} from './seed-phrase';

const HARDHAT_MNEMONIC = 'test test test test test test test test test test test junk';
const HARDHAT_PRIVATE_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const RAW_PRIVATE_KEY = `0x${'2'.repeat(64)}`;

describe('seed phrase import', () => {
  it('normalizes case and whitespace', () => {
    expect(normalizeSeedPhrase('  Test   test\ntest  ')).toBe('test test test');
  });

  it('validates a BIP-39 phrase with its checksum', async () => {
    await expect(isValidSeedPhrase(HARDHAT_MNEMONIC)).resolves.toBe(true);
    await expect(isValidSeedPhrase(`  ${HARDHAT_MNEMONIC.toUpperCase()}  `)).resolves.toBe(true);
  });

  it('rejects wrong word counts, unknown words, and bad checksums', async () => {
    await expect(isValidSeedPhrase('test test test')).resolves.toBe(false);
    await expect(
      isValidSeedPhrase('test test test test test test test test test test test notaword'),
    ).resolves.toBe(false);
    await expect(
      isValidSeedPhrase('test test test test test test test test test test test test'),
    ).resolves.toBe(false);
  });

  it('derives the first default Ethereum account locally', async () => {
    await expect(derivePrivateKeyFromSeedPhrase(HARDHAT_MNEMONIC)).toBe(HARDHAT_PRIVATE_KEY);
  });

  it('resolves raw keys and seed phrases without returning the phrase', async () => {
    await expect(resolveImportKey(RAW_PRIVATE_KEY)).resolves.toBe(RAW_PRIVATE_KEY);
    await expect(resolveImportKey(HARDHAT_MNEMONIC)).resolves.toBe(HARDHAT_PRIVATE_KEY);
    await expect(resolveImportKey('not a key or phrase')).resolves.toBeNull();
  });
});
