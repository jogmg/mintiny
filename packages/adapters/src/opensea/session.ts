export const OPENSEA_SIWE_DOMAIN = 'opensea.io';
export const OPENSEA_SIWE_URI = 'https://opensea.io';
export const OPENSEA_SIWE_CHAIN_ID = '1';
export const OPENSEA_SIWE_STATEMENT =
  'Click to sign in and accept the Platform Terms of Service (https://opensea.io/tos) and Privacy Policy (https://opensea.io/privacy).';

/** The exact body OpenSea expects from `POST /auth/siwe/verify`. */
export interface OpenSeaSiweMessage {
  domain: string;
  address: string;
  statement: string;
  uri: string;
  version: string;
  chainId: string;
  nonce: string;
  issuedAt: string;
  accountType: 'Ethereum';
}

export interface OpenSeaSiweChallenge {
  nonce: string;
  issuedAt: string;
  message: OpenSeaSiweMessage;
  /** EIP-4361 text committed to by the wallet signature. */
  text: string;
}

/**
 * OpenSea's SIWE text is the standard EIP-4361 layout. The `accountType`
 * field is only sent in the verify request body, not in the signed text.
 */
export function formatOpenSeaSiweText(message: OpenSeaSiweMessage): string {
  return [
    `${message.domain} wants you to sign in with your Ethereum account:`,
    message.address,
    '',
    message.statement,
    '',
    `URI: ${message.uri}`,
    `Version: ${message.version}`,
    `Chain ID: ${message.chainId}`,
    `Nonce: ${message.nonce}`,
    `Issued At: ${message.issuedAt}`,
  ].join('\n');
}

export function buildOpenSeaSiweChallenge(
  address: string,
  nonce: string,
  issuedAt: string = new Date().toISOString(),
): OpenSeaSiweChallenge {
  const message: OpenSeaSiweMessage = {
    domain: OPENSEA_SIWE_DOMAIN,
    address,
    statement: OPENSEA_SIWE_STATEMENT,
    uri: OPENSEA_SIWE_URI,
    version: '1',
    chainId: OPENSEA_SIWE_CHAIN_ID,
    nonce,
    issuedAt,
    accountType: 'Ethereum',
  };
  return { nonce, issuedAt, message, text: formatOpenSeaSiweText(message) };
}

export interface OpenSeaCookieJar {
  [name: string]: string;
}

/** Parse `Set-Cookie` headers into a simple name=value jar. */
export function mergeSetCookies(jar: OpenSeaCookieJar, setCookies: string[]): OpenSeaCookieJar {
  const next = { ...jar };
  for (const raw of setCookies) {
    const pair = raw.split(';', 1)[0]?.trim();
    if (!pair) continue;
    const index = pair.indexOf('=');
    if (index <= 0) continue;
    const name = pair.slice(0, index).trim();
    const value = pair.slice(index + 1).trim();
    if (!name) continue;
    // An empty value is an explicit expiry in the Set-Cookie grammar.
    if (value === '') delete next[name];
    else next[name] = value;
  }
  return next;
}

export function toCookieHeader(jar: OpenSeaCookieJar): string {
  return Object.entries(jar)
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
}

export interface OpenSeaUserPayload {
  userId?: string;
  address?: string;
  wallet?: {
    address?: string;
    chainArchitecture?: string;
    chainId?: string;
  };
}

export interface OpenSeaScopedToken {
  id: string;
  label?: string;
  scopes: string[];
  createdAt?: string;
  expiresAt?: string;
  token: string;
}

export interface OpenSeaAccessToken {
  accessToken: string;
  tokenType?: string;
  expiresIn?: number;
  scope?: string;
  tokenScopes?: string[];
}

export interface OpenSeaStageEligibility {
  stage_uuid: string;
  is_eligible: boolean;
  max_total_mintable_by_wallet?: string | null;
  max_total_mintable_by_wallet_per_token?: string | null;
  mints_remaining?: string | null;
  price?: string | null;
}

export interface OpenSeaDropEligibility {
  stages: OpenSeaStageEligibility[];
}

export interface OpenSeaEligibilityResolution {
  found: boolean;
  eligible: boolean;
  stageUuid: string;
  priceWei?: string;
  maxMintable?: number;
  mintsRemaining?: number;
  reason: string;
}

export class OpenSeaAuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly entitlement: boolean = false,
  ) {
    super(message);
    this.name = 'OpenSeaAuthError';
  }
}

export interface OpenSeaSessionClientOptions {
  apiUrl: string;
  apiKey?: string;
  fetch?: typeof globalThis.fetch;
  userAgent?: string;
  /**
   * OpenSea provisions scope entitlements for a freshly signed-in wallet
   * asynchronously, so the first PAT request can be rejected with
   * "Requested scopes exceed account entitlement" even when the wallet is
   * entitled. Retry that specific rejection with a short backoff.
   */
  retryDelayMs?: number;
}

