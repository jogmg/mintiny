import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { AppError } from '@mintiny/core';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { ACCESS_COOKIE } from './cookies';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const header = request.headers.authorization;
    const bearer = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    const cookies = request.cookies as Record<string, string | undefined> | undefined;
    const token = bearer ?? cookies?.[ACCESS_COOKIE];

    if (!token) {
      throw new AppError('UNAUTHORIZED', 'Sign in to continue');
    }

    request.user = await this.auth.authenticateAccess(token);
    return true;
  }
}
