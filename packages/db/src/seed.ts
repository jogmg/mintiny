import { loadEnv } from '@mintiny/config';
import { connectMongo, disconnectMongo } from './connection';
import { Drop, NftCollection, Stage } from './models';

const env = loadEnv();

async function seed(): Promise<void> {
  await connectMongo({
    uri: env.MONGODB_URI,
    dbName: env.MONGODB_DB,
    dnsServers: env.DNS_SERVERS,
  });
  console.log('[seed] connected to MongoDB');

  const collection = await NftCollection.findOneAndUpdate(
    { chain: 'base', contract: '0x0000000000000000000000000000000000000001' },
    {
      $set: {
        chain: 'base',
        contract: '0x0000000000000000000000000000000000000001',
        slug: 'mintiny-demo',
        platform: 'generic',
        name: 'Mintiny Demo Collection',
        description: 'Seeded collection used to verify local resolution and stage rendering.',
        verified: false,
        maxSupply: '1000',
        totalSupply: '0',
        capability: 'experimental',
        fetchedAt: new Date(),
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  const drop = await Drop.findOneAndUpdate(
    { collectionId: collection._id, platform: 'generic' },
    { $set: { collectionId: collection._id, platform: 'generic', fetchedAt: new Date() } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  const start = new Date(Date.now() + 60 * 60 * 1000);
  await Stage.findOneAndUpdate(
    { dropId: drop._id, index: 0 },
    {
      $set: {
        dropId: drop._id,
        index: 0,
        type: 'public',
        label: 'Public',
        startTime: start,
        priceWei: '0',
        currency: { symbol: 'ETH', decimals: 18 },
        maxPerWallet: 5,
        supply: '1000',
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  console.log('[seed] demo collection, drop and stage are ready');
  await disconnectMongo();
}

seed().catch(async (error) => {
  console.error('[seed] failed', error);
  await disconnectMongo().catch(() => undefined);
  process.exitCode = 1;
});
