import { buildSessionCookie } from '@forge-cms/auth';
import { getQuery, toWebRequest, type H3Event } from 'h3';

import { normalizeIdentity, type ExternalIdentity } from '../auth/identity';
import type { GlossaCmsRuntime } from '../cms/runtime';
import {
  buildTransactionClearCookie,
  buildTransactionCookie,
  isSafeReturnTo,
  readTransactionCookie,
  type OAuthTransaction,
} from '../auth/oauth-transaction-cookie';
import {
  buildAuthorizationUrl,
  discoverIssuer,
  exchangeCodeForTokens,
  fetchUserinfo,
} from '../auth/oidc-client';
import {
  deriveCodeChallengeS256,
  generateCodeVerifier,
  generateNonce,
  generateState,
} from '../auth/pkce';
import {
  isUserLinked,
  linkIdentityToUser,
  resolveOrLinkUser,
  UnverifiedEmailLinkError,
} from '../services/external-identity.service';
import { createSsoSession } from '../services/sso-session.service';
import {
  getAuthRuntimeForEvent,
  isSecureCookie,
  requireSameOriginUser,
  requireUser,
} from './auth-http';
import { getCloudflareEnv } from './env';

const DEV_AUTH_PROVIDER = 'dev-auth';

export type SsoErrorCode =
  | 'access_denied'
  | 'invalid_state'
  | 'expired_transaction'
  | 'token_exchange_failed'
  | 'userinfo_failed'
  | 'account_not_linked'
  | 'email_not_verified'
  | 'provider_unavailable'
  | 'sso_failed';

function redirectToSignin(
  code: SsoErrorCode,
  extraSetCookie?: string,
): Response {
  const response = new Response(null, {
    status: 302,
    headers: { location: `/signin?error=${code}` },
  });
  if (extraSetCookie) {
    response.headers.append('set-cookie', extraSetCookie);
  }
  return response;
}

function readStringQueryParam(event: H3Event, key: string): string | undefined {
  const value = getQuery(event)[key];
  return typeof value === 'string' && value ? value : undefined;
}

/** `GET /api/auth/sso/login` — starts the OIDC Authorization Code + PKCE flow against DevAuth. */
export async function sendSsoLogin(event: H3Event): Promise<Response> {
  const requestedReturnTo = readStringQueryParam(event, 'returnTo');
  const started = await startAuthorization(event, {
    returnTo: isSafeReturnTo(requestedReturnTo)
      ? requestedReturnTo
      : '/projects',
  });

  if (!started) {
    return redirectToSignin('provider_unavailable');
  }

  return new Response(null, {
    status: 302,
    headers: { location: started.url, 'set-cookie': started.cookie },
  });
}

/** `GET /api/auth/sso/link` — whether the signed-in user can link DevAuth, or already did. */
export async function readSsoLink(
  event: H3Event,
): Promise<{ available: boolean; linked: boolean }> {
  const user = await requireUser(event);
  const cms = await getAuthRuntimeForEvent(event);

  return {
    available: getSsoClient(event) !== null,
    linked: await isUserLinked(cms, DEV_AUTH_PROVIDER, user.id),
  };
}

/**
 * `POST /api/auth/sso/link` — starts the same flow for a user who is already signed in, to link the
 * identity that comes back to that account. A same-origin `POST`, unlike the sign-in, because it
 * changes an account: another site must not be able to start it. Returns the address to go to.
 */
export async function startSsoLink(event: H3Event): Promise<Response> {
  const user = await requireSameOriginUser(event);
  const started = await startAuthorization(event, {
    returnTo: '/projects',
    linkUserId: user.id,
  });

  if (!started) {
    return Response.json(
      {
        error: {
          code: 'PROVIDER_UNAVAILABLE',
          message: 'DevAuth is unavailable right now.',
        },
      },
      { status: 503 },
    );
  }

  return Response.json(
    { url: started.url },
    { headers: { 'set-cookie': started.cookie } },
  );
}

function getSsoClient(event: H3Event) {
  const env = getCloudflareEnv(event);
  const issuer = env.DEV_AUTH_ISSUER;
  const clientId = env.DEV_AUTH_CLIENT_ID;
  const redirectUri = env.DEV_AUTH_REDIRECT_URI;

  return issuer && clientId && redirectUri
    ? { issuer, clientId, redirectUri }
    : null;
}

