import { AppError } from '@mintiny/core';
import type { ZodType } from 'zod';
import { ZodError } from 'zod';

export function parseInput<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (result.success) return result.data;

  throw new AppError('VALIDATION_ERROR', 'The request payload is invalid', {
    details: result.error.flatten() as unknown as Record<string, unknown>,
  });
}

export function isZodError(error: unknown): error is ZodError {
  return error instanceof ZodError;
}
