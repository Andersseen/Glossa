import {
  getRequestHeader,
  getRequestURL,
  sendRedirect,
  setResponseHeader,
  type H3Event,
} from 'h3';

/**
 * Sends each page request to where its session allows *before* anything is drawn: `/` has no screen
 * of its own, and the ones under `/projects` need a valid session. Navigation inside the application
 * does not pass through here; there the client and the API's `401` do the same.
 *
 * Returns `true` when it has answered: the development server needs that to stop there.
 */
export async function guardPage(event: H3Event): Promise<true | undefined> {
  if (event.method !== 'GET' && event.method !== 'HEAD') return undefined;

  const { pathname, search } = getRequestURL(event);
  const isHome = pathname === '/';
  const isPrivate =
    pathname === '/projects' || pathname.startsWith('/projects/');
  if (!isHome && !isPrivate) return undefined;

  // The answer depends on the cookie, so nobody else may be given this copy.
  setResponseHeader(event, 'cache-control', 'private, no-store');

  const signedIn = await hasSession(event);
  if (signedIn && !isHome) return undefined;

  const signin = isHome
    ? '/signin'
    : `/signin?redirect=${encodeURIComponent(pathname + search)}`;
  await sendRedirect(event, signedIn ? '/projects' : signin);
  return true;
}

/**
 * Asks the API instead of reading the cookie, so an expired, revoked or forged one is no session.
 * In a build that is an internal call (`event.fetch`). `pnpm dev` keeps pages and API in separate
 * processes, each with its own in-memory data, so there it is a real request.
 */
async function hasSession(event: H3Event): Promise<boolean> {
  const cookie = getRequestHeader(event, 'cookie');
  if (!cookie) return false;

  const path = '/api/auth/me';
  const init = { headers: { cookie } };
  const response = await (event.fetch
    ? event.fetch(path, init)
    : fetch(new URL(path, getRequestURL(event)), init));

  if (response.ok) return true;
  if (response.status === 401) return false;
  throw new Error(`The session check answered ${response.status}.`);
}
