import { z } from 'zod';
import { protectionSchema } from '../mints/mints.schemas';

export const createJobSchema = z
  .object({
    mode: z.enum(['now', 'at', 'open']).default('now'),
    stageId: z.string().trim().min(1).max(200),
    walletIds: z
      .array(z.string().trim().min(1).max(200))
      .min(1)
      .max(50)
      .refine((ids) => new Set(ids).size === ids.length, 'Wallet IDs must be unique'),
    runAt: z.string().datetime({ offset: true }).optional(),
    watchWindowSec: z.number().int().min(60).max(3600).optional(),
    quantity: z.number().int().min(1).max(100).default(1),
    protection: protectionSchema.optional(),
    gasPreset: z.enum(['calm', 'standard', 'fast', 'aggressive']).default('standard'),
    idempotencyKey: z.string().trim().min(8).max(200).optional(),
    /** Reject the job when the creation-time funding check finds a shortfall. */
    requireFunded: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.mode === 'at' && !value.runAt) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['runAt'],
        message: 'A scheduled job requires runAt',
      });
    }
  });

export const jobParamsSchema = z.object({
  id: z.string().trim().min(1).max(200),
});

/** Read-only funding preview: no job is created and no quote is persisted. */
export const assessFundingSchema = z.object({
  stageId: z.string().trim().min(1).max(200),
  walletIds: z
    .array(z.string().trim().min(1).max(200))
    .min(1)
    .max(50)
    .refine((ids) => new Set(ids).size === ids.length, 'Wallet IDs must be unique'),
  quantity: z.number().int().min(1).max(100).default(1),
  protection: protectionSchema.optional(),
  gasPreset: z.enum(['calm', 'standard', 'fast', 'aggressive']).default('standard'),
});

export const listJobsQuerySchema = z.object({
  status: z
    .enum([
      'queued',
      'scheduled',
      'warming',
      'waiting',
      'hot',
      'firing',
      'confirming',
      'succeeded',
      'partial',
      'failed',
      'cancelled',
      'expired',
    ])
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type CreateJobInput = z.infer<typeof createJobSchema>;
export type AssessFundingInput = z.infer<typeof assessFundingSchema>;
export type ListJobsQuery = z.infer<typeof listJobsQuerySchema>;
