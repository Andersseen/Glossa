import type { CatalogContent, CatalogRecord } from './catalog';
import type { Project } from './project';

export type ExportFile = { filename: string; body: string };

/** One locale, exactly as public delivery and the importer read it, indented for people. */
export function exportCatalog(
  project: Project,
  catalog: CatalogRecord,
): ExportFile {
  return {
    filename: `${project.slug}.${catalog.locale}.json`,
    body: toJson(catalog.content),
  };
}

/** The whole project in one file: its settings and every catalog that exists. */
export function exportProject(
  project: Project,
  catalogs: CatalogRecord[],
): ExportFile {
  const contents: Record<string, CatalogContent> = {};

  for (const catalog of catalogs) {
    contents[catalog.locale] = catalog.content;
  }

  return {
    filename: `${project.slug}.json`,
    body: toJson({
      project: {
        slug: project.slug,
        name: project.name,
        sourceLocale: project.sourceLocale,
        locales: project.locales,
      },
      catalogs: contents,
    }),
  };
}

function toJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
