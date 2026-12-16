import { describe, expect, it } from 'vitest';
import { TargetParseError, parseTarget } from './parse';

const CONTRACT = '0x0000000000000000000000000000000000000001';

describe('parseTarget', () => {
  it('parses an OpenSea collection link with or without a scheme', () => {
    expect(parseTarget('https://opensea.io/collection/toadlings')).toMatchObject({
      platform: 'opensea',
      slug: 'toadlings',
      quantity: 1,
    });

    expect(parseTarget('opensea.io/collection/toadlings?tab=items')).toMatchObject({
      platform: 'opensea',
      slug: 'toadlings',
    });
  });

  it('parses OpenSea asset and item links', () => {
    expect(parseTarget(`https://opensea.io/assets/base/${CONTRACT}/5`)).toMatchObject({
      platform: 'opensea',
      chain: 'base',
      contract: CONTRACT,
      tokenId: '5',
      quantity: 1,
    });

    expect(parseTarget(`https://opensea.io/item/ethereum/${CONTRACT}/42`)).toMatchObject({
      platform: 'opensea',
      chain: 'ethereum',
      contract: CONTRACT,
      tokenId: '42',
    });
  });

  it('parses the legacy OpenSea asset shape without a chain', () => {
    expect(parseTarget(`https://opensea.io/assets/${CONTRACT}/7`)).toMatchObject({
      platform: 'opensea',
      contract: CONTRACT,
      tokenId: '7',
    });
  });

  it('parses Scatter, Zora, and Manifold links', () => {
    expect(parseTarget('https://scatter.art/c/onchain-friends')).toMatchObject({
      platform: 'scatter',
      slug: 'onchain-friends',
    });

    expect(parseTarget(`https://zora.co/collect/base:${CONTRACT}/1`)).toMatchObject({
      platform: 'zora',
      chain: 'base',
      contract: CONTRACT,
      tokenId: '1',
    });

    expect(parseTarget(`https://zora.co/collect/zora/${CONTRACT}/2`)).toMatchObject({
      platform: 'zora',
      chain: 'zora',
      contract: CONTRACT,
      tokenId: '2',
    });

    expect(parseTarget('https://manifold.xyz/c/123456789')).toMatchObject({
      platform: 'manifold',
      claimId: '123456789',
    });
  });

  it('parses a raw contract and defaults to Ethereum', () => {
    expect(parseTarget(CONTRACT)).toMatchObject({
      platform: 'generic',
      chain: 'ethereum',
      contract: CONTRACT,
      quantity: 1,
    });
  });

  it('parses chain and quantity tails in any order', () => {
    expect(parseTarget(`${CONTRACT} on base 2`)).toMatchObject({
      chain: 'base',
      contract: CONTRACT,
      quantity: 2,
    });

    expect(parseTarget(`2 base ${CONTRACT}`)).toMatchObject({
      chain: 'base',
      contract: CONTRACT,
      quantity: 2,
    });

    expect(parseTarget(`${CONTRACT} x3 arb`)).toMatchObject({
      chain: 'arbitrum',
      quantity: 3,
    });
  });

  it('maps chain aliases', () => {
    expect(parseTarget(`${CONTRACT} eth`).chain).toBe('ethereum');
    expect(parseTarget(`${CONTRACT} mainnet`).chain).toBe('ethereum');
    expect(parseTarget(`${CONTRACT} op`).chain).toBe('optimism');
    expect(parseTarget(`${CONTRACT} bnb`).chain).toBe('bsc');
    expect(parseTarget(`${CONTRACT} avax`).chain).toBe('avalanche');
    expect(parseTarget(`${CONTRACT} matic`).chain).toBe('polygon');
    expect(parseTarget(`${CONTRACT} robinhood`).chain).toBe('robinhood');
    expect(parseTarget(`${CONTRACT} on robinhood-chain`).chain).toBe('robinhood');
    expect(parseTarget(`${CONTRACT} arc`).chain).toBe('arc');
    expect(parseTarget(`${CONTRACT} on arc-mainnet`).chain).toBe('arc');
  });

  it('treats a trailing asset path segment as a tokenId, never quantity', () => {
    const parsed = parseTarget(`https://opensea.io/assets/base/${CONTRACT}/5`);
    expect(parsed.tokenId).toBe('5');
    expect(parsed.quantity).toBe(1);
  });

  it('accepts an explicit quantity after an asset link', () => {
    const parsed = parseTarget(`https://opensea.io/assets/base/${CONTRACT}/5 x2`);
    expect(parsed.tokenId).toBe('5');
    expect(parsed.quantity).toBe(2);
  });

  it('rejects unrecognized input with a parse error', () => {
    expect(() => parseTarget('hello world')).toThrow(TargetParseError);
    expect(() => parseTarget('hello world')).toThrow(/Could not find a collection link/);

    try {
      parseTarget('hello world');
    } catch (error) {
      expect((error as TargetParseError).code).toBe('PARSE_ERROR');
      expect((error as TargetParseError).httpStatus).toBe(400);
    }
  });

  it('rejects quantities outside the allowed range', () => {
    expect(() => parseTarget(`${CONTRACT} 0`)).toThrow(/Quantity must be a whole number/);
    expect(() => parseTarget(`${CONTRACT} 101`)).toThrow(/Quantity must be a whole number/);
  });

  it('rejects an unsupported URL host', () => {
    expect(() => parseTarget('https://example.com/collection/foo')).toThrow(TargetParseError);
  });

  it('retains contract and chain tails after a Manifold claim URL', () => {
    expect(parseTarget(`https://manifold.xyz/c/123456789 ${CONTRACT} on base 2`)).toMatchObject({
      platform: 'manifold',
      claimId: '123456789',
      contract: CONTRACT,
      chain: 'base',
      quantity: 2,
    });
  });
});
