import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../common/decorators';
import { parseInput } from '../common/zod';
import { MintsService } from './mints.service';
import {
  createQuoteSchema,
  executeQuotesSchema,
  quoteParamsSchema,
  submitExternalMintSchema,
} from './mints.schemas';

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

  @Post('quotes/:id/execute')
  executeQuote(@Param() params: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(quoteParamsSchema, params);
    return this.mints.executeQuote(user.userId, input.id);
  }

  @Post('mints/execute')
  executeQuotes(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(executeQuotesSchema, body ?? {});
    return this.mints.executeQuotes(user.userId, input.quoteIds);
  }

  @Get('mints/:id')
  getExecution(@Param() params: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(quoteParamsSchema, params);
    return this.mints.getExecution(user.userId, input.id);
  }

  @Post('mints/external-broadcast')
  submitExternalMint(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(submitExternalMintSchema, body ?? {});
    return this.mints.submitExternalMint(user.userId, input);
  }
}
