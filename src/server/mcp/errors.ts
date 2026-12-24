import {
  CatalogLocaleNotConfiguredError,
  CatalogNotFoundError,
  CatalogRevisionConflictError,
} from '../services/catalog.service';
import {
  TranslationLifecycleConflictError,
  TranslationNotFoundError,
} from '../services/translation-lifecycle.service';
import { CatalogValidationError } from '../domain/catalog';
import {
  InvalidTranslationKeyError,
  TranslationKeyCollisionError,
} from '../domain/translation-path';

export class McpScopeError extends Error {
  readonly code = 'INVALID_SCOPE';

  constructor(message: string) {
    super(message);
  }
}

type McpToolResult = {
  content: { type: 'text'; text: string }[];
  isError: true;
};

type McpErrorDescription = { code: string; message: string } & Record<
  string,
  unknown
>;

/**
 * Maps the shared catalog/translation domain errors (the same ones the human UI and Machine API
 * already surface) into the brief's small, stable MCP error-code set — one place, reused by every
 * tool, so a code is never invented per call site and nothing raw (SQL, Forge internals, stack
 * traces) ever reaches the client. Anything not recognized here is rethrown — the SDK turns an
 * uncaught tool-handler error into its own generic tool error result.
 */
export function toToolError(error: unknown): McpToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(describeError(error)) }],
    isError: true,
  };
}

/** The same mapping as plain data, for a tool that reports several outcomes in one result. */
export function describeError(error: unknown): McpErrorDescription {
  if (error instanceof McpScopeError) {
    return describe(error.code, error.message);
  }

  if (error instanceof CatalogLocaleNotConfiguredError) {
    return describe('LOCALE_NOT_CONFIGURED', error.message);
  }

  if (error instanceof CatalogNotFoundError) {
    return describe('CATALOG_NOT_FOUND', error.message);
  }

  if (error instanceof TranslationNotFoundError) {
    return describe('TRANSLATION_NOT_FOUND', error.message);
  }

  if (error instanceof CatalogRevisionConflictError) {
    return describe('CATALOG_REVISION_CONFLICT', error.message, {
      currentRevision: error.currentRevision,
    });
  }

  if (error instanceof TranslationLifecycleConflictError) {
    return describe('CATALOG_REVISION_CONFLICT', error.message, {
      conflicts: error.conflicts,
    });
  }

  if (error instanceof InvalidTranslationKeyError) {
    return describe('INVALID_TRANSLATION_KEY', error.message);
  }

  if (error instanceof TranslationKeyCollisionError) {
    return describe('TRANSLATION_KEY_COLLISION', error.message);
  }

  if (error instanceof CatalogValidationError) {
    return describe('INVALID_TRANSLATION_VALUE', error.message);
  }

  throw error;
}

function describe(
  code: string,
  message: string,
  extra?: Record<string, unknown>,
): McpErrorDescription {
  return { code, message, ...extra };
}
