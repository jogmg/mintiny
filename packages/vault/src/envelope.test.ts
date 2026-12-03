import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from './envelope';

const key = randomBytes(32).toString('base64');

describe('envelope encryption', () => {
  it('round-trips a secret', () => {
    const ciphertext = encryptSecret('0xprivate-key', key);
    expect(ciphertext).not.toContain('0xprivate-key');
    expect(decryptSecret(ciphertext, key)).toBe('0xprivate-key');
  });

  it('binds associated data', () => {
    const ciphertext = encryptSecret('secret', key, 'wallet:1');
    expect(decryptSecret(ciphertext, key, 'wallet:1')).toBe('secret');
    expect(() => decryptSecret(ciphertext, key, 'wallet:2')).toThrow();
  });

  it('rejects a different key', () => {
    const ciphertext = encryptSecret('secret', key);
    expect(() => decryptSecret(ciphertext, randomBytes(32).toString('base64'))).toThrow();
  });

  it('produces unique ciphertexts', () => {
    expect(encryptSecret('same', key)).not.toBe(encryptSecret('same', key));
  });
});
