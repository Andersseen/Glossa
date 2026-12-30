import { eventHandler } from 'h3';

import { requireWriteUser } from '../../../../../http/auth-http';
import { deleteCatalog } from '../../../../../services/catalog.service';
import {
  getCatalogLocale,
  getProjectSlug,
  sendCatalogError,
} from '../../../../../http/catalog-http';
import { personAuthor } from '../../../../../http/change-author';
import { getRuntimeForEvent } from '../../../../../http/project-http';
import { afterContentChange } from '../../../../../http/content-change';

export default eventHandler(async (event) => {
  try {
    const user = await requireWriteUser(event);
    const cms = await getRuntimeForEvent(event);
    const slug = getProjectSlug(event);
    const catalog = await deleteCatalog(
      cms,
      slug,
      getCatalogLocale(event),
      personAuthor(user),
    );

    afterContentChange(event, cms, { slug });

    return { catalog };
  } catch (error) {
    return sendCatalogError(event, error);
  }
});
