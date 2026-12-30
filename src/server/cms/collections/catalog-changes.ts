import { defineCollection, defineField } from '@forge-cms/core';

import type { TextChange } from '../../domain/catalog-change';

/**
 * The history of every catalog: one row per write, holding only the texts that write changed. Rows
 * are never edited, and go away after a year or with their project. Access is locked on the checked path (same as
 * `deploy_hooks`): only `catalog-history.service.ts` touches it.
 */
export const catalogChangesCollection = defineCollection({
  slug: 'catalog_changes',
  fields: {
    project: defineField.relation({
      collection: 'projects',
      required: true,
      onDelete: 'cascade',
    }),
    locale: defineField.text({ required: true }),
    /** A name as it was then, not a relation: the history outlives the person or token. */
    authorName: defineField.text(),
    authorType: defineField.text(),
    changedAt: defineField.text({ required: true }),
    /** Empty when the write created the catalog. */
    previousRevision: defineField.text(),
    /** Empty when the write deleted the catalog. */
    revision: defineField.text(),
    changes: defineField.json<TextChange[]>({ required: true }),
  },
  indexes: [{ fields: ['project', 'changedAt'] }],
  access: { read: [], create: [], update: [], delete: [] },
});
