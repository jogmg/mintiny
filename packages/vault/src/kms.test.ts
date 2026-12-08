import { describe, expect, it } from 'vitest';
import { packKmsPlaintext, unpackKmsPlaintext } from './kms';

describe('KMS associated-data binding', () => {
  it('round-trips plaintext with associated data', () => {
    const plaintext = Buffer.from('0x' + 'ab'.repeat(32), 'utf8');
    const packed = packKmsPlaintext(plaintext, 'wallet:w1|user:u1|v1');

    expect(unpackKmsPlaintext(packed, 'wallet:w1|user:u1|v1').toString('utf8')).toBe(
      plaintext.toString('utf8'),
    );
  });

  it('rejects a ciphertext bound to a different wallet', () => {
    const plaintext = Buffer.from('secret-key');
    const packed = packKmsPlaintext(plaintext, 'wallet:w1|user:u1|v1');

    expect(() => unpackKmsPlaintext(packed, 'wallet:w2|user:u1|v1')).toThrow(
      'KMS associated data does not match',
    );
  });

  it('rejects unbound legacy ciphertext when associated data is expected', () => {
    expect(() => unpackKmsPlaintext(Buffer.from('legacy'), 'wallet:w1|user:u1|v1')).toThrow(
      'KMS ciphertext is missing its associated-data binding',
    );
  });
});
