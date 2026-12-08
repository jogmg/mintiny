import { AppError } from './errors';

export type PriceProtectionMode = 'auto' | 'max-unit' | 'max-total' | 'free' | 'off';
export type WeiValue = bigint | string | number;

export type PriceProtection =
  | { mode: 'auto'; baselineUnitWei: string }
  | { mode: 'max-unit'; maxUnitWei: string }
  | { mode: 'max-total'; maxTotalWei: string }
  | { mode: 'free' }
  | { mode: 'off' };

export interface EvaluatePriceProtectionArgs {
  protection: PriceProtection;
  quantity: number;
  unitPriceWei: WeiValue;
  /** Optional transaction value from a fully built mint. */
  actualValueWei?: WeiValue;
}

export interface PriceProtectionResult {
  allowed: boolean;
  protectionMode: PriceProtectionMode;
  oldUnitWei?: bigint;
  newUnitWei: bigint;
  newTotalWei: bigint;
  actualTotalWei: bigint;
  breach?: 'unit' | 'total' | 'free';
  reason?: string;
}

export function createPriceProtection(
  mode: PriceProtectionMode,
  options: {
    baselineUnitWei?: WeiValue;
    maxUnitWei?: WeiValue;
    maxTotalWei?: WeiValue;
  } = {},
): PriceProtection {
  switch (mode) {
    case 'auto': {
      if (options.baselineUnitWei === undefined) {
        throw AppError.validation('Auto price protection requires a baseline unit price.');
      }
      return { mode, baselineUnitWei: bigintString(options.baselineUnitWei, 'baselineUnitWei') };
    }
    case 'max-unit': {
      if (options.maxUnitWei === undefined) {
        throw AppError.validation('Max-unit price protection requires maxUnitWei.');
      }
      return { mode, maxUnitWei: bigintString(options.maxUnitWei, 'maxUnitWei') };
    }
    case 'max-total': {
      if (options.maxTotalWei === undefined) {
        throw AppError.validation('Max-total price protection requires maxTotalWei.');
      }
      return { mode, maxTotalWei: bigintString(options.maxTotalWei, 'maxTotalWei') };
    }
    case 'free':
      return { mode };
    case 'off':
      return { mode };
  }
}

export function evaluatePriceProtection(args: EvaluatePriceProtectionArgs): PriceProtectionResult {
  if (!Number.isInteger(args.quantity) || args.quantity < 1) {
    throw AppError.validation('Mint quantity must be a positive integer.');
  }

  const unitPriceWei = bigintValue(args.unitPriceWei, 'unitPriceWei');
  const newTotalWei = unitPriceWei * BigInt(args.quantity);
  const actualTotalWei =
    args.actualValueWei === undefined
      ? newTotalWei
      : bigintValue(args.actualValueWei, 'actualValueWei');

  if (args.protection.mode === 'off') {
    return {
      allowed: true,
      protectionMode: 'off',
      newUnitWei: unitPriceWei,
      newTotalWei,
      actualTotalWei,
    };
  }

  if (args.protection.mode === 'free') {
    const allowed = unitPriceWei === 0n && actualTotalWei === 0n;
    return {
      allowed,
      protectionMode: 'free',
      newUnitWei: unitPriceWei,
      newTotalWei,
      actualTotalWei,
      ...(allowed
        ? {}
        : {
            breach: 'free',
            reason: 'The mint is no longer free.',
          }),
    };
  }

  if (args.protection.mode === 'auto') {
    const oldUnitWei = bigintValue(args.protection.baselineUnitWei, 'baselineUnitWei');
    const allowed =
      unitPriceWei <= oldUnitWei && actualTotalWei <= oldUnitWei * BigInt(args.quantity);
    return {
      allowed,
      protectionMode: 'auto',
      oldUnitWei,
      newUnitWei: unitPriceWei,
      newTotalWei,
      actualTotalWei,
      ...(allowed
        ? {}
        : {
            breach: unitPriceWei > oldUnitWei ? 'unit' : 'total',
            reason: 'The mint price exceeds the auto-locked baseline.',
          }),
    };
  }

  if (args.protection.mode === 'max-unit') {
    const maxUnitWei = bigintValue(args.protection.maxUnitWei, 'maxUnitWei');
    const allowed =
      unitPriceWei <= maxUnitWei && actualTotalWei <= maxUnitWei * BigInt(args.quantity);
    return {
      allowed,
      protectionMode: 'max-unit',
      newUnitWei: unitPriceWei,
      newTotalWei,
      actualTotalWei,
      ...(allowed
        ? {}
        : {
            breach: 'unit',
            reason: 'The mint price exceeds the maximum unit price.',
          }),
    };
  }

  const maxTotalWei = bigintValue(args.protection.maxTotalWei, 'maxTotalWei');
  const allowed = actualTotalWei <= maxTotalWei;
  return {
    allowed,
    protectionMode: 'max-total',
    newUnitWei: unitPriceWei,
    newTotalWei,
    actualTotalWei,
    ...(allowed
      ? {}
      : {
          breach: 'total',
          reason: 'The mint price exceeds the maximum total price.',
        }),
  };
}

export function assertPriceProtection(args: EvaluatePriceProtectionArgs): PriceProtectionResult {
  const result = evaluatePriceProtection(args);
  if (result.allowed) return result;

  throw new AppError(
    'PRICE_ABOVE_LIMIT',
    result.reason ?? 'The mint price exceeds your protection limit.',
    {
      details: {
        protectionMode: result.protectionMode,
        oldUnitWei: result.oldUnitWei?.toString(),
        newUnitWei: result.newUnitWei.toString(),
        newTotalWei: result.newTotalWei.toString(),
        actualTotalWei: result.actualTotalWei.toString(),
        breach: result.breach,
      },
    },
  );
}

/** Capture an auto baseline when a quote or scheduled job is created. */
export function lockPriceProtection(unitPriceWei: WeiValue): PriceProtection {
  return createPriceProtection('auto', { baselineUnitWei: unitPriceWei });
}

function bigintString(value: WeiValue, field: string): string {
  return bigintValue(value, field).toString();
}

function bigintValue(value: WeiValue, field: string): bigint {
  let parsed: bigint;
  try {
    parsed = typeof value === 'bigint' ? value : BigInt(value);
  } catch {
    throw AppError.validation(`${field} must be a non-negative integer.`, {
      [field]: String(value),
    });
  }

  if (parsed < 0n) {
    throw AppError.validation(`${field} must be a non-negative integer.`, {
      [field]: parsed.toString(),
    });
  }
  return parsed;
}
