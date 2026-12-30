import type { CollectionDocument } from '@forge-cms/core';
import {
  isAtomicWriteConditionError,
  UniqueConstraintError,
  type AtomicWriteOperation,
} from '@forge-cms/db';

import { randomBase64Url } from '../auth/encoding';
import type { GlossaCmsRuntime } from '../cms/runtime';
import { catalogsCollection } from '../cms/collections/catalogs';
import {
  assertCatalogFits,
  CatalogValidationError,
  DEFAULT_CATALOG_NAMESPACE,
  toCatalogRecord,
  validateCatalogContent,
  type CatalogContent,
  type CatalogRecord,
} from '../domain/catalog';
import type { ChangeAuthor } from '../domain/catalog-change';
import { historyOperations } from './catalog-history.service';
import { resolveProject, type ProjectRef } from './project.service';

const CATALOGS_COLLECTION = 'catalogs';
type CatalogDocument = CollectionDocument<typeof catalogsCollection>;

export class CatalogNotFoundError extends Error {
  readonly code = 'CATALOG_NOT_FOUND';

  constructor() {
    super('Catalog not found');
  }
}

export class CatalogLocaleNotConfiguredError extends Error {
  readonly code = 'CATALOG_LOCALE_NOT_CONFIGURED';

  constructor(locale: string) {
    super(`Locale "${locale}" is not configured for this project.`);
  }
}

export class CatalogIdentityConflictError extends Error {
  readonly code = 'CATALOG_IDENTITY_CONFLICT';

  constructor() {
    super('Catalog already exists for this project, locale, and namespace.');
  }
}

/**
 * Thrown when a write's optimistic-concurrency precondition (HTTP `If-Match`/`If-None-Match`
 * semantics — see `saveCatalogWithPrecondition`) does not hold: the caller's expected revision
 * no longer matches what is stored, or is missing entirely for an existing catalog. Carries the
 * *current* revision (`null` when the catalog does not exist) so a caller can re-read and retry.
 */
export class CatalogRevisionConflictError extends Error {
  readonly code = 'CATALOG_REVISION_CONFLICT';
  readonly currentRevision: string | null;

  constructor(currentRevision: string | null) {
    super('Catalog changed since it was read.');
    this.currentRevision = currentRevision;
  }
}

/**
 * HTTP-style write precondition for `saveCatalogWithPrecondition`. Mirrors `If-Match` (a specific
 * expected revision) and `If-None-Match: *` (only recognized as the literal wildcard — "create
 * only if absent") rather than inventing a body-level revision field.
 */
export type CatalogWritePrecondition = {
  ifMatch?: string;
  ifNoneMatchAny?: boolean;
};

export async function listCatalogs(
  cms: GlossaCmsRuntime,
  projectRef: ProjectRef,
): Promise<CatalogRecord[]> {
  const project = await resolveProject(cms, projectRef);

  const page = await cms.find({
    collection: CATALOGS_COLLECTION,
    where: {
      project: project.id,
      namespace: DEFAULT_CATALOG_NAMESPACE,
    },
    sort: 'locale',
    order: 'asc',
  });

  return page.docs.map(toCatalogRecord);
}

export async function getCatalog(
  cms: GlossaCmsRuntime,
  projectRef: ProjectRef,
  locale: string,
): Promise<CatalogRecord> {
  const project = await resolveProject(cms, projectRef);
  assertLocaleConfigured(project.locales, locale);

  const record = await findCatalog(cms, project.id, locale);

  if (!record) {
    throw new CatalogNotFoundError();
  }

  return toCatalogRecord(record);
}

/**
 * The only way a catalog is written — UI, machine API, MCP and import alike. The caller must supply
 * the revision it last read (`ifMatch`); without one it may only create. The database itself decides,
 * in the statement that writes, so of any number of simultaneous writers based on one revision
 * exactly one succeeds and the rest get `CatalogRevisionConflictError` with the current revision.
 * Being the only way in is also what makes the history complete: `author` is who it records.
 */
export async function saveCatalogWithPrecondition(
  cms: GlossaCmsRuntime,
  projectRef: ProjectRef,
  locale: string,
  content: unknown,
  precondition: CatalogWritePrecondition,
  author?: ChangeAuthor,
): Promise<CatalogRecord> {
  const project = await resolveProject(cms, projectRef);
  assertLocaleConfigured(project.locales, locale);

  const valid = validateCatalogContent(content);
  assertCatalogFits(valid);

  const change: CatalogChange = {
    content: valid,
    revision: generateRevision(),
    updatedAt: new Date().toISOString(),
  };
  const existing = await findCatalog(cms, project.id, locale);

  if (!existing) {
    if (precondition.ifMatch) {
      throw new CatalogRevisionConflictError(null);
    }

    return createCatalog(cms, project.id, locale, change, author);
  }

  const currentRevision = readRevision(existing);

  if (
    precondition.ifNoneMatchAny ||
    !precondition.ifMatch ||
    precondition.ifMatch !== currentRevision
  ) {
    throw new CatalogRevisionConflictError(currentRevision);
  }

  // Straight to the adapter: Forge's Local API has no conditional update. Nothing is skipped by it —
  // this collection has no hooks or access rules, `content` was validated above and the project
  // relation is not rewritten.
  return writeCatalog(cms, project.id, locale, [
    {
      type: 'updateIf',
      collection: CATALOGS_COLLECTION,
      id: existing.id,
      data: change,
      condition: { targetMatches: { revision: currentRevision } },
      requireApplied: true,
    },
    ...historyOperations({
      projectId: project.id,
      locale,
      author,
      changedAt: change.updatedAt,
      before: { content: existing.content, revision: currentRevision },
      after: change,
    }),
  ]);
}

