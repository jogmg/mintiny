import { z } from 'zod';

export const eligibilityCheckSchema = z.object({
  stageId: z.string().trim().min(1).max(200).optional(),
  wallets: z
    .array(z.string().regex(/^0x[0-9a-fA-F]{40}$/i, 'Enter a valid wallet address'))
    .min(1)
    .max(50)
    .optional(),
});

export const eligibilityDropParamsSchema = z.object({
  dropId: z.string().trim().min(1).max(200),
});

export type EligibilityCheckInput = z.infer<typeof eligibilityCheckSchema>;
