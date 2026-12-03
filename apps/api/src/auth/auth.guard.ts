import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { AppError } from '@mintiny/core';
import { Session } from '@mintiny/db';
import type { Request } from 'express';
import { ACCESS_COOKIE } from './cookies';
import { TokenService } from './token.service';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly tokens: TokenService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers.authorization;
    const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const cookies = request.cookies as Record<string, string | undefined> | undefined;
    const token = bearer ?? cookies?.[ACCESS_COOKIE];

    if (!token) {
      throw new AppError('UNAUTHORIZED', 'Sign in to continue');
    }

    let payload;
    try {
      payload = this.tokens.verifyAccess(token);
    } catch {
      throw new AppError('UNAUTHORIZED', 'Your session is invalid or has expired');
    }

    const session = await Session.findById(payload.sid).lean();
    if (!session || session.revokedAt || session.expiresAt.getTime() <= Date.now()) {
      throw new AppError('UNAUTHORIZED', 'Your session is invalid or has expired');
    }

    request.user = {
      userId: payload.sub,
      sessionId: payload.sid,
      address: payload.address,
    };
    return true;
  }
}
