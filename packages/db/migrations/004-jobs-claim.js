/**
 * Index for the scheduler claim/sweeper queries.
 * This migration is forward-only and idempotent at the MongoDB index level.
 */

const indexes = [{ key: { status: 1, claimExpiresAt: 1 } }];

module.exports = {
  async up(db) {
    for (const spec of indexes) {
      await db.collection('jobs').createIndex(spec.key, spec.options || {});
    }
  },

  async down() {
    // Forward-only migrations: indexes are intentionally left in place.
  },
};
