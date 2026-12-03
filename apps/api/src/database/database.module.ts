import { Global, Module } from '@nestjs/common';
import { connectMongo, mongoose } from '@mintiny/db';
import { env } from '../config/env';

export const MONGO_CONNECTION = Symbol('MONGO_CONNECTION');

@Global()
@Module({
  providers: [
    {
      provide: MONGO_CONNECTION,
      useFactory: async () =>
        connectMongo({
          uri: env.MONGODB_URI,
          dbName: env.MONGODB_DB,
          dnsServers: env.DNS_SERVERS,
        }),
    },
    { provide: 'MONGOOSE', useValue: mongoose },
  ],
  exports: [MONGO_CONNECTION, 'MONGOOSE'],
})
export class DatabaseModule {}
