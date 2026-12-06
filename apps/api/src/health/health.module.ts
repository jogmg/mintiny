import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { HealthService } from './health.service';
import { RpcHealthService } from './rpc-health.service';
import { AdapterHealthService } from './adapter-health.service';

@Module({
  controllers: [HealthController],
  providers: [HealthService, RpcHealthService, AdapterHealthService],
})
export class HealthModule {}
