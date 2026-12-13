import { Body, Controller, Delete, Get, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../common/decorators';
import { parseInput } from '../common/zod';
import { OpenSeaSessionService } from './opensea-session.service';
import { openSeaSessionVerifySchema } from './opensea-session.schemas';

@Controller('opensea')
@UseGuards(AuthGuard)
export class OpenSeaSessionController {
  constructor(private readonly sessions: OpenSeaSessionService) {}

  @Post('session/challenge')
  challenge(@CurrentUser() user: AuthUser) {
    return this.sessions.challenge(user.address);
  }

  @Post('session/verify')
  verify(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(openSeaSessionVerifySchema, body);
    return this.sessions.verify(user.address, input);
  }

  @Get('session')
  status(@CurrentUser() user: AuthUser, @Query('address') address?: string) {
    return this.sessions.status(user.address, address);
  }

  @Delete('session')
  async disconnect(@CurrentUser() user: AuthUser) {
    await this.sessions.disconnect(user.address);
    return { ok: true };
  }
}
