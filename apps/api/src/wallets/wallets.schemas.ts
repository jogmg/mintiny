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