export async function deleteCatalog(
  cms: GlossaCmsRuntime,
  projectRef: ProjectRef,
  locale: string,
  author?: ChangeAuthor,
): Promise<CatalogRecord> {
  const project = await resolveProject(cms, projectRef);
  assertLocaleConfigured(project.locales, locale);

  const existing = await findCatalog(cms, project.id, locale);

  if (!existing) {
    throw new CatalogNotFoundError();
  }

  // Only the version whose texts go into the history is deleted, never a newer one.
  const revision = readRevision(existing);

  try {
    await cms.adapters.database.atomicWrite([
      {
        type: 'deleteIf',
        collection: CATALOGS_COLLECTION,
        id: existing.id,
        condition: { targetMatches: { revision } },
        requireApplied: true,
      },
      ...historyOperations({
        projectId: project.id,
        locale,
        author,
        changedAt: new Date().toISOString(),
        before: { content: existing.content, revision },
        after: null,
      }),
    ]);
  } catch (error) {
    if (isAtomicWriteConditionError(error)) {
      throw await revisionConflict(cms, project.id, locale);
    }

    throw error;
  }

  return toCatalogRecord(existing);
}

export function isCatalogServiceError(
  error: unknown,
): error is
  | CatalogNotFoundError
  | CatalogLocaleNotConfiguredError
  | CatalogIdentityConflictError
  | CatalogRevisionConflictError
  | CatalogValidationError {
  return (
    error instanceof CatalogNotFoundError ||
    error instanceof CatalogLocaleNotConfiguredError ||
    error instanceof CatalogIdentityConflictError ||
    error instanceof CatalogRevisionConflictError ||
    error instanceof CatalogValidationError
  );
}

function assertLocaleConfigured(locales: string[], locale: string): void {
  if (!locales.includes(locale)) {
    throw new CatalogLocaleNotConfiguredError(locale);
  }
}

async function findCatalog(
  cms: GlossaCmsRuntime,
  projectId: string,
  locale: string,
): Promise<CatalogDocument | null> {
  return cms.findOne({
    collection: CATALOGS_COLLECTION,
    where: {
      project: projectId,
      locale,
      namespace: DEFAULT_CATALOG_NAMESPACE,
    },
  });
}

type CatalogChange = {
  content: CatalogContent;
  revision: string;
  updatedAt: string;
};

function generateRevision(): string {
  return randomBase64Url(16);
}

function readRevision(record: CatalogDocument): string | null {
  return typeof record.revision === 'string' ? record.revision : null;
}

/** Creates only. Losing the race to another creation is a conflict, never an overwrite. */
function createCatalog(
  cms: GlossaCmsRuntime,
  projectId: string,
  locale: string,
  change: CatalogChange,
  author: ChangeAuthor | undefined,
): Promise<CatalogRecord> {
  return writeCatalog(cms, projectId, locale, [
    {
      type: 'create',
      collection: CATALOGS_COLLECTION,
      data: {
        project: projectId,
        locale,
        namespace: DEFAULT_CATALOG_NAMESPACE,
        ...change,
      },
    },
    ...historyOperations({
      projectId,
      locale,
      author,
      changedAt: change.updatedAt,
      before: null,
      after: change,
    }),
  ]);
}

/** Runs a catalog write, the first operation, together with its history entry: both or neither. */
async function writeCatalog(
  cms: GlossaCmsRuntime,
  projectId: string,
  locale: string,
  operations: AtomicWriteOperation[],
): Promise<CatalogRecord> {
  try {
    const [written] = await cms.adapters.database.atomicWrite(operations);

    if (!written || !('record' in written)) {
      throw new Error('The catalog write returned no record.');
    }

    return toCatalogRecord(written.record as unknown as CatalogDocument);
  } catch (error) {
    if (
      isAtomicWriteConditionError(error) ||
      (error instanceof UniqueConstraintError &&
        error.collection === CATALOGS_COLLECTION)
    ) {
      throw await revisionConflict(cms, projectId, locale);
    }

    throw error;
  }
}

/** Re-reads what is stored now; `null` when the catalog was deleted meanwhile. */
async function revisionConflict(
  cms: GlossaCmsRuntime,
  projectId: string,
  locale: string,
): Promise<CatalogRevisionConflictError> {
  const current = await findCatalog(cms, projectId, locale);
  return new CatalogRevisionConflictError(
    current ? readRevision(current) : null,
  );
}
