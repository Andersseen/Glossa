import { eventHandler, setResponseStatus } from 'h3';

import { InvalidTranslationKeyError } from '../../../../../../domain/translation-path';
import { requireWriteUser } from '../../../../../../http/auth-http';
import {
  getHistoryChangeId,
  getProjectSlug,
  sendCatalogError,
} from '../../../../../../http/catalog-http';
import { personAuthor } from '../../../../../../http/change-author';
import { scheduleProjectDeployHook } from '../../../../../../http/deploy-hook-http';
import { getRuntimeForEvent } from '../../../../../../http/project-http';
import { CatalogChangeNotFoundError } from '../../../../../../services/catalog-history.service';
import { restoreCatalogChange } from '../../../../../../services/catalog-restore.service';

export default eventHandler(async (event) => {
  try {
    const user = await requireWriteUser(event);
    const cms = await getRuntimeForEvent(event);
    const slug = getProjectSlug(event);
    const result = await restoreCatalogChange(
      cms,
      slug,
      getHistoryChangeId(event),
      personAuthor(user),
    );

    if (result.restored) {
      scheduleProjectDeployHook(event, cms, { slug });
    }

    return result;
  } catch (error) {
    if (error instanceof CatalogChangeNotFoundError) {
      setResponseStatus(event, 404);
      return { error: { code: error.code, message: error.message } };
    }

    // The old text cannot go back: its key is a group now, or the other way round.
    if (error instanceof InvalidTranslationKeyError) {
      setResponseStatus(event, 409);
      return {
        error: {
          code: 'CATALOG_RESTORE_BLOCKED',
          message:
            'A previous text cannot go back: its key now has keys inside it, or sits inside another text.',
        },
      };
    }

    return sendCatalogError(event, error);
  }
});
