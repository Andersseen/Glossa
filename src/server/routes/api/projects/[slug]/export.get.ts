import { eventHandler, getQuery, setHeader } from 'h3';

import {
  exportCatalog,
  exportProject,
} from '../../../../domain/catalog-export';
import { requireUser } from '../../../../http/auth-http';
import {
  getProjectSlug,
  sendCatalogError,
} from '../../../../http/catalog-http';
import { getRuntimeForEvent } from '../../../../http/project-http';
import { getCatalog, listCatalogs } from '../../../../services/catalog.service';
import { getProjectBySlug } from '../../../../services/project.service';

/** Downloads one catalog (`?locale=es`) or, without it, the whole project. Any signed-in role. */
export default eventHandler(async (event) => {
  try {
    await requireUser(event);
    const cms = await getRuntimeForEvent(event);
    const project = await getProjectBySlug(cms, getProjectSlug(event));
    const { locale } = getQuery(event);

    const file =
      typeof locale === 'string'
        ? exportCatalog(project, await getCatalog(cms, project, locale))
        : exportProject(project, await listCatalogs(cms, project));

    setHeader(event, 'Content-Type', 'application/json; charset=utf-8');
    // Slugs and locales are validated on write to letters, digits and hyphens.
    setHeader(
      event,
      'Content-Disposition',
      `attachment; filename="${file.filename}"`,
    );
    setHeader(event, 'Cache-Control', 'no-store');

    return file.body;
  } catch (error) {
    return sendCatalogError(event, error);
  }
});