const MAX_SCOPED_TOKEN_ATTEMPTS = 3;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface AuthErrorBody {
  error?: { message?: string; status?: string; code?: number | string };
  errors?: string[];
}

function authErrorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const value = body as AuthErrorBody;
    if (value.error?.message) return value.error.message;
    if (Array.isArray(value.errors) && value.errors.length > 0) return value.errors.join('; ');
  }
  return fallback;
}

function isEntitlementMessage(message: string): boolean {
  return /exceed account entitlement|not entitled|entitlement/i.test(message);
}

/**
 * Thin OpenSea auth client. It deliberately exposes the cookie jar so the API
 * can encrypt the session at rest instead of keeping credentials in memory.
 */
export class OpenSeaSessionClient {
  private readonly apiUrl: string;
  private readonly apiKey?: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly userAgent: string;
  private readonly retryDelayMs: number;

  constructor(options: OpenSeaSessionClientOptions) {
    this.apiUrl = options.apiUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.userAgent = options.userAgent ?? 'Mintiny/0.1';
    this.retryDelayMs = options.retryDelayMs ?? 750;
  }

  async requestNonce(): Promise<{ nonce: string; cookies: OpenSeaCookieJar }> {
    const response = await this.fetchImpl(`${this.apiUrl}/auth/siwe/nonce`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }, false),
      body: '{}',
    });
    const body = await this.json(response);
    if (!response.ok) {
      throw new OpenSeaAuthError(
        authErrorMessage(body, `OpenSea nonce request failed with status ${response.status}`),
        response.status,
        'OPENSEA_AUTH_FAILED',
      );
    }
    const nonce = (body as { nonce?: string } | null)?.nonce;
    if (!nonce) {
      throw new OpenSeaAuthError(
        'OpenSea did not return a SIWE nonce',
        response.status,
        'OPENSEA_AUTH_FAILED',
      );
    }
    return { nonce, cookies: mergeSetCookies({}, response.headers.getSetCookie()) };
  }

  async verify(input: {
    message: OpenSeaSiweMessage;
    signature: string;
    cookies?: OpenSeaCookieJar;
  }): Promise<{ user: OpenSeaUserPayload | null; cookies: OpenSeaCookieJar }> {
    const response = await this.fetchImpl(`${this.apiUrl}/auth/siwe/verify`, {
      method: 'POST',
      headers: this.headers(
        {
          'content-type': 'application/json',
          ...(input.cookies ? { cookie: toCookieHeader(input.cookies) } : {}),
        },
        false,
      ),
      body: JSON.stringify({
        message: input.message,
        signature: input.signature,
        chainArch: 'EVM',
      }),
    });
    const body = await this.json(response);
    if (!response.ok) {
      throw new OpenSeaAuthError(
        authErrorMessage(body, `OpenSea sign-in failed with status ${response.status}`),
        response.status,
        'OPENSEA_AUTH_FAILED',
      );
    }
    const cookies = mergeSetCookies(input.cookies ?? {}, response.headers.getSetCookie());
    const user = (body as { user?: OpenSeaUserPayload } | null)?.user ?? null;
    return { user, cookies };
  }

  async createScopedToken(input: {
    cookies: OpenSeaCookieJar;
    scopes?: string[];
    label?: string;
    expiresInDays?: number;
  }): Promise<OpenSeaScopedToken> {
    const body = JSON.stringify({
      label: input.label ?? 'mintiny-eligibility',
      scopes: input.scopes ?? ['read:eligibility'],
      expiresInDays: input.expiresInDays ?? 30,
    });

    let response: Response | undefined;
    let payload: unknown;
    for (let attempt = 1; attempt <= MAX_SCOPED_TOKEN_ATTEMPTS; attempt += 1) {
      response = await this.fetchImpl(`${this.apiUrl}/auth/tokens`, {
        method: 'POST',
        headers: this.headers(
          {
            'content-type': 'application/json',
            cookie: toCookieHeader(input.cookies),
          },
          false,
        ),
        body,
      });
      payload = await this.json(response);

      if (response.ok) break;

      const message = authErrorMessage(
        payload,
        `OpenSea token creation failed with status ${response.status}`,
      );
      const entitlement = response.status === 400 && isEntitlementMessage(message);
      const canRetry = entitlement && attempt < MAX_SCOPED_TOKEN_ATTEMPTS;
      if (!canRetry) {
        throw new OpenSeaAuthError(
          entitlement
            ? 'This OpenSea account is not entitled to read drop eligibility. Verify with an OpenSea account that can use drop eligibility, then try again.'
            : message,
          response.status,
          entitlement ? 'OPENSEA_ENTITLEMENT_REQUIRED' : 'OPENSEA_AUTH_FAILED',
          entitlement,
        );
      }

      // New OpenSea accounts can need a moment before `read:eligibility`
      // becomes available, so back off briefly and retry the same session.
      await delay(this.retryDelayMs * attempt);
    }

    if (!response?.ok) {
      throw new OpenSeaAuthError(
        'OpenSea token creation failed',
        response?.status ?? 0,
        'OPENSEA_AUTH_FAILED',
      );
    }

    const token = payload as OpenSeaScopedToken | null;
    if (!token?.token) {
      throw new OpenSeaAuthError(
        'OpenSea did not return a scoped token',
        response.status,
        'OPENSEA_AUTH_FAILED',
      );
    }
    return token;
  }

  async exchangeScopedToken(subjectToken: string): Promise<OpenSeaAccessToken> {
    const response = await this.fetchImpl(`${this.apiUrl}/auth/tokens/exchange`, {
      method: 'POST',
      headers: this.headers({ 'content-type': 'application/json' }, false),
      body: JSON.stringify({ subjectToken, subjectTokenType: 'ACCESS_TOKEN' }),
    });
    const body = await this.json(response);
    if (!response.ok) {
      throw new OpenSeaAuthError(
        authErrorMessage(body, `OpenSea token exchange failed with status ${response.status}`),
        response.status,
        'OPENSEA_AUTH_FAILED',
      );
    }
    const token = body as OpenSeaAccessToken | null;
    if (!token?.accessToken) {
      throw new OpenSeaAuthError(
        'OpenSea did not return an access token',
        response.status,
        'OPENSEA_AUTH_FAILED',
      );
    }
    return token;
  }

  async getDropEligibility(slug: string, accessToken: string): Promise<OpenSeaDropEligibility> {
    if (!this.apiKey) {
      throw new OpenSeaAuthError(
        'OPENSEA_API_KEY is not configured for eligibility checks',
        0,
        'DEPENDENCY_UNAVAILABLE',
      );
    }
    const response = await this.fetchImpl(
      `${this.apiUrl}/drops/${encodeURIComponent(slug)}/eligibility`,
      {
        headers: this.headers({ authorization: `Bearer ${accessToken}` }),
      },
    );
    const body = await this.json(response);
    if (!response.ok) {
      throw new OpenSeaAuthError(
        authErrorMessage(body, `OpenSea eligibility request failed with status ${response.status}`),
        response.status,
        response.status === 401 ? 'OPENSEA_SESSION_EXPIRED' : 'OPENSEA_AUTH_FAILED',
      );
    }
    const payload = body as OpenSeaDropEligibility | null;
    if (!payload || !Array.isArray(payload.stages)) {
      throw new OpenSeaAuthError(
        'OpenSea returned an unexpected eligibility payload',
        response.status,
        'OPENSEA_AUTH_FAILED',
      );
    }
    return payload;
  }

  private headers(extra: Record<string, string>, includeApiKey = true): Record<string, string> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      'user-agent': this.userAgent,
      ...extra,
    };
    if (includeApiKey && this.apiKey) headers['x-api-key'] = this.apiKey;
    return headers;
  }

  private async json(response: Response): Promise<unknown> {
    return response.json().catch(() => null);
  }
}

