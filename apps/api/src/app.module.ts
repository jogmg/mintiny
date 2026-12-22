import { randomUUID } from 'node:crypto';
import { Module, RequestMethod } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { AuthModule } from './auth/auth.module';
import { CollectionsModule } from './collections/collections.module';
import { env } from './config/env';
import { EnvModule } from './config/env.module';
import { DatabaseModule } from './database/database.module';
import { EventsModule } from './events/events.module';
import { HealthModule } from './health/health.module';
import { EligibilityModule } from './eligibility/eligibility.module';
import { OpenSeaModule } from './opensea/opensea.module';
import { RedisModule } from './redis/redis.module';
import { MintsModule } from './mints/mints.module';
import { JobsModule } from './jobs/jobs.module';
import { NotificationsModule } from './notifications/notifications.module';
import { PricesModule } from './prices/prices.module';
import { GasModule } from './gas/gas.module';
import { WalletsModule } from './wallets/wallets.module';

@Module({
  imports: [
    EnvModule,
    LoggerModule.forRoot({
      // Named wildcard avoids Nest's legacy `/v1/*` -> `/v1/{*path}` conversion warning.
      forRoutes: [{ path: '{*path}', method: RequestMethod.ALL }],
      pinoHttp: {
        level: env.LOG_LEVEL,
        redact: {
          paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
          censor: '[redacted]',
        },
        genReqId: (request, response) => {
          const incoming = request.headers['x-request-id'];
          const id =
            typeof incoming === 'string' && incoming.length > 0 ? incoming : `req_${randomUUID()}`;
          response.setHeader('x-request-id', id);
          return id;
        },
        autoLogging: {
          ignore: (request) => request.url === '/health',
        },
      },
    }),
    DatabaseModule,
    RedisModule,
    AuthModule,
    CollectionsModule,
    EventsModule,
    HealthModule,
    EligibilityModule,
    OpenSeaModule,
    MintsModule,
    JobsModule,
    NotificationsModule,
    WalletsModule,
    PricesModule,
    GasModule,
  ],
})
export class AppModule {}
