import { Controller, Get, Header, Query } from '@nestjs/common';
import { isChainKey } from '@mintiny/chains';
import { AppError } from '@mintiny/core';
import { z } from 'zod';
import { parseInput } from '../common/zod';
import { GasService } from './gas.service';

const chainQuerySchema = z.object({
  chain: z.string().trim().min(1),
});

@Controller('gas')
export class GasController {
  constructor(private readonly gas: GasService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=10')
  getChainGas(@Query() query: unknown) {
    const input = parseInput(chainQuerySchema, query ?? {});
    if (!isChainKey(input.chain)) {
      throw AppError.validation(`Unsupported chain "${input.chain}"`);
    }
    return this.gas.getChainGas(input.chain);
  }
}
