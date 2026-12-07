import { Module } from '@nestjs/common';
import { OpenSeaSessionClient } from '@mintiny/adapters';
import type { Env } from '@mintiny/config';
import { AuthModule } from '../auth/auth.module';
import { ENV } from '../config/env';
import {
  OPENSEA_SESSION_CLIENT,
  OpenSeaSessionService,
} from './opensea-session.service';
import { OpenSeaSessionController } from './opensea-session.controller';

@Module({
  imports: [AuthModule],
  controllers: [OpenSeaSessionController],
  providers: [
    OpenSeaSessionService,
    {
      provide: OPENSEA_SESSION_CLIENT,
      inject: [ENV],
      useFactory: (env: Env) =>
        new OpenSeaSessionClient({
          apiUrl: env.OPENSEA_API_URL,
          ...(env.OPENSEA_API_KEY ? { apiKey: env.OPENSEA_API_KEY } : {}),
        }),
    },
  ],
  exports: [OpenSeaSessionService],
})
export class OpenSeaModule {}
