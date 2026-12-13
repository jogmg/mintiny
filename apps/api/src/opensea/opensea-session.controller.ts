import { Body, Controller, Delete, Get, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../common/decorators';
import { parseInput } from '../common/zod';
import { OpenSeaSessionService } from './opensea-session.service';
import {
  openSeaSessionChallengeSchema,
  openSeaSessionVerifySchema,
} from './opensea-session.schemas';

@Controller('opensea')
@UseGuards(AuthGuard)
export class OpenSeaSessionController {
  constructor(private readonly sessions: OpenSeaSessionService) {}

  @Post('session/challenge')
  challenge(@Body() body: unknown) {
    const input = parseInput(openSeaSessionChallengeSchema, body);
    return this.sessions.challenge(input.address);
  }

  @Post('session/verify')
  verify(@Body() body: unknown) {
    const input = parseInput(openSeaSessionVerifySchema, body);
    return this.sessions.verify(input.address, input);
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
