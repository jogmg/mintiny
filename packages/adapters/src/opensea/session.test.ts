import { describe, expect, it, vi } from 'vitest';
import {
  OpenSeaSessionClient,
  buildOpenSeaSiweChallenge,
  formatOpenSeaSiweText,
  mergeSetCookies,
  resolveOpenSeaStageEligibility,
  toCookieHeader,
} from './session';

const WALLET = '0x1111111111111111111111111111111111111111';
const BASE = 'https://api.opensea.io/api/v2';

function response(body: unknown, init: { status?: number; cookies?: string[] } = {}) {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const cookie of init.cookies ?? []) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(body), { status: init.status ?? 200, headers });
}

function client(fetchImpl: typeof globalThis.fetch, apiKey = 'test-key') {
  return new OpenSeaSessionClient({ apiUrl: BASE, apiKey, fetch: fetchImpl, retryDelayMs: 0 });
}

function entitlementResponse() {
  return response(
    {
      error: {
        message: 'Requested scopes exceed account entitlement',
        status: 'BAD_REQUEST',
        code: 400,
      },
    },
    { status: 400 },
  );
}

describe('OpenSea SIWE message', () => {
  it('formats the exact opensea.io EIP-4361 text', () => {
    const challenge = buildOpenSeaSiweChallenge(WALLET, 'nonce-123', '2026-12-07T12:00:00.000Z');

    expect(challenge.text).toBe(
      [
        'opensea.io wants you to sign in with your Ethereum account:',
        WALLET,
        '',
        'Click to sign in and accept the Platform Terms of Service (https://opensea.io/tos) and Privacy Policy (https://opensea.io/privacy).',
        '',
        'URI: https://opensea.io',
        'Version: 1',
        'Chain ID: 1',
        'Nonce: nonce-123',
        'Issued At: 2026-12-07T12:00:00.000Z',
      ].join('\n'),
    );
    expect(formatOpenSeaSiweText(challenge.message)).toBe(challenge.text);
    expect(challenge.message.accountType).toBe('Ethereum');
  });

  it('keeps the signed text free of the accountType field', () => {
    const challenge = buildOpenSeaSiweChallenge(WALLET, 'nonce-123');
    expect(challenge.text).not.toContain('accountType');
  });
});

describe('OpenSea cookie jar', () => {
  it('captures set-cookie pairs and clears explicit expiries', () => {
    const jar = mergeSetCookies({}, ['access_token=abc; Path=/', 'refresh_token=def; HttpOnly']);
    expect(jar).toEqual({ access_token: 'abc', refresh_token: 'def' });
    expect(toCookieHeader(jar)).toBe('access_token=abc; refresh_token=def');
    expect(mergeSetCookies(jar, ['access_token=; Max-Age=0'])).toEqual({ refresh_token: 'def' });
  });
});

