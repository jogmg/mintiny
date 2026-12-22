import { describe, expect, it } from 'vitest';
import { formatErrorMessage } from './errors';

describe('formatErrorMessage', () => {
  it('returns the fallback for non-errors', () => {
    expect(formatErrorMessage(null, 'Fallback')).toBe('Fallback');
    expect(formatErrorMessage('nope', 'Fallback')).toBe('Fallback');
  });

  it('keeps ordinary error messages', () => {
    expect(formatErrorMessage(new Error('RPC unavailable'), 'Fallback')).toBe('RPC unavailable');
  });

  it('collapses viem user rejection errors to a single sentence', () => {
    const cause = new Error(
      'User rejected the request. Details: User rejected the request. Version: viem@2.58.8',
    );
    expect(formatErrorMessage(cause)).toBe('User rejected the request.');
  });

  it('uses the concise shortMessage when viem provides one', () => {
    const cause = Object.assign(
      new Error(
        'User rejected the request.\n\nDetails: User rejected the request.\nVersion: viem@2.58.8',
      ),
      { shortMessage: 'User rejected the request.' },
    );
    expect(formatErrorMessage(cause)).toBe('User rejected the request.');
  });

  it('strips a Details footer when no shortMessage is present', () => {
    const cause = new Error('Transaction failed. Details: nonce too low. Version: viem@2.58.8');
    expect(formatErrorMessage(cause)).toBe('Transaction failed.');
  });

  it('falls back for an empty error message', () => {
    expect(formatErrorMessage(new Error(''), 'Fallback')).toBe('Fallback');
  });
});
