import { Body, Controller, Param, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../common/decorators';
import { parseInput } from '../common/zod';
import { eligibilityCheckSchema, eligibilityDropParamsSchema } from './eligibility.schemas';
import { EligibilityService } from './eligibility.service';

@Controller('drops')
@UseGuards(AuthGuard)
export class EligibilityController {
  constructor(private readonly eligibility: EligibilityService) {}

  @Post(':dropId/eligibility')
  async check(@Param() params: unknown, @Body() body: unknown, @CurrentUser() user: AuthUser) {
    const { dropId } = parseInput(eligibilityDropParamsSchema, params);
    const input = parseInput(eligibilityCheckSchema, body ?? {});
    const wallets = input.wallets?.map((wallet) => wallet.toLowerCase()) as
      `0x${string}`[] | undefined;

    return this.eligibility.check(
      dropId,
      input.stageId,
      wallets?.length ? wallets : [user.address.toLowerCase() as `0x${string}`],
      user.userId,
    );
  }

  @Post(':dropId/eligibility-stream')
  async checkStream(
    @Param() params: unknown,
    @Body() body: unknown,
    @CurrentUser() user: AuthUser,
    @Res() response: Response,
  ) {
    const { dropId } = parseInput(eligibilityDropParamsSchema, params);
    const input = parseInput(eligibilityCheckSchema, body ?? {});
    const wallets = input.wallets?.map((wallet) => wallet.toLowerCase()) as
      `0x${string}`[] | undefined;

    response.setHeader('Content-Type', 'application/x-ndjson');
    response.setHeader('Cache-Control', 'no-cache');

    const onProgress = (progress: { index: number; total: number; result: unknown }) => {
      response.write(`${JSON.stringify({ type: 'progress', ...progress })}\n`);
    };

    const result = await this.eligibility.check(
      dropId,
      input.stageId,
      wallets?.length ? wallets : [user.address.toLowerCase() as `0x${string}`],
      user.userId,
      onProgress,
    );
    response.write(`${JSON.stringify({ type: 'complete', ...result })}\n`);
    response.end();
  }
}
