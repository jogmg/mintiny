import { timingSafeEqual } from 'node:crypto';
import { KMSClient, EncryptCommand, DecryptCommand } from '@aws-sdk/client-kms';
import { KeyManagementServiceClient } from '@google-cloud/kms';

/**
 * GCP KMS has no associated-data parameter, so bind the AAD inside the
 * plaintext with a marker and verify it after decryption. Swapping a
 * ciphertext between wallets then fails the embedded-AAD check.
 */
const AAD_MARKER = Buffer.from('kms-aad:v1:', 'utf8');

export function packKmsPlaintext(plaintext: Buffer, associatedData?: string): Buffer {
  if (!associatedData) return plaintext;
  const aad = Buffer.from(associatedData, 'utf8');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(aad.length, 0);
  return Buffer.concat([AAD_MARKER, length, aad, plaintext]);
}

export function unpackKmsPlaintext(payload: Buffer, associatedData?: string): Buffer {
  if (!payload.subarray(0, AAD_MARKER.length).equals(AAD_MARKER)) {
    if (associatedData) {
      throw new Error('KMS ciphertext is missing its associated-data binding');
    }
    return payload;
  }

  const lengthOffset = AAD_MARKER.length;
  if (payload.length < lengthOffset + 4) throw new Error('Malformed KMS ciphertext');
  const aadLength = payload.readUInt32BE(lengthOffset);
  const aadStart = lengthOffset + 4;
  const aadEnd = aadStart + aadLength;
  if (payload.length < aadEnd) throw new Error('Malformed KMS ciphertext');

  const embedded = payload.subarray(aadStart, aadEnd);
  if (associatedData) {
    const expected = Buffer.from(associatedData, 'utf8');
    if (embedded.length !== expected.length || !timingSafeEqual(embedded, expected)) {
      throw new Error('KMS associated data does not match');
    }
  }
  return payload.subarray(aadEnd);
}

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
      async encrypt(plaintext, associatedData) {
        const [result] = await client.encrypt({
          name: options.keyId,
          plaintext: packKmsPlaintext(plaintext, associatedData),
        });
        if (!result.ciphertext) throw new Error('GCP KMS returned no ciphertext');
        return { ciphertext: Buffer.from(result.ciphertext), keyId: options.keyId! };
      },
      async decrypt(ciphertext, associatedData) {
        const [result] = await client.decrypt({
          name: options.keyId,
          ciphertext,
        });
        if (!result.plaintext) throw new Error('GCP KMS returned no plaintext');
        return unpackKmsPlaintext(Buffer.from(result.plaintext), associatedData);
      },
    };
  }

  throw new Error('Local KMS must use the AES-GCM envelope functions');
}

export type CloudKmsEnvelope = `aws:v1:${string}` | `gcp:v1:${string}`;
