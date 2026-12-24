import type { CatalogRecord } from './catalog';
import { exportCatalog, exportProject } from './catalog-export';
import type { Project } from './project';

const project = {
  id: 'p1',
  slug: 'volt-ui',
  name: 'Volt UI',
  sourceLocale: 'en',
  locales: ['en', 'es', 'uk'],
} as Project;

const catalog = (locale: string, home: string) =>
  ({
    id: locale,
    locale,
    content: { nav: { home } },
  }) as unknown as CatalogRecord;

describe('catalog export', () => {
  it('exports one locale as the plain catalog the importer accepts', () => {
    const file = exportCatalog(project, catalog('es', 'Inicio'));

    expect(file.filename).toBe('volt-ui.es.json');
    expect(JSON.parse(file.body)).toEqual({ nav: { home: 'Inicio' } });
  });

  it('exports the project settings and every stored catalog, without internal ids', () => {
    const file = exportProject(project, [
      catalog('en', 'Home'),
      catalog('es', 'Inicio'),
    ]);

    expect(file.filename).toBe('volt-ui.json');
    expect(JSON.parse(file.body)).toEqual({
      project: {
        slug: 'volt-ui',
        name: 'Volt UI',
        sourceLocale: 'en',
        locales: ['en', 'es', 'uk'],
      },
      catalogs: {
        en: { nav: { home: 'Home' } },
        es: { nav: { home: 'Inicio' } },
      },
    });
  });
});
