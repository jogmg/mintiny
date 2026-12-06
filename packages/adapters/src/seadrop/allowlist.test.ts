import { describe, expect, it } from 'vitest';
import { allowlistAddressLeaf, parseAllowlistPayload, resolveAllowlistWallet } from './allowlist';

const WALLET = '0x1111111111111111111111111111111111111111' as const;

describe('SeaDrop allowlist payload', () => {
  it('parses wallet, proof, maxMintable, and mint price', () => {
    const entries = parseAllowlistPayload({
      allowList: [
        {
          address: WALLET,
          proof: ['0x' + '11'.repeat(32)],
          maxPerWallet: 2,
          mintPrice: '50000000000000000',
        },
      ],
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]?.address).toBe(WALLET);
    expect(entries[0]?.maxMintable).toBe(2);
    expect(entries[0]?.mintPrice).toBe('50000000000000000');
  });

  it('returns not found for an address outside the payload', () => {
    const resolved = resolveAllowlistWallet(
      { members: [{ address: WALLET, proof: [] }] },
      '0x2222222222222222222222222222222222222222',
      allowlistAddressLeaf(WALLET),
    );

    expect(resolved.found).toBe(false);
    expect(resolved.memberCount).toBe(1);
  });

  it('verifies a single-leaf Merkle proof', () => {
    const leaf = allowlistAddressLeaf(WALLET);
    const resolved = resolveAllowlistWallet(
      { members: [{ address: WALLET, proof: [] }] },
      WALLET,
      leaf,
    );

    expect(resolved.found).toBe(true);
  });
});
