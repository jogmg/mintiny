import { z } from 'zod';

export const createVaultWalletsSchema = z.object({
  count: z.number().int().min(1).max(10).default(1),
  label: z.string().trim().min(1).max(100).optional(),
  chainScope: z.array(z.string().trim().min(1).max(50)).max(20).default([]),
  burnAfterMint: z.boolean().default(false),
});

export const importVaultWalletSchema = z.object({
  privateKey: z.string().regex(/^0x[0-9a-fA-F]{64}$/, 'Enter a valid 32-byte private key'),
  label: z.string().trim().min(1).max(100).optional(),
  chainScope: z.array(z.string().trim().min(1).max(50)).max(20).default([]),
  burnAfterMint: z.boolean().default(false),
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
export type ImportVaultWalletInput = {
  privateKey: string;
  label?: string;
  chainScope?: string[];
  burnAfterMint?: boolean;
};
export type UpdateWalletInput = z.output<typeof updateWalletSchema>;
export type WalletExportProofInput = z.output<typeof walletExportProofSchema>;
export type WalletExportRevealInput = z.output<typeof walletExportRevealSchema>;
