import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { parseInput } from '../common/zod';
import { collectionParamsSchema, resolveSchema } from './collections.schemas';
import { CollectionsService } from './collections.service';

@Controller('collections')
export class CollectionsController {
  constructor(private readonly collections: CollectionsService) {}

  @Post('resolve')
  resolve(@Body() body: unknown) {
    return this.collections.resolve(parseInput(resolveSchema, body));
  }

  @Get(':chain/:address')
  getCollection(@Param() params: unknown) {
    const { chain, address } = parseInput(collectionParamsSchema, params);
    return this.collections.getCollection(chain, address);
  }

  @Get(':chain/:address/drop')
  getDrop(@Param() params: unknown) {
    const { chain, address } = parseInput(collectionParamsSchema, params);
    return this.collections.getCollection(chain, address);
  }

  @Post(':chain/:address/refresh')
  refresh(@Param() params: unknown) {
    const { chain, address } = parseInput(collectionParamsSchema, params);
    return this.collections.refresh(chain, address);
  }
}
