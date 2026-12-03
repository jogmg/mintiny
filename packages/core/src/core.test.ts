import { describe, expect, it } from 'vitest';
import {
  JOB_STATUSES,
  assertTransition,
  canTransition,
  isTerminal,
  nextStatuses,
} from './jobs/state';
import { AppError, ERROR_CODES } from './errors';

describe('job state machine', () => {
  it('covers every status in the transition table', () => {
    for (const status of JOB_STATUSES) {
      expect(Array.isArray(nextStatuses(status))).toBe(true);
    }
  });

  it('allows the happy path', () => {
    expect(canTransition('queued', 'scheduled')).toBe(true);
    expect(canTransition('scheduled', 'warming')).toBe(true);
    expect(canTransition('warming', 'hot')).toBe(true);
    expect(canTransition('hot', 'firing')).toBe(true);
    expect(canTransition('firing', 'confirming')).toBe(true);
    expect(canTransition('confirming', 'succeeded')).toBe(true);
  });

  it('supports mint-now starting at firing', () => {
    expect(canTransition('queued', 'firing')).toBe(true);
  });

  it('rejects illegal transitions', () => {
    expect(canTransition('succeeded', 'firing')).toBe(false);
    expect(() => assertTransition('cancelled', 'firing')).toThrow(/Illegal job transition/);
  });

  it('marks terminal statuses', () => {
    expect(isTerminal('expired')).toBe(true);
    expect(isTerminal('succeeded')).toBe(true);
    expect(isTerminal('firing')).toBe(false);
  });
});

describe('AppError', () => {
  it('maps codes to HTTP status and retryability', () => {
    const error = new AppError('JOB_NOT_CANCELLABLE', 'Too late to cancel');
    expect(error.httpStatus).toBe(409);
    expect(error.retryable).toBe(false);
    expect(ERROR_CODES.HOST_OFFLINE.httpStatus).toBe(409);
  });
});
