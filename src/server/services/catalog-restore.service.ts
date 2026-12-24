import type { GlossaCmsRuntime } from '../cms/runtime';
import type { CatalogContent } from '../domain/catalog';
import {
  diffCatalogs,
  revertTextChanges,
  type ChangeAuthor,
} from '../domain/catalog-change';
import { getCatalogChange } from './catalog-history.service';
import {
  CatalogNotFoundError,
  getCatalog,
  saveCatalogWithPrecondition,
} from './catalog.service';
import { resolveProject, type ProjectRef } from './project.service';

export type CatalogRestoreResult = {
  locale: string;
  /** `false` when every text of the change already reads as it did before it. */
  restored: boolean;
};

/**
 * Undoes one change of the history: its texts go back to what they said before, whatever they say
 * now, and nothing else in the catalog moves. It is an ordinary write, so it is recorded too and can
 * itself be undone, and it loses to a simultaneous edit instead of overwriting it.
 */
export async function restoreCatalogChange(
  cms: GlossaCmsRuntime,
  projectRef: ProjectRef,
  changeId: string,
  author?: ChangeAuthor,
): Promise<CatalogRestoreResult> {
  const project = await resolveProject(cms, projectRef);
  const change = await getCatalogChange(cms, project.id, changeId);
  const { locale } = change;
  const current = await readCurrent(cms, project, locale);
  const content = revertTextChanges(current.content, change.changes);

  if (diffCatalogs(current.content, content).length === 0) {
    return { locale, restored: false };
  }

  await saveCatalogWithPrecondition(
    cms,
    project,
    locale,
    content,
    current.revision ? { ifMatch: current.revision } : { ifNoneMatchAny: true },
    author,
  );

  return { locale, restored: true };
}

async function readCurrent(
  cms: GlossaCmsRuntime,
  project: ProjectRef,
  locale: string,
): Promise<{ content: CatalogContent; revision?: string }> {
  try {
    return await getCatalog(cms, project, locale);
  } catch (error) {
    if (error instanceof CatalogNotFoundError) return { content: {} };
    throw error;
  }
}
