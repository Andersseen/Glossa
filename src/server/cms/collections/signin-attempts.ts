import { defineCollection, defineField } from '@forge-cms/core';

/**
 * Recent wrong passwords, one row per account and per network address. `key` is a keyed hash, so the
 * table names nobody. Rows are short-lived: `signin-limits.service.ts` reads, writes and removes them.
 */
export const signinAttemptsCollection = defineCollection({
  slug: 'signin_attempts',
  fields: {
    key: defineField.text({ required: true, unique: true }),
    failures: defineField.number({ required: true }),
    /** Milliseconds since the epoch. */
    lastAttemptAt: defineField.number({ required: true }),
  },
  indexes: [{ fields: ['lastAttemptAt'] }],
  access: { read: [], create: [], update: [], delete: [] },
});
