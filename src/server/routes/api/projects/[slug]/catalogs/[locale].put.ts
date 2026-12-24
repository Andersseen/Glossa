import { eventHandler, readBody } from 'h3';

import { requireWriteUser } from '../../../../../http/auth-http';
import { saveCatalogWithPrecondition } from '../../../../../services/catalog.service';
import {
  getCatalogLocale,
  getProjectSlug,
  sendCatalogError,
} from '../../../../../http/catalog-http';
import { personAuthor } from '../../../../../http/change-author';
import { getRuntimeForEvent } from '../../../../../http/project-http';
import { scheduleProjectDeployHook } from '../../../../../http/deploy-hook-http';

/**
 * `expectedRevision` is the revision the editor loaded. Without it the request can only create the
 * catalog, so an editor opened before someone else's change never overwrites that change.
 */
export default eventHandler(async (event) => {
  try {
    const user = await requireWriteUser(event);
    const cms = await getRuntimeForEvent(event);
    const body = await readBody(event);
    const slug = getProjectSlug(event);
    const catalog = await saveCatalogWithPrecondition(
      cms,
      slug,
      getCatalogLocale(event),
      body?.content,
      typeof body?.expectedRevision === 'string'
        ? { ifMatch: body.expectedRevision }
        : { ifNoneMatchAny: true },
      personAuthor(user),
    );

    scheduleProjectDeployHook(event, cms, { slug });

    return { catalog };
  } catch (error) {
    return sendCatalogError(event, error);
  }
});
