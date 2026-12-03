import mongoose from 'mongoose';
import { configureMongoDns } from './dns';

export interface MongoConnectionOptions {
  uri: string;
  dbName: string;
  serverSelectionTimeoutMS?: number;
  /** Comma-separated resolvers used for SRV/TXT lookups (overrides DNS_SERVERS). */
  dnsServers?: string;
}

export async function connectMongo(options: MongoConnectionOptions): Promise<typeof mongoose> {
  if (!/^mongodb(\+srv)?:\/\//.test(options.uri)) {
    throw new Error('MONGODB_URI must be a mongodb:// or mongodb+srv:// connection string');
  }
  if (!options.dbName) {
    throw new Error('MONGODB_DB must name the database to use');
  }

  configureMongoDns(options.dnsServers);

  mongoose.set('strictQuery', true);
  mongoose.set('bufferCommands', true);
  await mongoose.connect(options.uri, {
    dbName: options.dbName,
    serverSelectionTimeoutMS: options.serverSelectionTimeoutMS ?? 10_000,
  });
  return mongoose;
}

export async function disconnectMongo(): Promise<void> {
  await mongoose.disconnect();
}

export function mongoReadyState(): number {
  return mongoose.connection.readyState;
}

export function isMongoConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

export async function pingMongo(): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const started = Date.now();
  try {
    const db = mongoose.connection.db;
    if (!db) throw new Error('MongoDB connection is not ready');
    const result = await db.admin().ping();
    return { ok: result.ok === 1, latencyMs: Date.now() - started };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message : 'unknown MongoDB error',
    };
  }
}

export { mongoose };
