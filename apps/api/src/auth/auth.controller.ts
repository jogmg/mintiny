import { Body, Controller, Get, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { Env } from '@mintiny/config';
import { AppError } from '@mintiny/core';
import type { Request, Response } from 'express';
import { ENV } from '../config/env';
import { CurrentUser } from '../common/decorators';
import { parseInput } from '../common/zod';
import { nonceSchema, refreshSchema, verifySchema } from './auth.schemas';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import type { AuthUser } from './auth.types';
import { clearAuthCookies, REFRESH_COOKIE, setAuthCookies } from './cookies';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Post('nonce')
  nonce(@Body() body: unknown) {
    const input = parseInput(nonceSchema, body);
    return this.auth.createNonce(input.address);
  }

  @Post('verify')
  async verify(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const input = parseInput(verifySchema, body);
    const result = await this.auth.verify(input, {
      userAgent: request.headers['user-agent'],
      ip: request.ip,
    });

    setAuthCookies(
      response,
      { accessToken: result.accessToken, refreshToken: result.refreshToken },
      this.env,
    );

    return {
      user: result.user,
      address: result.address,
      accessToken: result.accessToken,
      expiresAt: result.expiresAt,
    };
  }

  @Post('refresh')
  async refresh(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const input = parseInput(refreshSchema, body ?? {});
    const cookies = request.cookies as Record<string, string | undefined> | undefined;
    const fromBody = Boolean(input.refreshToken);
    const token = input.refreshToken ?? cookies?.[REFRESH_COOKIE];
    if (!token) {
      throw new AppError('UNAUTHORIZED', 'No refresh token was supplied');
    }

    const result = await this.auth.refresh(token);
    setAuthCookies(
      response,
      { accessToken: result.accessToken, refreshToken: result.refreshToken },
      this.env,
    );

    // The browser rotates through the HttpOnly cookie. A native client that
    // supplied the token in the body needs the replacement in the response.
    return {
      accessToken: result.accessToken,
      expiresAt: result.expiresAt,
      ...(fromBody ? { refreshToken: result.refreshToken } : {}),
    };
  }

  @Post('logout')
  @UseGuards(AuthGuard)
  async logout(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) response: Response) {
    await this.auth.logout(user.sessionId);
    clearAuthCookies(response, this.env);
    return { ok: true };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@CurrentUser() user: AuthUser) {
    return this.auth.me(user.userId, user.address);
  }
}