/** The provider address to visit and the cookie that must go with it; `null` without a provider. */
async function startAuthorization(
  event: H3Event,
  purpose: Pick<OAuthTransaction, 'returnTo' | 'linkUserId'>,
): Promise<{ url: string; cookie: string } | null> {
  const client = getSsoClient(event);
  const discovery =
    client && (await discoverIssuer(client.issuer).catch(() => null));

  if (!discovery) return null;

  const state = generateState();
  const nonce = generateNonce();
  const codeVerifier = generateCodeVerifier();

  return {
    url: buildAuthorizationUrl({
      authorizationEndpoint: discovery.authorizationEndpoint,
      clientId: client.clientId,
      redirectUri: client.redirectUri,
      state,
      nonce,
      codeChallenge: await deriveCodeChallengeS256(codeVerifier),
    }),
    cookie: buildTransactionCookie(
      { state, nonce, codeVerifier, ...purpose },
      { secure: isSecureCookie(event) },
    ),
  };
}

/** `GET /api/auth/sso/callback` — validates the transaction, exchanges the code, links, and signs in. */
export async function sendSsoCallback(event: H3Event): Promise<Response> {
  const secure = isSecureCookie(event);
  const clearTxCookie = buildTransactionClearCookie({ secure });
  const transaction = readTransactionCookie(toWebRequest(event));

  const providerError = readStringQueryParam(event, 'error');
  if (providerError) {
    return redirectToSignin('access_denied', clearTxCookie);
  }

  if (!transaction) {
    return redirectToSignin('expired_transaction', clearTxCookie);
  }

  const returnedState = readStringQueryParam(event, 'state');
  const code = readStringQueryParam(event, 'code');
  if (!returnedState || returnedState !== transaction.state || !code) {
    return redirectToSignin('invalid_state', clearTxCookie);
  }

  const env = getCloudflareEnv(event);
  if (
    !env.DEV_AUTH_ISSUER ||
    !env.DEV_AUTH_CLIENT_ID ||
    !env.DEV_AUTH_CLIENT_SECRET ||
    !env.DEV_AUTH_REDIRECT_URI
  ) {
    return redirectToSignin('provider_unavailable', clearTxCookie);
  }

  const discovery = await discoverIssuer(env.DEV_AUTH_ISSUER).catch(() => null);
  if (!discovery) {
    return redirectToSignin('provider_unavailable', clearTxCookie);
  }

  const tokens = await exchangeCodeForTokens({
    tokenEndpoint: discovery.tokenEndpoint,
    clientId: env.DEV_AUTH_CLIENT_ID,
    clientSecret: env.DEV_AUTH_CLIENT_SECRET,
    code,
    redirectUri: env.DEV_AUTH_REDIRECT_URI,
    codeVerifier: transaction.codeVerifier,
  }).catch(() => null);
  if (!tokens) {
    return redirectToSignin('token_exchange_failed', clearTxCookie);
  }

  const userinfo = await fetchUserinfo(
    discovery.userinfoEndpoint,
    tokens.accessToken,
  ).catch(() => null);
  if (!userinfo) {
    return redirectToSignin('userinfo_failed', clearTxCookie);
  }

  let identity;
  try {
    identity = normalizeIdentity(userinfo);
  } catch {
    return redirectToSignin('userinfo_failed', clearTxCookie);
  }

  try {
    const cms = await getAuthRuntimeForEvent(event);

    if (transaction.linkUserId) {
      return await finishSsoLink(
        event,
        cms,
        identity,
        transaction.linkUserId,
        clearTxCookie,
      );
    }

    const user = await resolveOrLinkUser(cms, DEV_AUTH_PROVIDER, identity);

    if (!user) {
      return redirectToSignin('account_not_linked', clearTxCookie);
    }

    const { token } = await createSsoSession(cms, user.id, DEV_AUTH_PROVIDER);

    const response = new Response(null, {
      status: 302,
      headers: { location: transaction.returnTo },
    });
    response.headers.append('set-cookie', clearTxCookie);
    response.headers.append(
      'set-cookie',
      buildSessionCookie(token, { secure }),
    );
    return response;
  } catch (error) {
    return redirectToSignin(
      error instanceof UnverifiedEmailLinkError
        ? 'email_not_verified'
        : 'sso_failed',
      clearTxCookie,
    );
  }
}

/** The browser must still be signed in to the account that asked for the link. */
async function finishSsoLink(
  event: H3Event,
  cms: GlossaCmsRuntime,
  identity: ExternalIdentity,
  linkUserId: string,
  clearTxCookie: string,
): Promise<Response> {
  const user = await requireUser(event);
  const linked =
    user.id === linkUserId &&
    (await linkIdentityToUser(cms, DEV_AUTH_PROVIDER, identity, user.id));

  return new Response(null, {
    status: 302,
    headers: {
      location: `/projects?devauth=${linked ? 'linked' : 'in-use'}`,
      'set-cookie': clearTxCookie,
    },
  });
}
