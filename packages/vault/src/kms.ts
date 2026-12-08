import { KMSClient, EncryptCommand, DecryptCommand } from '@aws-sdk/client-kms';
import { KeyManagementServiceClient } from '@google-cloud/kms';

export interface KmsProvider {
  encrypt(
    plaintext: Buffer,
    associatedData?: string,
  ): Promise<{ ciphertext: Buffer; keyId: string }>;
  decrypt(ciphertext: Buffer, associatedData?: string): Promise<Buffer>;
}

export interface KmsProviderOptions {
  provider: 'local' | 'aws' | 'gcp';
  keyId?: string;
}

export function createKmsProvider(options: KmsProviderOptions): KmsProvider {
  if (options.provider === 'aws') {
    if (!options.keyId) throw new Error('KMS_KEY_ID is required when KMS_PROVIDER=aws');
    const client = new KMSClient({});
    return {
      keyId: options.keyId,
      async encrypt(plaintext, associatedData) {
        const result = await client.send(
          new EncryptCommand({
            KeyId: options.keyId,
            Plaintext: plaintext,
            ...(associatedData ? { EncryptionContext: { associatedData } } : {}),
          }),
        );
        if (!result.CiphertextBlob) throw new Error('AWS KMS returned no ciphertext');
        return { ciphertext: Buffer.from(result.CiphertextBlob), keyId: options.keyId! };
      },
      async decrypt(ciphertext, associatedData) {
        const result = await client.send(
          new DecryptCommand({
            KeyId: options.keyId,
            CiphertextBlob: ciphertext,
            ...(associatedData ? { EncryptionContext: { associatedData } } : {}),
          }),
        );
        if (!result.Plaintext) throw new Error('AWS KMS returned no plaintext');
        return Buffer.from(result.Plaintext);
      },
    } as KmsProvider;
  }

  if (options.provider === 'gcp') {
    if (!options.keyId) throw new Error('KMS_KEY_ID is required when KMS_PROVIDER=gcp');
    const client = new KeyManagementServiceClient();
    return {
      async encrypt(plaintext, _associatedData) {
        const [result] = await client.encrypt({
          name: options.keyId,
          plaintext,
        });
        if (!result.ciphertext) throw new Error('GCP KMS returned no ciphertext');
        return { ciphertext: Buffer.from(result.ciphertext), keyId: options.keyId! };
      },
      async decrypt(ciphertext, _associatedData) {
        const [result] = await client.decrypt({
          name: options.keyId,
          ciphertext,
        });
        if (!result.plaintext) throw new Error('GCP KMS returned no plaintext');
        return Buffer.from(result.plaintext);
      },
    };
  }

  throw new Error('Local KMS must use the AES-GCM envelope functions');
}

export type CloudKmsEnvelope = `aws:v1:${string}` | `gcp:v1:${string}`;
