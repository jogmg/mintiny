import { z } from 'zod';

const walletAddressSchema = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/i, 'Enter a valid wallet address');

const openSeaMessageSchema = z.object({
  domain: z.string().min(1).max(200),
  address: walletAddressSchema,
  statement: z.string().min(1).max(2000),
  uri: z.string().min(1).max(500),
  version: z.string().min(1).max(10),
  chainId: z.string().min(1).max(40),
  nonce: z.string().min(1).max(200),
  issuedAt: z.string().min(1).max(80),
  accountType: z.string().min(1).max(40),
});

export const openSeaSessionChallengeSchema = z.object({
  address: walletAddressSchema,
});

export const openSeaSessionVerifySchema = z.object({
  address: walletAddressSchema,
  message: openSeaMessageSchema,
  signature: z.string().trim().min(10).max(4096),
});

/**
 * `GET`/`DELETE /opensea/session` take the connected wallet as an optional
 * query parameter. omitting it falls back to the Mintiny sign-in wallet.
 */
export const openSeaSessionAddressQuerySchema = z.object({
  address: walletAddressSchema.optional(),
});

export type OpenSeaSessionVerifyInput = z.infer<typeof openSeaSessionVerifySchema>;
