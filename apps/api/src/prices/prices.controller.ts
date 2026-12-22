import { Controller, Get, Header } from '@nestjs/common';
import { PricesService } from './prices.service';

@Controller('prices')
export class PricesController {
  constructor(private readonly prices: PricesService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=30')
  getPrices() {
    return this.prices.getPrices();
  }
}
