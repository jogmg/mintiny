import { decryptSecret, encryptSecret } from './envelope';
import { createKmsProvider } from './kms';

export interface SecretCipherOptions {
  provider?: 'local' | 'aws' | 'gcp';
  masterKey?: string;
  keyId?: string;
}

/**
 * Encrypts short secrets (vault keys, platform sessions) with the configured
 * KMS provider. Local mode keeps the AES-256-GCM envelope; cloud modes store a
 * provider-prefixed KMS ciphertext and bind the associated data to it.
 */
export interface SecretCipher {
  encrypt(plaintext: string, associatedData?: string): Promise<string>;
  decrypt(payload: string, associatedData?: string): Promise<string>;
}

export function createSecretCipher(options: SecretCipherOptions): SecretCipher {
  const provider = options.provider ?? 'local';

  if (provider === 'local') {
    return {
      async encrypt(plaintext, associatedData) {
        if (!options.masterKey) {
          throw new Error('MASTER_KEY is required when KMS_PROVIDER=local');
        }
        return encryptSecret(plaintext, options.masterKey, associatedData);
      },
      async decrypt(payload, associatedData) {
        if (!options.masterKey) {
          throw new Error('MASTER_KEY is required when KMS_PROVIDER=local');
        }
        return decryptSecret(payload, options.masterKey, associatedData);
      },
    };
  }

  if (!options.keyId) {
    throw new Error(`KMS_KEY_ID is required when KMS_PROVIDER=${provider}`);
  }

  const kms = createKmsProvider({ provider, keyId: options.keyId });
  const prefix = `${provider}:v1:`;

  return {
    async encrypt(plaintext, associatedData) {
      const result = await kms.encrypt(Buffer.from(plaintext, 'utf8'), associatedData);
      return `${prefix}${result.ciphertext.toString('base64url')}`;
    },
    async decrypt(payload, associatedData) {
      if (!payload.startsWith(prefix)) {
        throw new Error('Encrypted payload does not match the configured KMS provider');
      }
      const ciphertext = Buffer.from(payload.slice(prefix.length), 'base64url');
      return (await kms.decrypt(ciphertext, associatedData)).toString('utf8');
    },
  };
}
