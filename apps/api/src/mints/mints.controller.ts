import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../common/decorators';
import { parseInput } from '../common/zod';
import { MintsService } from './mints.service';
import { createQuoteSchema, quoteParamsSchema } from './mints.schemas';

@Controller()
@UseGuards(AuthGuard)
export class MintsController {
  constructor(private readonly mints: MintsService) {}

  @Post('mints/quote')
  createQuote(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(createQuoteSchema, body ?? {});
    return this.mints.createQuote(user.userId, input);
  }

  @Get('quotes/:id')
  getQuote(@Param() params: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(quoteParamsSchema, params);
    return this.mints.getQuote(user.userId, input.id);
  }
}
