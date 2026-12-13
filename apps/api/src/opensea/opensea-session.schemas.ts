import { z } from 'zod';

const openSeaMessageSchema = z.object({
  domain: z.string().min(1).max(200),
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/i, 'Enter a valid wallet address'),
  statement: z.string().min(1).max(2000),
  uri: z.string().min(1).max(500),
  version: z.string().min(1).max(10),
  chainId: z.string().min(1).max(40),
  nonce: z.string().min(1).max(200),
  issuedAt: z.string().min(1).max(80),
  accountType: z.string().min(1).max(40),
});

export const openSeaSessionChallengeSchema = z.object({
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/i, 'Enter a valid wallet address'),
});

export const openSeaSessionVerifySchema = z.object({
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/i, 'Enter a valid wallet address'),
  message: openSeaMessageSchema,
  signature: z.string().trim().min(10).max(4096),
});

export type OpenSeaSessionVerifyInput = z.infer<typeof openSeaSessionVerifySchema>;
