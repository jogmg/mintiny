import { describe, expect, it } from 'vitest';
import {
  CHAIN_KEYS,
  CHAIN_REGISTRY,
  explorerTxUrl,
  isChainKey,
  resolveRpcUrl,
} from './registry';

describe('chain registry', () => {
  it('registers eleven chains', () => {
    expect(CHAIN_KEYS).toHaveLength(11);
    expect(CHAINS_HAS('base')).toBe(true);
  });

  it('gives every chain an RPC default and an explorer', () => {
    for (const key of CHAIN_KEYS) {
      const definition = CHAIN_REGISTRY[key];
      expect(definition.defaultRpcUrl).toMatch(/^https:\/\//);
      expect(definition.explorerUrl).toMatch(/^https:\/\//);
      expect(definition.chain.id).toBeGreaterThan(0);
    }
  });

  it('prefers an environment override', () => {
    expect(resolveRpcUrl('base', { RPC_BASE: 'https://my-base-rpc.example' })).toBe(
      'https://my-base-rpc.example',
    );
  });

  it('falls back to the default RPC', () => {
    expect(resolveRpcUrl('base', {})).toBe(CHAIN_REGISTRY.base.defaultRpcUrl);
  });

  it('validates chain keys', () => {
    expect(isChainKey('base')).toBe(true);
    expect(isChainKey('solana')).toBe(false);
  });

  it('builds explorer links', () => {
    expect(explorerTxUrl('base', '0xabc')).toBe('https://basescan.org/tx/0xabc');
  });
});

function CHAINS_HAS(key: string): boolean {
  return CHAIN_KEYS.includes(key as never);
}
