import { UniqueConstraintError } from '@forge-cms/runtime';

import { sha256Base64Url } from '../auth/encoding';
import type { GlossaCmsRuntime } from '../cms/runtime';

const ATTEMPTS_COLLECTION = 'signin_attempts';
const WAIT_MS = 15 * 60 * 1000;
const MAX_ACCOUNT_FAILURES = 5;
const MAX_ADDRESS_FAILURES = 20;
const MAX_WRITE_TRIES = 25;
const EXPIRED_ROWS_PER_CLEANUP = 20;

export type SigninAttempt =
  | { allowed: true; succeeded: () => Promise<void> }
  | { allowed: false; retryAfterSeconds: number };

/**
 * Asks whether a password may be tried now: not after 5 failures in a row on the account, nor after
 * 20 from the address, until 15 minutes pass since the last one. The attempt is counted *before* the
 * password is checked and given back by `succeeded()`, so guesses that arrive together cannot all
 * slip through. An account that does not exist is limited the same way, which reveals nothing.
 *
 * Only password sign-in asks: DevAuth keeps working while an account or address waits.
 */
export async function startSigninAttempt(
  cms: GlossaCmsRuntime,
  { email, address }: { email: string; address: string | undefined },
): Promise<SigninAttempt> {
  const accountKey = await hashKey(cms, `account:${email.toLowerCase()}`);
  const addressKey = address
    ? await hashKey(cms, `address:${toNetwork(address)}`)
    : undefined;

  if (addressKey) {
    const wait = await countAttempt(cms, addressKey, MAX_ADDRESS_FAILURES);
    if (wait > 0) return refuse(wait);
  }

  const wait = await countAttempt(cms, accountKey, MAX_ACCOUNT_FAILURES);

  if (wait > 0) {
    // No password was tried, so the address is not charged for it.
    if (addressKey) await updateFailures(cms, addressKey, (n) => n - 1);
    return refuse(wait);
  }

  return {
    allowed: true,
    succeeded: async () => {
      await updateFailures(cms, accountKey, () => 0);
      if (addressKey) await updateFailures(cms, addressKey, (n) => n - 1);
    },
  };
}

function refuse(waitMs: number): SigninAttempt {
  return { allowed: false, retryAfterSeconds: Math.ceil(waitMs / 1000) };
}

/** Counts one more attempt and returns 0, or returns how long to wait and counts nothing. */
async function countAttempt(
  cms: GlossaCmsRuntime,
  key: string,
  maxFailures: number,
): Promise<number> {
  for (let tries = 0; tries < MAX_WRITE_TRIES; tries += 1) {
    const now = Date.now();
    const row = await findRow(cms, key);

    if (!row) {
      if (await createRow(cms, key, now)) return 0;
      continue;
    }

    const wait = row.lastAttemptAt + WAIT_MS - now;
    if (wait > 0 && row.failures >= maxFailures) return wait;

    const failures = wait > 0 ? row.failures + 1 : 1;
    if (await replaceRow(cms, row, { failures, lastAttemptAt: now })) return 0;
  }

  // Too many simultaneous attempts to count this one: refuse it rather than let it go uncounted.
  return 1000;
}

async function updateFailures(
  cms: GlossaCmsRuntime,
  key: string,
  change: (failures: number) => number,
): Promise<void> {
  for (let tries = 0; tries < MAX_WRITE_TRIES; tries += 1) {
    const row = await findRow(cms, key);
    if (!row) return;

    const failures = Math.max(0, change(row.failures));
    const { lastAttemptAt } = row;
    if (await replaceRow(cms, row, { failures, lastAttemptAt })) return;
  }
}

type AttemptRow = { id: string; failures: number; lastAttemptAt: number };

function findRow(
  cms: GlossaCmsRuntime,
  key: string,
): Promise<AttemptRow | null> {
  return cms.findOne({ collection: ATTEMPTS_COLLECTION, where: { key } });
}

/** `false` when a simultaneous attempt created the row first. */
async function createRow(
  cms: GlossaCmsRuntime,
  key: string,
  now: number,
): Promise<boolean> {
  try {
    await cms.create({
      collection: ATTEMPTS_COLLECTION,
      data: { key, failures: 1, lastAttemptAt: now },
    });
  } catch (error) {
    if (error instanceof UniqueConstraintError) return false;
    throw error;
  }

  // Only a new row makes the table grow, so this is where expired ones are cleared.
  await deleteExpiredRows(cms, now);
  return true;
}

/** `false` when the row changed since it was read. */
async function replaceRow(
  cms: GlossaCmsRuntime,
  row: AttemptRow,
  next: Omit<AttemptRow, 'id'>,
): Promise<boolean> {
  const { failures, lastAttemptAt } = row;
  const { applied } = await cms.adapters.database.updateIf(
    ATTEMPTS_COLLECTION,
    row.id,
    next,
    { targetMatches: { failures, lastAttemptAt } },
  );
  return applied;
}

async function deleteExpiredRows(
  cms: GlossaCmsRuntime,
  now: number,
): Promise<void> {
  const { database } = cms.adapters;
  const expired = { lastAttemptAt: { lte: now - WAIT_MS } };
  const rows = await database.findMany({
    collection: ATTEMPTS_COLLECTION,
    where: expired,
    limit: EXPIRED_ROWS_PER_CLEANUP,
  });

  if (rows.length === 0) return;

  await database.atomicWrite(
    rows.map((row) => ({
      type: 'deleteIf',
      collection: ATTEMPTS_COLLECTION,
      id: String(row['id']),
      condition: { targetMatches: expired },
    })),
  );
}

/** Keyed with the auth secret, so a leaked table cannot be matched against a list of emails. */
function hashKey(cms: GlossaCmsRuntime, value: string): Promise<string> {
  return sha256Base64Url(`${cms.config.env?.AUTH_SECRET ?? ''}:${value}`);
}

/** An IPv6 customer owns a whole /64, so its first four groups are the address that counts. */
function toNetwork(address: string): string {
  if (!address.includes(':') || address.includes('.')) return address;

  const [head = '', tail] = address.toLowerCase().split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const zeros = Array<string>(Math.max(0, 8 - start.length - end.length));
  const groups =
    tail === undefined ? start : [...start, ...zeros.fill('0'), ...end];

  return groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':');
}
