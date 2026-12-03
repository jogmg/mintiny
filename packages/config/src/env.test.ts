import { describe, expect, it } from 'vitest';
import { parseEnv } from './env';
import { apiV1Url, deriveWsUrl, joinUrl } from './urls';

describe('parseEnv', () => {
  it('applies local development defaults', () => {
    const env = parseEnv({
      MONGODB_URI: 'mongodb+srv://user:pass@cluster.example.net/mintiny',
    });
    expect(env.NODE_ENV).toBe('development');
    expect(env.MONGODB_DB).toBe('mintiny');
    expect(env.API_URL).toBe('http://localhost:4000');
    expect(apiV1Url(env)).toBe('http://localhost:4000/v1');
  });

  it('requires a cloud MongoDB connection string', () => {
    expect(() => parseEnv({})).toThrow(/MONGODB_URI/);
    expect(() => parseEnv({ MONGODB_URI: 'not-a-uri' })).toThrow(/MONGODB_URI/);
  });

  it('coerces booleans and integers', () => {
    const env = parseEnv({
      MONGODB_URI: 'mongodb+srv://user:pass@cluster.example.net/mintiny',
      FEATURE_POWER_MODE: 'true',
      METRICS_ENABLED: 'false',
      API_PORT: '4010',
    });
    expect(env.FEATURE_POWER_MODE).toBe(true);
    expect(env.METRICS_ENABLED).toBe(false);
    expect(env.API_PORT).toBe(4010);
  });

  it('rejects an insecure production configuration', () => {
    expect(() =>
      parseEnv({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb+srv://user:pass@cluster.example.net/mintiny',
        COOKIE_SECURE: 'false',
        SIWE_DOMAIN: 'localhost:3000',
      }),
    ).toThrow(/Invalid environment configuration/);
  });

  it('accepts a secure production configuration', () => {
    const env = parseEnv({
      NODE_ENV: 'production',
      MONGODB_URI: 'mongodb+srv://user:pass@cluster.example.net/mintiny',
      COOKIE_SECURE: 'true',
      SIWE_DOMAIN: '8080-machine.instabox.tech',
      SIWE_URI: 'https://8080-machine.instabox.tech',
      PUBLIC_ORIGIN: 'https://8080-machine.instabox.tech',
      API_URL: 'https://8080-machine.instabox.tech/api',
      JWT_SECRET: 'a'.repeat(48),
      JWT_REFRESH_SECRET: 'b'.repeat(48),
      MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
    });
    expect(env.COOKIE_SECURE).toBe(true);
    expect(apiV1Url(env)).toBe('https://8080-machine.instabox.tech/api/v1');
  });
});

describe('URL helpers', () => {
  it('joins paths without duplicate separators', () => {
    expect(joinUrl('https://host/', '/api/', '/v1/')).toBe('https://host/api/v1');
  });

  it('keeps a bare origin unchanged', () => {
    expect(joinUrl('https://host', '')).toBe('https://host');
  });

  it('derives a WebSocket URL from an https origin', () => {
    expect(deriveWsUrl('https://8080-machine.instabox.tech')).toBe(
      'wss://8080-machine.instabox.tech/ws',
    );
  });

  it('derives a WebSocket URL for local http', () => {
    expect(deriveWsUrl('http://localhost:4000')).toBe('ws://localhost:4000/ws');
  });
});
