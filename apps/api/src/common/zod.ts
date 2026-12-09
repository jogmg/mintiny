import { AppError } from '@mintiny/core';
import type { ZodType, ZodTypeDef } from 'zod';
import { ZodError } from 'zod';

/**
 * `ZodType`'s third generic is the input side. Schemas with `.default()` or
 * `.superRefine()` have a different input type, so keep it open and let `T`
 * come from the parsed output type.
 */
export function parseInput<T>(schema: ZodType<T, ZodTypeDef, unknown>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;

  throw new AppError('VALIDATION_ERROR', 'The request payload is invalid', {
    details: result.error.flatten() as unknown as Record<string, unknown>,
  });
}

export function isZodError(error: unknown): error is ZodError {
  return error instanceof ZodError;
}
