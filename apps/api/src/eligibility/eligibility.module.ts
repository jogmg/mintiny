import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { OpenSeaModule } from '../opensea/opensea.module';
import { EligibilityController } from './eligibility.controller';
import { EligibilityService } from './eligibility.service';

@Module({
  imports: [AuthModule, OpenSeaModule],
  controllers: [EligibilityController],
  providers: [EligibilityService],
  exports: [EligibilityService],
})
export class EligibilityModule {}