function safeCount(value: string | null | undefined): number | undefined {
  if (typeof value !== 'string' || value.length === 0) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

/**
 * Map the authenticated OpenSea response onto one of our persisted stages.
 * `mints_remaining` is the most useful display cap because it accounts for
 * mints already performed by the wallet.
 */
export function resolveOpenSeaStageEligibility(
  payload: OpenSeaDropEligibility,
  stageUuid: string,
  fallbackPriceWei = '0',
): OpenSeaEligibilityResolution {
  const stage = payload.stages.find((item) => item.stage_uuid === stageUuid);
  if (!stage) {
    return {
      found: false,
      eligible: false,
      stageUuid,
      reason: 'OpenSea did not return a result for this stage',
    };
  }

  const mintsRemaining = safeCount(stage.mints_remaining);
  const maxMintable = mintsRemaining ?? safeCount(stage.max_total_mintable_by_wallet);
  const priceWei =
    typeof stage.price === 'string' && /^\d+$/.test(stage.price) ? stage.price : fallbackPriceWei;

  if (stage.is_eligible) {
    return {
      found: true,
      eligible: true,
      stageUuid,
      priceWei,
      ...(maxMintable !== undefined ? { maxMintable } : {}),
      ...(mintsRemaining !== undefined ? { mintsRemaining } : {}),
      reason:
        mintsRemaining === 0
          ? 'OpenSea reports this wallet is eligible, but the mint limit is already used up'
          : 'OpenSea reports this wallet is eligible for this stage',
    };
  }

  return {
    found: true,
    eligible: false,
    stageUuid,
    priceWei,
    reason: 'OpenSea reports this wallet is not eligible for this stage',
  };
}
