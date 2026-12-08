/**
 * Indexes for quote-backed mint executions.
 * This migration is forward-only and idempotent at the MongoDB index level.
 */

const indexes = [
  { key: { quoteId: 1 }, options: { unique: true } },
  { key: { userId: 1, createdAt: -1 } },
  { key: { txHash: 1 }, options: { sparse: true } },
];

module.exports = {
  async up(db) {
    for (const spec of indexes) {
      await db.collection('mint_executions').createIndex(spec.key, spec.options || {});
    }
  },

  async down() {
    // Forward-only migrations: indexes are intentionally left in place.
  },
};
