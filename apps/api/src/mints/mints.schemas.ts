import { z } from 'zod';

export const protectionSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('auto') }),
  z.object({ mode: z.literal('max-unit'), maxUnitWei: z.string().regex(/^\d+$/) }),
  z.object({ mode: z.literal('max-total'), maxTotalWei: z.string().regex(/^\d+$/) }),
  z.object({ mode: z.literal('free') }),
  z.object({ mode: z.literal('off') }),
]);

export const createQuoteSchema = z.object({
  target: z
    .object({ input: z.string().trim().min(1).max(2048) })
    .or(z.string().trim().min(1).max(2048))
    .optional(),
  stageId: z.string().trim().min(1).max(200),
  walletId: z.string().trim().min(1).max(200),
  quantity: z.number().int().min(1).max(100),
  protection: protectionSchema.optional(),
  gasPreset: z.enum(['low', 'standard', 'fast', 'aggressive']).optional(),
});

export const quoteParamsSchema = z.object({
  id: z.string().trim().min(1).max(200),
});

export const executeQuotesSchema = z.object({
  quoteIds: z
    .array(z.string().trim().min(1).max(200))
    .min(1)
    .max(50)
    .refine((ids) => new Set(ids).size === ids.length, 'Quote IDs must be unique'),
});

export const submitExternalMintSchema = z.object({
  quoteId: z.string().trim().min(1).max(200),
  txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
});

export type CreateQuoteInput = z.infer<typeof createQuoteSchema>;
export type ExecuteQuotesInput = z.infer<typeof executeQuotesSchema>;
export type SubmitExternalMintInput = z.infer<typeof submitExternalMintSchema>;
