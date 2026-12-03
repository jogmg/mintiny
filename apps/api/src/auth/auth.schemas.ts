import { z } from 'zod';

export const nonceSchema = z.object({
  address: z
    .string()
    .regex(/^0x[a-fA-F0-9]{40}$/, 'A valid EVM address is required'),
});

export const verifySchema = z.object({
  message: z.string().min(20),
  signature: z.string().regex(/^0x[a-fA-F0-9]+$/, 'A valid hex signature is required'),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(20).optional(),
});

export type NonceInput = z.infer<typeof nonceSchema>;
export type VerifyBody = z.infer<typeof verifySchema>;
export type RefreshBody = z.infer<typeof refreshSchema>;
