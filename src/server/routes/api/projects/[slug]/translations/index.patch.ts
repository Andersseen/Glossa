import { eventHandler, readBody } from 'h3';

import { requireWriteUser } from '../../../../../http/auth-http';
import { getProjectSlug } from '../../../../../http/catalog-http';
import { personAuthor } from '../../../../../http/change-author';
import { getRuntimeForEvent } from '../../../../../http/project-http';
import { scheduleDeployHookAfterWrites } from '../../../../../http/deploy-hook-http';
import {
  sendTranslationError,
  setTranslationWriteStatus,
} from '../../../../../http/translation-http';
import { updateTranslationKey } from '../../../../../services/translation-workspace.service';

/** One key, only the locales that actually changed — never a whole catalog from the workspace. */
export default eventHandler(async (event) => {
  try {
    const user = await requireWriteUser(event);
    const cms = await getRuntimeForEvent(event);
    const body = await readBody(event);
    const slug = getProjectSlug(event);
    const response = await updateTranslationKey(
      cms,
      slug,
      body ?? {},
      personAuthor(user),
    );

    // One logical edit → at most one static rebuild, however many locales it touched.
    scheduleDeployHookAfterWrites(event, cms, slug, response.results);

    return setTranslationWriteStatus(event, response);
  } catch (error) {
    return sendTranslationError(event, error);
  }
});
