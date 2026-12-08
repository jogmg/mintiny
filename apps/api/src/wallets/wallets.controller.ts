import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../common/decorators';
import { parseInput } from '../common/zod';
import {
  createVaultWalletsSchema,
  importVaultWalletSchema,
  updateWalletSchema,
  walletParamsSchema,
} from './wallets.schemas';
import { WalletsService } from './wallets.service';

@Controller('wallets')
@UseGuards(AuthGuard)
export class WalletsController {
  constructor(private readonly wallets: WalletsService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.wallets.list(user.userId);
  }

  @Post()
  create(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(createVaultWalletsSchema, body ?? {});
    return this.wallets.create(user.userId, input);
  }

  @Post('import')
  importWallet(@Body() body: unknown, @CurrentUser() user: AuthUser) {
    const input = parseInput(importVaultWalletSchema, body ?? {});
    return this.wallets.import(user.userId, input);
  }

  @Patch(':id')
  update(@Param() params: unknown, @Body() body: unknown, @CurrentUser() user: AuthUser) {
    const { id } = parseInput(walletParamsSchema, params);
    const input = parseInput(updateWalletSchema, body ?? {});
    return this.wallets.update(user.userId, id, input);
  }

  @Delete(':id')
  remove(@Param() params: unknown, @CurrentUser() user: AuthUser) {
    const { id } = parseInput(walletParamsSchema, params);
    return this.wallets.remove(user.userId, id);
  }

  @Get(':id')
  get(@Param() params: unknown, @CurrentUser() user: AuthUser) {
    const { id } = parseInput(walletParamsSchema, params);
    return this.wallets.get(user.userId, id);
  }
}
