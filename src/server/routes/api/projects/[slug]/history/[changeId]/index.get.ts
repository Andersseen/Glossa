import { eventHandler } from 'h3';

import { requireUser } from '../../../../../../http/auth-http';
import {
  getHistoryChangeId,
  getProjectSlug,
  sendHistoryError,
} from '../../../../../../http/catalog-http';
import { getRuntimeForEvent } from '../../../../../../http/project-http';
import { readCatalogChange } from '../../../../../../services/catalog-history.service';

/** One change with all its texts. Any signed-in role, like the list. */
export default eventHandler(async (event) => {
  try {
    await requireUser(event);
    const cms = await getRuntimeForEvent(event);
    const change = await readCatalogChange(
      cms,
      getProjectSlug(event),
      getHistoryChangeId(event),
    );

    return { change };
  } catch (error) {
    return sendHistoryError(event, error);
  }
});
