import { describe, expect, it } from 'vitest';
import { AppError } from './errors';
import {
  assertPriceProtection,
  createPriceProtection,
  evaluatePriceProtection,
  lockPriceProtection,
} from './protection';

describe('price protection', () => {
  it('auto-locks the baseline unit price and enforces quantity totals', () => {
    const protection = lockPriceProtection(500n);

    expect(evaluatePriceProtection({ protection, quantity: 2, unitPriceWei: 500n }).allowed).toBe(
      true,
    );

    const raisedUnit = evaluatePriceProtection({ protection, quantity: 2, unitPriceWei: 501n });
    expect(raisedUnit.allowed).toBe(false);
    expect(raisedUnit.breach).toBe('unit');
    expect(raisedUnit.oldUnitWei).toBe(500n);

    const raisedActual = evaluatePriceProtection({
      protection,
      quantity: 2,
      unitPriceWei: 500n,
      actualValueWei: 1001n,
    });
    expect(raisedActual.allowed).toBe(false);
    expect(raisedActual.breach).toBe('total');
  });

  it('supports max-unit and max-total caps', () => {
    const maxUnit = createPriceProtection('max-unit', { maxUnitWei: 600n });
    expect(
      evaluatePriceProtection({ protection: maxUnit, quantity: 3, unitPriceWei: 600n }).allowed,
    ).toBe(true);
    expect(
      evaluatePriceProtection({ protection: maxUnit, quantity: 3, unitPriceWei: 601n }).allowed,
    ).toBe(false);

    const maxTotal = createPriceProtection('max-total', { maxTotalWei: 1_800n });
    expect(
      evaluatePriceProtection({ protection: maxTotal, quantity: 3, unitPriceWei: 600n }).allowed,
    ).toBe(true);
    expect(
      evaluatePriceProtection({ protection: maxTotal, quantity: 3, unitPriceWei: 601n }).allowed,
    ).toBe(false);
  });

  it('allows only zero for free and allows any price for off', () => {
    expect(
      evaluatePriceProtection({ protection: { mode: 'free' }, quantity: 2, unitPriceWei: 0n })
        .allowed,
    ).toBe(true);

    const changed = evaluatePriceProtection({
      protection: { mode: 'free' },
      quantity: 2,
      unitPriceWei: 1n,
      actualValueWei: 2n,
    });
    expect(changed.allowed).toBe(false);
    expect(changed.breach).toBe('free');

    expect(
      evaluatePriceProtection({ protection: { mode: 'off' }, quantity: 10, unitPriceWei: 999n })
        .allowed,
    ).toBe(true);
  });

  it('rejects the transaction with PRICE_ABOVE_LIMIT and old/new details', () => {
    const protection = lockPriceProtection('100');

    try {
      assertPriceProtection({ protection, quantity: 2, unitPriceWei: '125' });
      throw new Error('Expected assertion to fail');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('PRICE_ABOVE_LIMIT');
      expect((error as AppError).details).toMatchObject({
        oldUnitWei: '100',
        newUnitWei: '125',
        newTotalWei: '250',
        breach: 'unit',
      });
    }
  });

  it('validates quantities and configuration values', () => {
    expect(() =>
      evaluatePriceProtection({ protection: { mode: 'off' }, quantity: 0, unitPriceWei: 0n }),
    ).toThrow(/positive integer/);
    expect(() => createPriceProtection('auto')).toThrow(/baseline unit price/);
    expect(() => createPriceProtection('max-unit', { maxUnitWei: -1n })).toThrow(
      /non-negative integer/,
    );
  });
});
