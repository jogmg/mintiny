export const ERROR_CODES = {
  VALIDATION_ERROR: { httpStatus: 400, retryable: false },
  UNAUTHORIZED: { httpStatus: 401, retryable: false },
  FORBIDDEN: { httpStatus: 403, retryable: false },
  NOT_FOUND: { httpStatus: 404, retryable: false },
  CONFLICT: { httpStatus: 409, retryable: false },
  RATE_LIMITED: { httpStatus: 429, retryable: true },
  INTERNAL_ERROR: { httpStatus: 500, retryable: true },
  DEPENDENCY_UNAVAILABLE: { httpStatus: 503, retryable: true },

  PARSE_ERROR: { httpStatus: 400, retryable: false },
  RESOLVE_FAILED: { httpStatus: 422, retryable: false },
  UNSUPPORTED_PLATFORM: { httpStatus: 422, retryable: false },

  SIWE_NONCE_INVALID: { httpStatus: 401, retryable: false },
  SIWE_DOMAIN_MISMATCH: { httpStatus: 401, retryable: false },
  SIWE_URI_MISMATCH: { httpStatus: 401, retryable: false },
  SIWE_EXPIRED: { httpStatus: 401, retryable: false },
  SIWE_SIGNATURE_INVALID: { httpStatus: 401, retryable: false },

  OPENSEA_SESSION_REQUIRED: { httpStatus: 401, retryable: false },
  OPENSEA_SESSION_EXPIRED: { httpStatus: 401, retryable: true },
  OPENSEA_ENTITLEMENT_REQUIRED: { httpStatus: 403, retryable: false },
  OPENSEA_AUTH_FAILED: { httpStatus: 422, retryable: false },

  STAGE_NOT_OPEN: { httpStatus: 409, retryable: true },
  STAGE_CLOSED: { httpStatus: 409, retryable: false },
  MINT_SOLD_OUT: { httpStatus: 409, retryable: false },
  WALLET_MINT_LIMIT_REACHED: { httpStatus: 409, retryable: false },
  ALLOWLIST_NOT_ELIGIBLE: { httpStatus: 403, retryable: false },
  PRICE_ABOVE_LIMIT: { httpStatus: 409, retryable: false },
  FEE_ABOVE_LIMIT: { httpStatus: 409, retryable: false },
  SIMULATION_REVERTED: { httpStatus: 409, retryable: false },
  INSUFFICIENT_FUNDS: { httpStatus: 402, retryable: false },
  NONCE_CONFLICT: { httpStatus: 409, retryable: true },
  RPC_TIMEOUT: { httpStatus: 504, retryable: true },

  HOST_OFFLINE: { httpStatus: 409, retryable: true },
  DEADLINE_EXCEEDED: { httpStatus: 409, retryable: false },
  JOB_NOT_CANCELLABLE: { httpStatus: 409, retryable: false },
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface AppErrorOptions {
  details?: Record<string, unknown>;
  cause?: unknown;
  retryable?: boolean;
}

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(code: ErrorCode, message: string, options: AppErrorOptions = {}) {
    super(message, { cause: options.cause });
    this.name = 'AppError';
    this.code = code;
    this.httpStatus = ERROR_CODES[code].httpStatus;
    this.retryable = options.retryable ?? ERROR_CODES[code].retryable;
    this.details = options.details;
  }

  static validation(message: string, details?: Record<string, unknown>): AppError {
    return new AppError('VALIDATION_ERROR', message, { details });
  }
}
