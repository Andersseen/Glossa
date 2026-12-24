import type { CollectionDocument } from '@forge-cms/core';
import type { AtomicWriteOperation } from '@forge-cms/db';

import type { catalogChangesCollection } from '../cms/collections/catalog-changes';
import type { GlossaCmsRuntime } from '../cms/runtime';
import type { CatalogContent } from '../domain/catalog';
import {
  diffCatalogs,
  type ChangeAuthor,
  type TextChange,
} from '../domain/catalog-change';
import { resolveProject, type ProjectRef } from './project.service';

const CHANGES_COLLECTION = 'catalog_changes';
const PAGE_SIZE = 20;

type ChangeDocument = CollectionDocument<typeof catalogChangesCollection>;

export type CatalogChangeRecord = {
  id: string;
  locale: string;
  author: ChangeAuthor | null;
  changedAt: string;
  previousRevision: string | null;
  revision: string | null;
  changes: TextChange[];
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
 * The history entry of a catalog write, to run in the same `atomicWrite` batch as the write itself:
 * a text is never saved without its history, nor the other way round. Empty when no text changed.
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

  if (changes.length === 0) return [];

  return [
    {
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
        changes,
      },
    },
  ];
}

/** Newest first. */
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
    entries: found.docs.map(toChangeRecord),
    page,
    hasMore: found.totalDocs > page * PAGE_SIZE,
  };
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
  };
}
