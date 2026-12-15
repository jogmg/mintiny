import { z } from 'zod';

export const createVaultWalletsSchema = z.object({
  count: z.number().int().min(1).max(10).default(1),
  label: z.string().trim().min(1).max(100).optional(),
  chainScope: z.array(z.string().trim().min(1).max(50)).max(20).default([]),
  burnAfterMint: z.boolean().default(false),
});

export const importIntentSchema = z.object({});

const importPublicKeySchema = z.object({
  kty: z.literal('EC'),
  crv: z.literal('P-256'),
  x: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'A valid P-256 x coordinate is required'),
  y: z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'A valid P-256 y coordinate is required'),
});

export const importVaultWalletSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{32,200}$/, 'Enter a valid import token'),
  envelope: z.object({
    epk: importPublicKeySchema,
    iv: z.string().regex(/^[A-Za-z0-9_-]{16}$/, 'A valid AES-GCM nonce is required'),
    ciphertext: z.string().regex(/^[A-Za-z0-9_-]{64,200}$/, 'A valid encrypted key is required'),
  }),
  label: z.string().trim().min(1).max(100).optional(),
  chainScope: z.array(z.string().trim().min(1).max(50)).max(20).default([]),
  burnAfterMint: z.boolean().default(false),
  /**
   * Imported burn-after-mint keys default to temporary storage: the vault
   * keeps them for 24 hours after the last completed job. Set false to delete
   * the wallet immediately on the next confirmed mint.
   */
  ephemeral: z.boolean().optional(),
});

export const walletParamsSchema = z.object({
  id: z.string().trim().min(1).max(200),
});

export const walletExportProofSchema = z.object({
  message: z.string().min(20),
  signature: z.string().regex(/^0x[a-fA-F0-9]+$/, 'A valid hex signature is required'),
});

export const walletExportRevealSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{32,200}$/, 'Enter a valid one-time export token'),
});

export const updateWalletSchema = z
  .object({
    label: z.string().trim().min(1).max(100).nullable().optional(),
    chainScope: z.array(z.string().trim().min(1).max(50)).max(20).optional(),
    burnAfterMint: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, 'Supply at least one wallet update');

export type CreateVaultWalletsInput = {
  count?: number;
  label?: string;
  chainScope?: string[];
  burnAfterMint?: boolean;
};
export type ImportVaultWalletInput = z.output<typeof importVaultWalletSchema>;
export type UpdateWalletInput = z.output<typeof updateWalletSchema>;
export type WalletExportProofInput = z.output<typeof walletExportProofSchema>;
export type WalletExportRevealInput = z.output<typeof walletExportRevealSchema>;
