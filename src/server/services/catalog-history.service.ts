import type { CollectionDocument } from '@forge-cms/core';
import type { AtomicWriteOperation } from '@forge-cms/db';

import type { catalogChangesCollection } from '../cms/collections/catalog-changes';
import type { GlossaCmsRuntime } from '../cms/runtime';
import type { CatalogContent } from '../domain/catalog';
import {
  diffCatalogs,
  splitIntoEntries,
  type ChangeAuthor,
  type TextChange,
} from '../domain/catalog-change';
import { resolveProject, type ProjectRef } from './project.service';

const CHANGES_COLLECTION = 'catalog_changes';
const PAGE_SIZE = 20;
/** An import can change thousands of texts; the first few say what the change was. */
const LISTED_TEXTS = 5;
const KEPT_MS = 365 * 24 * 60 * 60 * 1000;
/** Few, so that clearing old history never weighs on the change that sets it off. */
const EXPIRED_ROWS_PER_CLEANUP = 20;

type ChangeDocument = CollectionDocument<typeof catalogChangesCollection>;

export type CatalogChangeRecord = {
  id: string;
  locale: string;
  author: ChangeAuthor | null;
  changedAt: string;
  previousRevision: string | null;
  revision: string | null;
  /** In a list only the first few; `total` says how many there are. */
  changes: TextChange[];
  total: number;
};

export type CatalogHistoryPage = {
  entries: CatalogChangeRecord[];
  page: number;
  hasMore: boolean;
};

export class CatalogChangeNotFoundError extends Error {
  readonly code = 'CATALOG_CHANGE_NOT_FOUND';

  constructor() {
    super('That change is not in the history of this project.');
  }
}

/**
 * The history of a catalog write, to run in the same `atomicWrite` batch as the write itself: a text
 * is never saved without its history, nor the other way round. Empty when no text changed, and more
 * than one entry only when the change does not fit in a database row.
 */
export function historyOperations(write: {
  projectId: string;
  locale: string;
  author: ChangeAuthor | undefined;
  changedAt: string;
  before: { content: CatalogContent; revision: string | null } | null;
  after: { content: CatalogContent; revision: string } | null;
}): AtomicWriteOperation[] {
  const changes = diffCatalogs(
    write.before?.content ?? {},
    write.after?.content ?? {},
  );

  return splitIntoEntries(changes).map((entry) => ({
    type: 'create',
    collection: CHANGES_COLLECTION,
    data: {
      project: write.projectId,
      locale: write.locale,
      authorName: write.author?.name ?? '',
      authorType: write.author?.type ?? '',
      changedAt: write.changedAt,
      previousRevision: write.before?.revision ?? '',
      revision: write.after?.revision ?? '',
      changes: entry,
    },
  }));
}

/**
 * Clears a project's changes older than a year, some at a time. Runs after each change to the
 * project, which is when its history grows, so it always catches up.
 */
export async function deleteExpiredChanges(
  cms: GlossaCmsRuntime,
  projectId: string,
): Promise<void> {
  const { database } = cms.adapters;
  const rows = await database.findMany({
    collection: CHANGES_COLLECTION,
    where: {
      project: projectId,
      changedAt: { lt: new Date(Date.now() - KEPT_MS).toISOString() },
    },
    limit: EXPIRED_ROWS_PER_CLEANUP,
  });

  if (rows.length === 0) return;

  await database.atomicWrite(
    rows.map((row) => ({
      type: 'delete',
      collection: CHANGES_COLLECTION,
      id: String(row['id']),
    })),
  );
}

/** Newest first, with a sample of each change: `readCatalogChange` gives the rest. */
export async function listCatalogChanges(
  cms: GlossaCmsRuntime,
  projectRef: ProjectRef,
  page = 1,
): Promise<CatalogHistoryPage> {
  const project = await resolveProject(cms, projectRef);
  const found = await cms.find({
    collection: CHANGES_COLLECTION,
    where: { project: project.id },
    sort: 'changedAt',
    order: 'desc',
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });

  return {
    entries: found.docs.map((record) => {
      const entry = toChangeRecord(record);
      return { ...entry, changes: entry.changes.slice(0, LISTED_TEXTS) };
    }),
    page,
    hasMore: found.totalDocs > page * PAGE_SIZE,
  };
}

/** One change of a project's history, with all its texts. */
export async function readCatalogChange(
  cms: GlossaCmsRuntime,
  projectRef: ProjectRef,
  changeId: string,
): Promise<CatalogChangeRecord> {
  const project = await resolveProject(cms, projectRef);
  return getCatalogChange(cms, project.id, changeId);
}

/** Looks inside one project only: an id from another project is simply not found. */
export async function getCatalogChange(
  cms: GlossaCmsRuntime,
  projectId: string,
  changeId: string,
): Promise<CatalogChangeRecord> {
  const record = await cms.findOne({
    collection: CHANGES_COLLECTION,
    where: { id: changeId, project: projectId },
  });

  if (!record) {
    throw new CatalogChangeNotFoundError();
  }

  return toChangeRecord(record);
}

function toChangeRecord(record: ChangeDocument): CatalogChangeRecord {
  return {
    id: record.id,
    locale: record.locale,
    author: record.authorName
      ? {
          type: record.authorType === 'token' ? 'token' : 'person',
          name: record.authorName,
        }
      : null,
    changedAt: record.changedAt,
    previousRevision: record.previousRevision || null,
    revision: record.revision || null,
    changes: record.changes,
    total: record.changes.length,
  };
}
