/**
 * Client-side BIP-39 seed-phrase handling for wallet import. The phrase never
 * leaves the browser: it is validated locally and converted to the first
 * default Ethereum account (`m/44'/60'/0'/0/0`) before the existing encrypted
 * import envelope is created.
 */
import { english, mnemonicToAccount } from 'viem/accounts';
import type { Hex } from 'viem';
import { isValidPrivateKey } from './import-envelope';

const WORD_INDEX = new Map(english.map((word, index) => [word, index]));
const VALID_WORD_COUNTS = new Set([12, 15, 18, 21, 24]);
const DEFAULT_DERIVATION_PATH = "m/44'/60'/0'/0/0";

export function normalizeSeedPhrase(value: string): string {
  return value.trim().toLowerCase().split(/\s+/).filter(Boolean).join(' ');
}

export async function isValidSeedPhrase(value: string): Promise<boolean> {
  const normalized = normalizeSeedPhrase(value);
  if (!normalized) return false;

  const words = normalized.split(' ');
  if (!VALID_WORD_COUNTS.has(words.length)) return false;

  const indices: number[] = [];
  for (const word of words) {
    const index = WORD_INDEX.get(word);
    if (index === undefined) return false;
    indices.push(index);
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return false;

  let bits = '';
  for (const index of indices) bits += index.toString(2).padStart(11, '0');

  const checksumBits = words.length / 3;
  const entropyBits = indices.length * 11 - checksumBits;
  const entropy = new Uint8Array(entropyBits / 8);
  for (let index = 0; index < entropy.length; index += 1) {
    entropy[index] = Number.parseInt(bits.slice(index * 8, index * 8 + 8), 2);
  }

  const digest = new Uint8Array(await subtle.digest('SHA-256', entropy));
  const hashBits = Array.from(digest, (byte) => byte.toString(2).padStart(8, '0')).join('');
  return hashBits.slice(0, checksumBits) === bits.slice(entropyBits);
}

export function derivePrivateKeyFromSeedPhrase(value: string): Hex {
  const normalized = normalizeSeedPhrase(value);
  const account = mnemonicToAccount(normalized, { path: DEFAULT_DERIVATION_PATH });
  const privateKey = account.getHdKey().privateKey;
  if (!privateKey || privateKey.length !== 32) {
    throw new Error('Could not create a wallet from that seed phrase. Check the words and try again.');
  }
  return `0x${Array.from(privateKey, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Resolve user input to a raw 32-byte private key. Seed phrases are validated
 * and derived locally; the phrase itself is never returned or transmitted.
 */
export async function resolveImportKey(value: string): Promise<Hex | null> {
  const trimmed = value.trim();
  if (isValidPrivateKey(trimmed)) return trimmed as Hex;
  if (await isValidSeedPhrase(trimmed)) return derivePrivateKeyFromSeedPhrase(trimmed);
  return null;
}
