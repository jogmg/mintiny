/**
 * Initial index set for Mintiny collections.
 * Index changes are forward-only; this migration is idempotent and is the
 * source of truth for production index creation.
 */

const indexes = {
  users: [{ key: { deletedAt: 1 } }],
  identities: [
    { key: { userId: 1 } },
    { key: { provider: 1, providerUserId: 1 }, options: { unique: true } },
  ],
  wallets: [
    { key: { userId: 1, address: 1 }, options: { unique: true } },
    { key: { address: 1 } },
    { key: { userId: 1, createdAt: 1 } },
  ],
  nft_collections: [
    { key: { chain: 1, contract: 1 }, options: { unique: true } },
    { key: { slug: 1 } },
    { key: { name: 'text' } },
  ],
  drops: [{ key: { collectionId: 1 } }],
  stages: [
    { key: { dropId: 1, index: 1 }, options: { unique: true } },
    { key: { dropId: 1, startTime: 1 } },
  ],
  eligibility_checks: [
    { key: { walletId: 1, stageId: 1 }, options: { unique: true } },
    { key: { checkedAt: 1 }, options: { expireAfterSeconds: 60 * 60 * 24 * 7 } },
  ],
  quotes: [
    { key: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
    { key: { userId: 1, createdAt: -1 } },
  ],
  jobs: [
    { key: { status: 1, runAt: 1 } },
    { key: { userId: 1, createdAt: -1 } },
    { key: { dropId: 1 } },
    { key: { retryOf: 1 }, options: { sparse: true } },
    { key: { idempotencyKey: 1 }, options: { unique: true, sparse: true } },
  ],
  job_events: [
    { key: { jobId: 1, seq: 1 }, options: { unique: true } },
    { key: { jobId: 1, createdAt: 1 } },
    { key: { createdAt: 1 }, options: { expireAfterSeconds: 60 * 60 * 24 * 90 } },
  ],
  mint_attempts: [
    {
      key: { jobId: 1, walletId: 1, stageId: 1, attemptNo: 1 },
      options: { unique: true },
    },
    { key: { txHash: 1 }, options: { sparse: true } },
    { key: { status: 1 } },
  ],
  mints: [
    { key: { attemptId: 1 }, options: { unique: true } },
    { key: { txHash: 1 }, options: { unique: true } },
    { key: { userId: 1, createdAt: -1 } },
    { key: { contract: 1, chain: 1 } },
  ],
  sessions: [
    { key: { userId: 1 } },
    { key: { family: 1 } },
    { key: { expiresAt: 1 }, options: { expireAfterSeconds: 0 } },
  ],
  api_keys: [
    { key: { keyHash: 1 }, options: { unique: true } },
    { key: { userId: 1 } },
  ],
  notifications: [
    { key: { status: 1, createdAt: 1 } },
    { key: { userId: 1, createdAt: -1 } },
  ],
  audit_logs: [
    { key: { actorId: 1, createdAt: -1 } },
    { key: { action: 1, createdAt: -1 } },
    { key: { createdAt: 1 }, options: { expireAfterSeconds: 60 * 60 * 24 * 365 } },
  ],
};

module.exports = {
  async up(db) {
    for (const [collection, specs] of Object.entries(indexes)) {
      for (const spec of specs) {
        await db.collection(collection).createIndex(spec.key, spec.options || {});
      }
    }
  },

  async down() {
    // Forward-only migrations: indexes are intentionally left in place.
  },
};
