import { Controller, Param, Post, Body, UseGuards } from '@nestjs/common';
import { AppError } from '@mintiny/core';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../common/decorators';
import type { AuthUser } from '../auth/auth.types';
import { parseInput } from '../common/zod';
import { eligibilityCheckSchema, eligibilityDropParamsSchema } from './eligibility.schemas';
import { EligibilityService } from './eligibility.service';

@Controller('drops')
@UseGuards(AuthGuard)
export class EligibilityController {
  constructor(private readonly eligibility: EligibilityService) {}

  @Post(':dropId/eligibility')
  check(@Param() params: unknown, @Body() body: unknown, @CurrentUser() user: AuthUser) {
    const { dropId } = parseInput(eligibilityDropParamsSchema, params);
    const input = parseInput(eligibilityCheckSchema, body ?? {});
    const wallets = input.wallets?.map((wallet) => wallet.toLowerCase()) as
      `0x${string}`[] | undefined;

    if (!wallets?.length) {
      return this.eligibility.check(dropId, input.stageId, [], user.address);
    }

    return this.eligibility.check(dropId, input.stageId, wallets);
  }
}
