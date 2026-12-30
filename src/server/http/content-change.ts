import type { H3Event } from 'h3';

import type { GlossaCmsRuntime } from '../cms/runtime';
import { hasCommittedWrite } from '../domain/deploy-hook';
import { deleteExpiredChanges } from '../services/catalog-history.service';
import { announceProjectChange } from '../services/deploy-hook.service';
import { getProjectBySlug } from '../services/project.service';
import { runInBackground } from './background';

/**
 * What follows one successful *logical* content change: the project's static sites are rebuilt and
 * history past its time is cleared. A route calls this once per operation, never per catalog
 * written, so a rename across three locales or a three-file import is one rebuild, not three, and so
 * is a burst of separate changes (see `announceProjectChange`). Runs in the background (see
 * `runInBackground`): the response never waits for it, and no failure here reaches the change that
 * already succeeded.
 */
export function afterContentChange(
  event: H3Event,
  cms: GlossaCmsRuntime,
  project: { id: string } | { slug: string },
): void {
  runInBackground(
    event,
    (async () => {
      const { id } =
        'id' in project ? project : await getProjectBySlug(cms, project.slug);

      // Side by side, so that neither waits for the other nor stops it by failing.
      await Promise.allSettled([
        announceProjectChange(cms, { id }),
        deleteExpiredChanges(cms, id),
      ]);
    })(),
  );
}

/**
 * `afterContentChange` for an operation whose response lists per-catalog results: only when at least
 * one catalog was actually written (see `hasCommittedWrite`), so a refused or fully-conflicted write
 * is followed by nothing.
 */
export function afterCatalogWrites(
  event: H3Event,
  cms: GlossaCmsRuntime,
  projectSlug: string,
  results: readonly { status: string }[],
): void {
  if (hasCommittedWrite(results)) {
    afterContentChange(event, cms, { slug: projectSlug });
  }
}
