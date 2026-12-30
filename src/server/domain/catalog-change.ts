import {
  CatalogTooLargeError,
  storedBytes,
  type CatalogContent,
} from './catalog';
import {
  deleteTranslationValue,
  setTranslationValue,
} from './translation-path';

/** Who made a change: a signed-in person, or a project access token (machine API and MCP). */
export type ChangeAuthor = { type: 'person' | 'token'; name: string };

/** One text that a write changed. `null` means that the key did not exist on that side. */
export type TextChange = {
  path: string[];
  before: string | null;
  after: string | null;
};

/** Every text that differs between two versions of a catalog, in the order it is stored. */
export function diffCatalogs(
  before: CatalogContent,
  after: CatalogContent,
): TextChange[] {
  const previous = collectTexts(before);
  const next = collectTexts(after);
  const changes: TextChange[] = [];

  for (const [id, { path, value }] of previous) {
    const now = next.get(id)?.value ?? null;
    if (now !== value) changes.push({ path, before: value, after: now });
  }

  for (const [id, { path, value }] of next) {
    if (!previous.has(id)) changes.push({ path, before: null, after: value });
  }

  return changes;
}

/** Leaves room in a 2,000,000 byte D1 row for the other columns of a history entry. */
const MAX_ENTRY_BYTES = 1_950_000;

/**
 * Shares out the changes of one write among as many history entries as it takes for each to fit in a
 * database row. Almost always one: only rewriting about 1 MB of texts at once needs more.
 */
export function splitIntoEntries(changes: TextChange[]): TextChange[][] {
  const entries: TextChange[][] = [];
  let free = 0;

  for (const change of changes) {
    const size = storedBytes(change) + 1;

    if (size > MAX_ENTRY_BYTES) {
      throw new CatalogTooLargeError(
        `The text at "${change.path.join('.')}" is too large to be saved with its history.`,
      );
    }

    if (size > free) {
      entries.push([]);
      free = MAX_ENTRY_BYTES;
    }

    entries.at(-1)?.push(change);
    free -= size;
  }

  return entries;
}

/**
 * Puts the texts of one change back as they were and leaves every other text alone, including those
 * edited since. Added keys go first, so a text that had become a group can take its place back.
 */
export function revertTextChanges(
  content: CatalogContent,
  changes: readonly TextChange[],
): CatalogContent {
  let next = content;

  for (const { path, before } of changes) {
    if (before === null) next = deleteTranslationValue(next, path);
  }

  for (const { path, before } of changes) {
    if (before !== null) next = setTranslationValue(next, path, before);
  }

  return next;
}

type StoredText = { path: string[]; value: string };

/** Keyed by the encoded path: a stored segment may itself contain a dot. */
function collectTexts(
  node: CatalogContent,
  parent: string[] = [],
  texts = new Map<string, StoredText>(),
): Map<string, StoredText> {
  for (const [segment, value] of Object.entries(node)) {
    const path = [...parent, segment];

    if (typeof value === 'string') {
      texts.set(JSON.stringify(path), { path, value });
    } else {
      collectTexts(value, path, texts);
    }
  }

  return texts;
}
