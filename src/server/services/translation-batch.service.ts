import type { ChangeAuthor } from '../domain/catalog-change';
import type { GlossaCmsRuntime } from '../cms/runtime';
import type { CatalogContent } from '../domain/catalog';
import {
  parseTranslationKeyPath,
  setTranslationValue,
} from '../domain/translation-path';
import {
  CatalogLocaleNotConfiguredError,
  saveCatalogWithPrecondition,
} from './catalog.service';
import { resolveProject, type ProjectRef } from './project.service';
import { loadCatalogs } from './translation-workspace.service';

export type TranslationBatchLocale = {
  /** Dot-path key → exact value. */
  values: Record<string, string>;
  /** Revision last read for this locale; omitted only when it has no catalog yet. */
  expectedRevision?: string;
};

export type TranslationBatchResult =
  | { locale: string; status: 'saved'; revision: string; keys: number }
  /** `error` is the domain error itself: each transport already knows how to describe those. */
  | { locale: string; status: 'failed'; error: unknown };

/**
 * Many keys in many locales with one catalog write per locale. Each locale stands alone: all of
 * its keys are saved or none are, and a stale revision or bad key in one never blocks another.
 */
export async function saveTranslationBatch(
  cms: GlossaCmsRuntime,
  projectRef: ProjectRef,
  locales: Record<string, TranslationBatchLocale>,
  author?: ChangeAuthor,
): Promise<TranslationBatchResult[]> {
  const project = await resolveProject(cms, projectRef);
  const { contents } = await loadCatalogs(cms, project);
  const results: TranslationBatchResult[] = [];

  for (const [locale, change] of Object.entries(locales)) {
    try {
      if (!project.locales.includes(locale)) {
        throw new CatalogLocaleNotConfiguredError(locale);
      }

      const catalog = await saveCatalogWithPrecondition(
        cms,
        project,
        locale,
        applyValues(contents.get(locale) ?? {}, change.values),
        { ifMatch: change.expectedRevision },
        author,
      );

      results.push({
        locale,
        status: 'saved',
        revision: catalog.revision,
        keys: Object.keys(change.values).length,
      });
    } catch (error) {
      results.push({ locale, status: 'failed', error });
    }
  }

  return results;
}

function applyValues(
  content: CatalogContent,
  values: Record<string, string>,
): CatalogContent {
  return Object.entries(values).reduce(
    (next, [key, value]) =>
      setTranslationValue(next, parseTranslationKeyPath(key), value),
    content,
  );
}
