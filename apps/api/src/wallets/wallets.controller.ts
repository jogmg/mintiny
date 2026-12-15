import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import type { AuthUser } from '../auth/auth.types';
import { CurrentUser } from '../common/decorators';
import { parseInput } from '../common/zod';
import {
  createVaultWalletsSchema,
  importVaultWalletSchema,
  updateWalletSchema,
  walletExportProofSchema,
  walletExportRevealSchema,
  walletParamsSchema,
} from './wallets.schemas';
import { WalletsService } from './wallets.service';

function noStore(response: Response): void {
  response.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  response.setHeader('Pragma', 'no-cache');
  response.setHeader('Expires', '0');
}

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

  @Post('import/intent')
  createImportIntent(@CurrentUser() user: AuthUser) {
    return this.wallets.createImportIntent(user.userId);
  }

  @Post('import')
  importWallet(@Body() body: unknown, @CurrentUser() user: AuthUser, @Req() request: Request) {
    const input = parseInput(importVaultWalletSchema, body ?? {});
    return this.wallets.import(user.userId, input, {
      ip: request.ip,
      userAgent: request.headers['user-agent'],
    });
  }

  @Post('export/reveal')
  revealExport(
    @Body() body: unknown,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const input = parseInput(walletExportRevealSchema, body ?? {});
    noStore(response);
    return this.wallets.revealExport(user.userId, input.token, {
      ip: request.ip,
      userAgent: request.headers['user-agent'],
    });
  }

  @Post(':id/export/challenge')
  exportChallenge(@Param() params: unknown, @CurrentUser() user: AuthUser) {
    const { id } = parseInput(walletParamsSchema, params);
    return this.wallets.createExportChallenge(user.userId, user.address, id);
  }

  @Post(':id/export')
  authorizeExport(
    @Param() params: unknown,
    @Body() body: unknown,
    @CurrentUser() user: AuthUser,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const { id } = parseInput(walletParamsSchema, params);
    const input = parseInput(walletExportProofSchema, body ?? {});
    noStore(response);
    return this.wallets.authorizeExport(user.userId, user.address, id, input, {
      ip: request.ip,
      userAgent: request.headers['user-agent'],
    });
  }

  @Post(':id/rotate')
  rotate(@Param() params: unknown, @CurrentUser() user: AuthUser, @Req() request: Request) {
    const { id } = parseInput(walletParamsSchema, params);
    return this.wallets.rotate(user.userId, id, {
      ip: request.ip,
      userAgent: request.headers['user-agent'],
    });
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
