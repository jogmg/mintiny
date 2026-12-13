import { Body, Controller, Delete, Get, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../common/decorators';
import { parseInput } from '../common/zod';
import { OpenSeaSessionService } from './opensea-session.service';
import {
  openSeaSessionAddressQuerySchema,
  openSeaSessionChallengeSchema,
  openSeaSessionVerifySchema,
} from './opensea-session.schemas';

@Controller('opensea')
@UseGuards(AuthGuard)
export class OpenSeaSessionController {
  constructor(private readonly sessions: OpenSeaSessionService) {}

  @Post('session/challenge')
  challenge(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const input = parseInput(openSeaSessionChallengeSchema, body);
    return this.sessions.challenge(user.userId, input.address);
  }

  @Post('session/verify')
  verify(@CurrentUser() user: AuthUser, @Body() body: unknown) {
    const input = parseInput(openSeaSessionVerifySchema, body);
    return this.sessions.verify(user.userId, input.address, input);
  }

  /**
   * Status is scoped to the signed-in account and the requested wallet. The
   * query address is the connected wallet; when it is omitted the Mintiny
   * sign-in wallet is used. Another account's session is never consulted.
   */
  @Get('session')
  status(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const input = parseInput(openSeaSessionAddressQuerySchema, query ?? {});
    return this.sessions.status(user.userId, input.address ?? user.address);
  }

  @Delete('session')
  async disconnect(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    const input = parseInput(openSeaSessionAddressQuerySchema, query ?? {});
    await this.sessions.disconnect(user.userId, input.address ?? user.address);
    return { ok: true };
  }
}
