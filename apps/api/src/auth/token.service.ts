import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { Env } from '@mintiny/config';
import jwt, { type SignOptions } from 'jsonwebtoken';
import { ENV } from '../config/env';
import type { AccessPayload, RefreshPayload } from './auth.types';

const ISSUER = 'mintiny';
const AUDIENCE = 'mintiny';

function expiresIn(value: string): SignOptions['expiresIn'] {
  return value as unknown as SignOptions['expiresIn'];
}

@Injectable()
export class TokenService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  signAccess(payload: { sub: string; sid: string; address: string }): string {
    return jwt.sign({ ...payload, typ: 'access' }, this.env.JWT_SECRET, {
      expiresIn: expiresIn(this.env.ACCESS_TOKEN_TTL),
      issuer: ISSUER,
      audience: AUDIENCE,
    });
  }

  signRefresh(payload: { sub: string; sid: string; address: string; family: string }): string {
    return jwt.sign({ ...payload, typ: 'refresh' }, this.env.JWT_REFRESH_SECRET, {
      expiresIn: expiresIn(this.env.REFRESH_TOKEN_TTL),
      issuer: ISSUER,
      audience: AUDIENCE,
      // `iat` only has second precision, so rotating twice in the same second
      // would otherwise mint an identical token and defeat single-use rotation.
      jwtid: randomUUID(),
    });
  }

  verifyAccess(token: string): AccessPayload {
    const decoded = jwt.verify(token, this.env.JWT_SECRET, {
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    if (
      typeof decoded === 'string' ||
      decoded.typ !== 'access' ||
      typeof decoded.sub !== 'string' ||
      typeof decoded.sid !== 'string' ||
      typeof decoded.address !== 'string'
    ) {
      throw new Error('Invalid access token');
    }
    return decoded as AccessPayload;
  }

  verifyRefresh(token: string): RefreshPayload {
    const decoded = jwt.verify(token, this.env.JWT_REFRESH_SECRET, {
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    if (
      typeof decoded === 'string' ||
      decoded.typ !== 'refresh' ||
      typeof decoded.sub !== 'string' ||
      typeof decoded.sid !== 'string' ||
      typeof decoded.address !== 'string' ||
      typeof decoded.family !== 'string'
    ) {
      throw new Error('Invalid refresh token');
    }
    return decoded as RefreshPayload;
  }

  hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  hashIp(ip: string): string {
    return createHash('sha256').update(ip).digest('hex').slice(0, 32);
  }

  safeEqual(left: string, right: string): boolean {
    const a = Buffer.from(left);
    const b = Buffer.from(right);
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }
}

export function durationToMs(value: string): number {
  const match = /^(\d+)\s*(s|m|h|d)$/.exec(value.trim());
  if (!match) {
    const milliseconds = Number(value);
    return Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds : 900_000;
  }
  const amount = Number(match[1]);
  switch (match[2]) {
    case 's':
      return amount * 1_000;
    case 'm':
      return amount * 60_000;
    case 'h':
      return amount * 3_600_000;
    case 'd':
      return amount * 86_400_000;
    default:
      return 900_000;
  }
}
