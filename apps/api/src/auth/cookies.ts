import type { Response } from 'express';
import type { Env } from '@mintiny/config';
import { durationToMs } from './token.service';

export const ACCESS_COOKIE = 'mintiny_access';
export const REFRESH_COOKIE = 'mintiny_refresh';

export interface CookieTokens {
  accessToken: string;
  refreshToken: string;
}

function baseOptions(env: Env) {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax' as const,
    path: '/',
  };
}

export function setAuthCookies(res: Response, tokens: CookieTokens, env: Env): void {
  res.cookie(ACCESS_COOKIE, tokens.accessToken, {
    ...baseOptions(env),
    maxAge: durationToMs(env.ACCESS_TOKEN_TTL),
  });
  res.cookie(REFRESH_COOKIE, tokens.refreshToken, {
    ...baseOptions(env),
    maxAge: durationToMs(env.REFRESH_TOKEN_TTL),
  });
}

export function clearAuthCookies(res: Response, env: Env): void {
  res.clearCookie(ACCESS_COOKIE, baseOptions(env));
  res.clearCookie(REFRESH_COOKIE, baseOptions(env));
}
