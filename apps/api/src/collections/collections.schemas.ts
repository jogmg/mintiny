import { z } from 'zod';

export const resolveSchema = z.object({
  input: z.string().trim().min(1, 'Enter a collection link or contract address').max(2048),
  quantity: z.number().int().min(1).max(100).optional(),
  refresh: z.boolean().optional(),
});

export type ResolveInput = z.infer<typeof resolveSchema>;

export const collectionParamsSchema = z.object({
  chain: z.string().min(1),
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'Enter a valid contract address'),
});

export type CollectionParams = z.infer<typeof collectionParamsSchema>;