describe('OpenSeaSessionClient', () => {
  it('requests a nonce and captures the Cloudflare cookie', async () => {
    const fetch = vi.fn(async () =>
      response({ nonce: 'n-1' }, { cookies: ['__cf_bm=cf; Path=/'] }),
    );

    const result = await client(fetch as unknown as typeof globalThis.fetch).requestNonce();

    expect(result.nonce).toBe('n-1');
    expect(result.cookies.__cf_bm).toBe('cf');
    expect(fetch).toHaveBeenCalledWith(
      `${BASE}/auth/siwe/nonce`,
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('sends the exact verify body with accountType and chainArch', async () => {
    const fetch = vi.fn(async () =>
      response(
        { user: { address: WALLET, wallet: { address: WALLET } } },
        { cookies: ['access_token=session; Path=/', 'refresh_token=refresh; Path=/'] },
      ),
    );
    const challenge = buildOpenSeaSiweChallenge(WALLET, 'n-1', '2026-12-07T12:00:00.000Z');

    const result = await client(fetch as unknown as typeof globalThis.fetch).verify({
      message: challenge.message,
      signature: '0xsig',
      cookies: { __cf_bm: 'cf' },
    });

    expect(result.cookies).toEqual({
      __cf_bm: 'cf',
      access_token: 'session',
      refresh_token: 'refresh',
    });

    const [, init] = fetch.mock.calls[0]!;
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({
      message: challenge.message,
      signature: '0xsig',
      chainArch: 'EVM',
    });
    expect(body.message.accountType).toBe('Ethereum');
    expect((init?.headers as Record<string, string>).cookie).toContain('__cf_bm=cf');
  });

  it('retries the transient scope entitlement rejection', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(entitlementResponse())
      .mockResolvedValueOnce(
        response({
          id: 'pat-1',
          scopes: ['read:eligibility'],
          token: 'opaque-pat',
          expiresAt: '2027-01-06T12:00:00Z',
        }),
      );

    const pat = await client(fetch as unknown as typeof globalThis.fetch).createScopedToken({
      cookies: { access_token: 'session' },
    });

    expect(pat.token).toBe('opaque-pat');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('turns a persistent scope entitlement rejection into a clear error', async () => {
    const fetch = vi.fn(async () => entitlementResponse());

    await expect(
      client(fetch as unknown as typeof globalThis.fetch).createScopedToken({
        cookies: { access_token: 'session' },
      }),
    ).rejects.toMatchObject({
      name: 'OpenSeaAuthError',
      entitlement: true,
      code: 'OPENSEA_ENTITLEMENT_REQUIRED',
    });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('creates and exchanges a scoped token', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        response({
          id: 'pat-1',
          scopes: ['read:eligibility'],
          token: 'opaque-pat',
          expiresAt: '2027-01-06T12:00:00Z',
        }),
      )
      .mockResolvedValueOnce(
        response({ accessToken: 'jwt', expiresIn: 43200, tokenType: 'Bearer' }),
      );

    const instance = client(fetch as unknown as typeof globalThis.fetch);
    const pat = await instance.createScopedToken({ cookies: { access_token: 'session' } });
    const access = await instance.exchangeScopedToken(pat.token);

    expect(pat.token).toBe('opaque-pat');
    expect(access.accessToken).toBe('jwt');
    const [, exchangeInit] = fetch.mock.calls[1]!;
    expect(JSON.parse(String(exchangeInit?.body))).toEqual({
      subjectToken: 'opaque-pat',
      subjectTokenType: 'ACCESS_TOKEN',
    });
  });

  it('calls the authenticated eligibility endpoint with both credentials', async () => {
    const fetch = vi.fn(async () =>
      response({ stages: [{ stage_uuid: 'stage-1', is_eligible: true }] }),
    );

    const payload = await client(fetch as unknown as typeof globalThis.fetch).getDropEligibility(
      'a-drop',
      'jwt',
    );

    expect(payload.stages).toHaveLength(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(`${BASE}/drops/a-drop/eligibility`);
    const headers = init?.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer jwt');
    expect(headers['x-api-key']).toBe('test-key');
  });

  it('maps 401 from eligibility to a session-expired error', async () => {
    const fetch = vi.fn(async () =>
      response({ errors: ['Invalid or expired token'] }, { status: 401 }),
    );

    await expect(
      client(fetch as unknown as typeof globalThis.fetch).getDropEligibility('a-drop', 'jwt'),
    ).rejects.toMatchObject({ code: 'OPENSEA_SESSION_EXPIRED', status: 401 });
  });
});

describe('OpenSea eligibility mapping', () => {
  it('reports an eligible stage with remaining mints and price', () => {
    const resolution = resolveOpenSeaStageEligibility(
      {
        stages: [
          {
            stage_uuid: 'stage-1',
            is_eligible: true,
            mints_remaining: '2',
            max_total_mintable_by_wallet: '3',
            price: '10000000000000000',
          },
        ],
      },
      'stage-1',
      '1',
    );

    expect(resolution).toMatchObject({
      found: true,
      eligible: true,
      maxMintable: 2,
      mintsRemaining: 2,
      priceWei: '10000000000000000',
    });
  });

  it('keeps an eligible but exhausted stage distinct from ineligible', () => {
    const resolution = resolveOpenSeaStageEligibility(
      {
        stages: [
          {
            stage_uuid: 'stage-1',
            is_eligible: true,
            mints_remaining: '0',
            price: '1',
          },
        ],
      },
      'stage-1',
    );

    expect(resolution.eligible).toBe(true);
    expect(resolution.maxMintable).toBe(0);
    expect(resolution.reason).toContain('already used up');
  });

  it('reports ineligible and missing stages clearly', () => {
    expect(
      resolveOpenSeaStageEligibility(
        { stages: [{ stage_uuid: 'stage-1', is_eligible: false }] },
        'stage-1',
      ),
    ).toMatchObject({ found: true, eligible: false });
    expect(resolveOpenSeaStageEligibility({ stages: [] }, 'missing')).toMatchObject({
      found: false,
      eligible: false,
    });
  });
});
