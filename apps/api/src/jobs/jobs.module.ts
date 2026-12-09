import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { MintsModule } from '../mints/mints.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { JobsController } from './jobs.controller';
import { JobsDispatcher } from './jobs.dispatcher';
import { JobsQueue } from './jobs.queue';
import { JobsService } from './jobs.service';

@Module({
  imports: [AuthModule, MintsModule, NotificationsModule],
  controllers: [JobsController],
  providers: [JobsService, JobsQueue, JobsDispatcher],
  exports: [JobsService],
})
export class JobsModule {}
