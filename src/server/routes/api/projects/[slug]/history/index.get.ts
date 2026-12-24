import { eventHandler, getQuery } from 'h3';

import { requireUser } from '../../../../../http/auth-http';
import {
  getProjectSlug,
  sendCatalogError,
} from '../../../../../http/catalog-http';
import { getRuntimeForEvent } from '../../../../../http/project-http';
import { listCatalogChanges } from '../../../../../services/catalog-history.service';

/** The project's changes, newest first (`?page=2`). Any signed-in role, like the catalogs. */
export default eventHandler(async (event) => {
  try {
    await requireUser(event);
    const cms = await getRuntimeForEvent(event);
    const page = Number(getQuery(event)['page']);

    return await listCatalogChanges(
      cms,
      getProjectSlug(event),
      Number.isInteger(page) && page > 0 ? page : 1,
    );
  } catch (error) {
    return sendCatalogError(event, error);
  }
});
