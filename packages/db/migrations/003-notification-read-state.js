/**
 * Indexes for per-user in-app notification reads.
 * This migration is forward-only and idempotent at the MongoDB index level.
 */

const indexes = [{ key: { userId: 1, readAt: 1, createdAt: -1 } }];

module.exports = {
  async up(db) {
    for (const spec of indexes) {
      await db.collection('notifications').createIndex(spec.key, spec.options || {});
    }
  },

  async down() {
    // Forward-only migrations: indexes are intentionally left in place.
  },
};
