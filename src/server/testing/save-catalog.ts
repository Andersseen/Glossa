import type { GlossaCmsRuntime } from '../cms/runtime';
import type { CatalogRecord } from '../domain/catalog';
import {
  CatalogNotFoundError,
  getCatalog,
  saveCatalogWithPrecondition,
} from '../services/catalog.service';
import type { ProjectRef } from '../services/project.service';

/** Test fixture: stores a catalog whatever is there now, by reading its revision first. */
export async function saveCatalog(
  cms: GlossaCmsRuntime,
  project: ProjectRef,
  locale: string,
  content: unknown,
): Promise<CatalogRecord> {
  const ifMatch = await getCatalog(cms, project, locale).then(
    ({ revision }) => revision,
    (error: unknown) => {
      if (error instanceof CatalogNotFoundError) return undefined;
      throw error;
    },
  );

  return saveCatalogWithPrecondition(cms, project, locale, content, {
    ...(ifMatch ? { ifMatch } : { ifNoneMatchAny: true }),
  });
}
