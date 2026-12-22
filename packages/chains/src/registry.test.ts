import { describe, expect, it } from 'vitest';
import {
  CHAIN_KEYS,
  CHAIN_REGISTRY,
  explorerTxUrl,
  isChainKey,
  resolveRpcUrl,
  resolveRpcUrls,
} from './registry';

describe('chain registry', () => {
  it('registers twelve chains', () => {
    expect(CHAIN_KEYS).toHaveLength(12);
    expect(CHAINS_HAS('base')).toBe(true);
    expect(CHAINS_HAS('arc')).toBe(true);
  });

  it('registers Arc with 18-decimal USDC as its native gas token', () => {
    const arc = CHAIN_REGISTRY.arc;
    expect(arc.chain.id).toBe(5042);
    expect(arc.chain.nativeCurrency).toMatchObject({ symbol: 'USDC', decimals: 18 });
    expect(arc.defaultRpcUrl).toBe('https://rpc.mainnet.arc.io');
    expect(explorerTxUrl('arc', '0xabc')).toBe('https://explorer.arc.io/tx/0xabc');
  });

  it('gives every chain an RPC default, fallbacks, and an explorer', () => {
    for (const key of CHAIN_KEYS) {
      const definition = CHAIN_REGISTRY[key];
      expect(definition.defaultRpcUrl).toMatch(/^https:\/\//);
      expect(definition.defaultRpcUrls.length).toBeGreaterThanOrEqual(2);
      expect(new Set(definition.defaultRpcUrls).size).toBe(definition.defaultRpcUrls.length);
      for (const url of definition.defaultRpcUrls) {
        expect(url).toMatch(/^https:\/\//);
      }
      expect(definition.defaultRpcUrls[0]).toBe(definition.defaultRpcUrl);
      expect(definition.explorerUrl).toMatch(/^https:\/\//);
      expect(definition.chain.id).toBeGreaterThan(0);
    }
  });

  it('avoids unreliable public endpoints as primary RPCs', () => {
    expect(resolveRpcUrl('ethereum', {})).not.toContain('blastapi.io');
    expect(resolveRpcUrl('polygon', {})).not.toBe('https://polygon-rpc.com');
  });

  it('prefers an environment override', () => {
    expect(resolveRpcUrl('base', { RPC_BASE: 'https://my-base-rpc.example' })).toBe(
      'https://my-base-rpc.example',
    );
    expect(resolveRpcUrls('base', { RPC_BASE: 'https://my-base-rpc.example' })).toEqual([
      'https://my-base-rpc.example',
    ]);
  });

  it('falls back to the default RPC list', () => {
    expect(resolveRpcUrl('base', {})).toBe(CHAIN_REGISTRY.base.defaultRpcUrl);
    expect(resolveRpcUrls('base', {})).toEqual(CHAIN_REGISTRY.base.defaultRpcUrls);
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
