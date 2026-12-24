import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { hasCommittedWrite } from '../../domain/deploy-hook';
import { tokenAuthor } from '../../http/change-author';
import type { ProjectMachineContext } from '../../http/machine-http';
import { saveTranslationBatch } from '../../services/translation-batch.service';
import { describeError, McpScopeError, toToolError } from '../errors';
import type { McpServerHooks } from '../server';

const inputSchema = z.object({
  locales: z
    .record(
      z.string(),
      z.object({
        expectedRevision: z
          .string()
          .optional()
          .describe(
            'This locale’s revision from a prior list_catalogs/get_catalog/get_translation read. Omit only when the locale has no catalog yet (list_catalogs reports exists:false).',
          ),
        values: z
          .record(z.string(), z.string())
          .refine((values) => Object.keys(values).length > 0, {
            message: 'At least one key is required.',
          })
          .describe(
            'Dot-path key → exact value, e.g. {"nav.home": "Inicio", "nav.docs": "Documentación"}. Written verbatim.',
          ),
      }),
    )
    .refine((locales) => Object.keys(locales).length > 0, {
      message: 'At least one locale is required.',
    })
    .describe('Configured locale → its revision and the values to write.'),
});

export function registerSetTranslationsTool(
  server: McpServer,
  machine: ProjectMachineContext,
  hooks: McpServerHooks,
): void {
  server.registerTool(
    'set_translations',
    {
      title: 'Set many translations',
      description:
        'Create or replace several translation values, in one or more locales, in a single call. Prefer it over repeated set_translation calls. Each locale has its own expectedRevision and its own result: all of its keys are saved or none are, and a refused locale never blocks the others. Check every entry of "results"; for a CATALOG_REVISION_CONFLICT re-read that locale and retry only it. Keys not listed are left untouched. Requires catalog:write.',
      inputSchema,
    },
    async ({ locales }) => {
      try {
        if (!machine.canWriteCatalog) {
          throw new McpScopeError('Token lacks the catalog:write scope.');
        }

        const outcomes = await saveTranslationBatch(
          machine.cms,
          machine.project,
          locales,
          tokenAuthor(machine),
        );
        const saved = hasCommittedWrite(outcomes);

        if (saved) {
          hooks.onProjectChanged();
        }

        const results = outcomes.map((outcome) =>
          outcome.status === 'saved'
            ? outcome
            : { ...outcome, error: describeError(outcome.error) },
        );

        return {
          content: [{ type: 'text', text: JSON.stringify({ results }) }],
          ...(saved ? {} : { isError: true }),
        };
      } catch (error) {
        return toToolError(error);
      }
    },
  );
}
