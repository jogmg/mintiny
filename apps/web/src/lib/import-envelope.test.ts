import { createDecipheriv, createECDH, generateKeyPairSync, hkdfSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isValidPrivateKey, sealPrivateKey, type ImportIntent } from './import-envelope';

const PRIVATE_KEY = `0x${'2'.repeat(64)}`;

function intentFor(userId = 'user_1'): { intent: ImportIntent; privateScalar: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' }) as Record<string, string>;
  const priv = privateKey.export({ format: 'jwk' }) as Record<string, string>;
  return {
    intent: {
      token: 'a'.repeat(43),
      algorithm: 'ECDH-P256+HKDF-SHA256+AES-256-GCM',
      publicKey: { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y },
      aad: `mintiny-wallet-import:v1|hash|${userId}`,
      expiresAt: new Date().toISOString(),
    },
    privateScalar: priv.d,
  };
}

function open(
  envelope: Awaited<ReturnType<typeof sealPrivateKey>>,
  privateScalar: string,
  aad: string,
): Buffer {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(Buffer.from(privateScalar, 'base64url'));
  const shared = ecdh.computeSecret(
    Buffer.concat([
      Buffer.from([0x04]),
      Buffer.from(envelope.epk.x, 'base64url'),
      Buffer.from(envelope.epk.y, 'base64url'),
    ]),
  );
  const key = Buffer.from(
    hkdfSync(
      'sha256',
      shared,
      Buffer.from('mintiny-wallet-import-salt:v1'),
      Buffer.from('mintiny-wallet-import:aes-256-gcm:v1'),
      32,
    ),
  );
  const payload = Buffer.from(envelope.ciphertext, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64url'));
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(payload.subarray(payload.length - 16));
  return Buffer.concat([
    decipher.update(payload.subarray(0, payload.length - 16)),
    decipher.final(),
  ]);
}

describe('sealPrivateKey', () => {
  it('produces an envelope the server can open', async () => {
    const { intent, privateScalar } = intentFor();

    const envelope = await sealPrivateKey(intent, PRIVATE_KEY);

    expect(envelope.iv).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect(envelope.epk).toMatchObject({ kty: 'EC', crv: 'P-256' });
    expect(open(envelope, privateScalar, intent.aad).toString('hex')).toBe(
      PRIVATE_KEY.slice(2).toLowerCase(),
    );
  });

  it('binds the ciphertext to the import AAD', async () => {
    const { intent, privateScalar } = intentFor();

    const envelope = await sealPrivateKey(intent, PRIVATE_KEY);

    expect(() => open(envelope, privateScalar, `${intent.aad}-other`)).toThrow();
  });

  it('rejects malformed keys before encrypting', async () => {
    const { intent } = intentFor();

    expect(isValidPrivateKey('0x1234')).toBe(false);
    await expect(sealPrivateKey(intent, 'not-a-key')).rejects.toThrow(/32-byte private key/);
  });
});
