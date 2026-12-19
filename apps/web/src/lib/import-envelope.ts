/**
 * Client-side wallet-key import. The browser derives a shared secret with the
 * server's single-use P-256 key and seals the private key with AES-256-GCM, so
 * the plaintext key never crosses the network or lands in request logs.
 *
 * Mirrors `apps/api/src/wallets/import-envelope.ts`.
 */
const HKDF_SALT = 'mintiny-wallet-import-salt:v1';
const HKDF_INFO = 'mintiny-wallet-import:aes-256-gcm:v1';

export interface ImportIntent {
  token: string;
  algorithm: string;
  publicKey: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  aad: string;
  expiresAt: string;
}

export interface ImportEnvelope {
  epk: { kty: 'EC'; crv: 'P-256'; x: string; y: string };
  iv: string;
  ciphertext: string;
}

export function isValidPrivateKey(value: string): boolean {
  return /^0x[0-9a-fA-F]{64}$/.test(value.trim());
}

function encode(value: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(value);
}

function hexToBytes(value: string): Uint8Array<ArrayBuffer> {
  const hex = value.replace(/^0x/, '');
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function sealPrivateKey(
  intent: ImportIntent,
  privateKey: string,
): Promise<ImportEnvelope> {
  const key = privateKey.trim();
  if (!isValidPrivateKey(key)) {
    throw new Error('Enter a valid private key: 64 characters starting with 0x');
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error(
      'This browser cannot encrypt the key. Open Mintiny over a secure HTTPS connection and try again.',
    );
  }

  const serverKey = await subtle.importKey(
    'jwk',
    intent.publicKey,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const clientKeys = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const shared = await subtle.deriveBits(
    { name: 'ECDH', public: serverKey },
    clientKeys.privateKey,
    256,
  );
  const hkdfKey = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  const aesKey = await subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: encode(HKDF_SALT),
      info: encode(HKDF_INFO),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt'],
  );

  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: encode(intent.aad),
      tagLength: 128,
    },
    aesKey,
    hexToBytes(key),
  );
  const epk = await subtle.exportKey('jwk', clientKeys.publicKey);
  if (!epk.x || !epk.y) {
    throw new Error('Mintiny could not prepare secure encryption in this browser. Please try again.');
  }

  return {
    epk: { kty: 'EC', crv: 'P-256', x: epk.x, y: epk.y },
    iv: toBase64Url(iv),
    ciphertext: toBase64Url(new Uint8Array(ciphertext)),
  };
}
