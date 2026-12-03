const dns = require('node:dns');
const path = require('path');

require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const uri = process.env.MONGODB_URI;
if (!uri || !/^mongodb(\+srv)?:\/\//.test(uri)) {
  throw new Error(
    'MONGODB_URI is required and must be a mongodb:// or mongodb+srv:// connection string',
  );
}

// Some routers/hotspots do not answer SRV/TXT queries. Allow overriding the
// resolvers used for `mongodb+srv://` lookups.
if (process.env.DNS_SERVERS) {
  dns.setServers(
    process.env.DNS_SERVERS.split(',')
      .map((server) => server.trim())
      .filter(Boolean),
  );
}

/** @type {import('migrate-mongo').config.Config} */
const config = {
  mongodb: {
    url: uri,
    databaseName: process.env.MONGODB_DB || 'mintiny',
    options: {},
  },
  migrationsDir: 'migrations',
  changelogCollectionName: 'changelog',
  migrationFileExtension: '.js',
  useFileHash: false,
  moduleSystem: 'commonjs',
};

module.exports = config;
