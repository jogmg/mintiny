import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MintsController } from './mints.controller';
import { MintsService } from './mints.service';

@Module({
  imports: [AuthModule],
  controllers: [MintsController],
  providers: [MintsService],
  exports: [MintsService],
})
export class MintsModule {}
