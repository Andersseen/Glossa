# Architecture

Glossa is currently a single Analog.js application. Analog provides the Angular UI, server rendering, and API route layer.

```text
Angular / Analog UI
  -> Glossa API
  -> Glossa services and domain
  -> ForgeCMS runtime
  -> Cloudflare D1
```

## Boundaries

The UI should call Glossa-owned API routes or application services. It should not access D1 or ForgeCMS adapters directly.

API route handlers should stay thin: parse the request, authenticate when authentication exists, call a service/domain operation, and serialize a response.

Business logic belongs in Glossa domain/services, not Angular components and not HTTP handlers.

## Authentication

DevAuth (an external, already-deployed OAuth 2.1/OIDC provider) is Glossa's primary
interactive login. DevAuth answers "who is this"; Glossa's own `users` collection
(`admin`/`editor`/`viewer`) answers "what may they do" and stays authoritative.

```text
Browser
  -> GET /api/auth/sso/login        (state, nonce, PKCE S256; short-lived HttpOnly
                                      glossa_oauth_tx cookie)
  -> DevAuth authorize endpoint      (existing DevAuth provider session -> no
                                      credential prompt)
  -> GET /api/auth/sso/callback      (server-side code exchange, DevAuth userinfo)
  -> identity resolved: issuer/provider + subject
       -> existing `external_identities` mapping, or
       -> first-time link to an existing Glossa user with the same email
          (admin/editor accounts only if DevAuth verified that email), or
       -> a new user provisioned from the identity (first ever -> admin,
          afterwards -> viewer)
  -> Glossa's own opaque session created (sso_sessions, SHA-256 token hash only)
  -> HttpOnly forge_session cookie
  -> /projects
```

DevAuth's access/refresh/ID tokens are discarded immediately after the `userinfo` call —
they are never persisted, never reach Angular, and never become Glossa's session.

The trust boundary is deliberate: DevAuth decides _who may hold an identity_ (it applies a
signup allowlist to every account-creation path and fails closed), so Glossa provisions a
user for any identity it vouches for rather than running a second gate on the same question.
Glossa decides _what that person may do_ — the role on their local user row, which DevAuth
can neither set nor influence.

**`email_verified` matters in one place only: inheriting an account that can write.** An
unverified email still signs in, still gets a new `viewer`, and still adopts an existing
`viewer`. It never adopts an existing `admin` or `editor`: the sign-in is refused with
`email_not_verified`. That person signs in with their Glossa password and chooses "Link DevAuth",
which proves they own both. Identities already linked are found by issuer and subject, so this
check never touches them. Linking (`/api/auth/sso/link`) requires a same-origin request and a
signed-in user, whose id travels in the signed transaction cookie; the callback only links while
that same user is still signed in, and an identity that belongs to another account is refused.

**The server decides where a page request goes** (`src/server/http/page-access.ts`): `/` leads to
`/projects` or `/signin`, and anything under `/projects` without a valid session leads to
`/signin?redirect=…`, before any screen is drawn. Those answers are `private, no-store`.

**Password sign-in is limited** (`src/server/services/signin-limits.service.ts`): five wrong
passwords in a row on one account, or twenty from one address, and that account or address waits
15 minutes (`429 TOO_MANY_ATTEMPTS` with `Retry-After`). Attempts are counted before the password
is checked, so simultaneous guesses cannot slip past. The counters live in `signin_attempts`,
keyed by a hash: neither the email nor the address is stored. The answer is the same whether or
not the account exists. DevAuth sign-in is not affected, so nobody can be locked out of it.

`CompositeAuthAdapter([GlossaSsoAuthAdapter, UsersCollectionAuthAdapter, ApiKeyAuthAdapter])`
(`src/server/cms/runtime.ts`) is the single auth boundary every protected route already
calls through `requireAuth`/`requireWriteUser` — routes never branch on which strategy
authenticated the request. `GlossaSsoAuthAdapter.canHandleToken` recognizes the
`glossa_sso_...` prefix; a Forge password-signed token routes to
`UsersCollectionAuthAdapter`; a project access token (`glossa_<id>_<secret>`) routes to
`ApiKeyAuthAdapter`, each via a cheap synchronous format check so a token that isn't theirs
never costs a database round trip. Local email/password sign-in remains available as a
break-glass fallback if DevAuth is unavailable.

See `src/server/auth/` for the OIDC protocol boundary (discovery, PKCE, token exchange,
userinfo — no ID-token decoding; identity comes from an authenticated `userinfo` call
only) and `.env.example`/README.md for the required `DEV_AUTH_*` configuration.

ForgeCMS is infrastructure for Glossa. It provides generic CMS/data capabilities under the product, but its generic CRUD API is not Glossa's external API contract.

## Machine authentication and the machine API

A project such as Volt UI can hold a Glossa-issued **project access token** — a machine
credential, scoped to exactly one project, that lets an AI coding agent, CI process, or
developer tool discover the project and read/write its catalogs without a human browser
session. See `docs/MACHINE_API.md` for the full HTTP contract and agent-facing usage guide.

```text
HUMAN                                  MACHINE
  |                                       |
DevAuth SSO / password              GLOSSA_PROJECT_TOKEN
  |                                       |
Glossa UI                          Glossa Machine API  (/api/machine/v1/*)
  |                                       |
projects/catalogs  <---- CatalogService ----> scoped project (from token metadata)
```

**Tokens are Forge's own `ApiKeyAuthAdapter`** (`@forge-cms/auth`), instantiated with the
Glossa-specific prefix `glossa` (`PROJECT_TOKEN_PREFIX`, `src/server/cms/runtime.ts`) and
bound to the same D1/in-memory database as everything else via `apiKeyDatabase` in the
runtime env. Glossa does not implement its own token crypto, hashing, or storage — Forge
already generates the secret with Web Crypto, stores only a SHA-256 digest, and returns the
plaintext exactly once. `getProjectApiKeyAdapter(runtime)` (mirroring the existing
`getPasswordAuthAdapter`) is the one place Glossa reaches into that adapter directly, for the
create/list/get/revoke/delete operations `CompositeAuthAdapter` deliberately does not expose.

**Project binding is authorization-relevant metadata, not the plaintext token.** Every
created token carries `metadata: { projectId, projectSlug }`; only `projectId` (immutable)
is ever used to decide access — `projectSlug` is a display-only snapshot. `ApiKeyAuthAdapter`
is authored as a _generic_ Forge primitive with no notion of "project," so `_forge_api_keys`
is a single, app-wide collection: `src/server/services/project-token.service.ts` filters
every list by `metadata.projectId === project.id` and verifies that same match before any
revoke/delete — the IDOR guard that keeps an admin on project A from touching a token that
happens to belong to project B, even by guessing its id.

**Scopes are `catalog:read`/`catalog:write` only**, whitelisted by
`src/server/domain/project-token.ts` — a Glossa endpoint never lets a client hand Forge an
arbitrary scope string. `catalog:write` always implies `catalog:read`; the normalization
happens once, at token creation, so authorization checks stay a plain `hasScope`/
`hasAnyScope` call (`@forge-cms/auth`) with no extra "implies" branching at request time.

**`requireProjectMachineContext`** (`src/server/http/machine-http.ts`) is the one machine
auth boundary every `/api/machine/v1/*` route calls through. It authenticates via the same
`CompositeAuthAdapter`, then explicitly requires `role === 'machine'` — a human session that
happens to authenticate through the same composite is still rejected here, so a browser
cookie can never double as a machine credential. It reads `projectId` only from the token's
own trusted `metadata`, resolves the project, and returns scope helpers the routes use before
touching `CatalogService`. Machine writes reuse the exact same `CatalogService` a human save
does — same content validation, same configured-locale check, same project/locale/namespace
identity rules; there is no separate, looser write path for machines.

**Optimistic concurrency** is a `revision` column on `catalogs` (`src/server/cms/collections/
catalogs.ts`), regenerated by `CatalogService` on _every_ write — human UI save or machine
API write alike, so a stale reader is always detectable regardless of who wrote last. Every
write goes through `saveCatalogWithPrecondition` with the revision the caller read. The check is
part of the SQL statement that writes (`updateIf`), so when several writers start from the same
revision exactly one is saved and the others get `CatalogRevisionConflictError` (`412`); two
simultaneous creations behave the same way. The machine API surfaces the revision as a standard
`ETag`/`If-Match` pair; the human routes take `expectedRevision` in the body. The JSON editor
shows the conflict and keeps the user's text next to the latest version.

**Project deletion revokes every token bound to it** (`revokeAllProjectTokens`, called from
`project.service.ts`'s `deleteProject`) — a token can never remain usable against project
metadata that no longer resolves to anything.

**Project deletion is a project-owned, ordered operation, not a transaction.** `deleteProject`
revokes the project's tokens, deletes each catalog through the Forge collection API, re-checks
that none remain, and only then deletes the project record — the record is never deleted while an
owned catalog remains. The steps are
not one transaction: a failure part-way throws `ProjectDeleteIncompleteError` (`PROJECT_DELETE_INCOMPLETE`), the project
is kept, and catalogs/tokens already handled stay handled; deleting again finishes the job. The
route is `DELETE /api/projects/:slug` (`admin` only). Public delivery has no server cache to purge: a copy of `/i18n/*`
must be revalidated and re-checks the project on every request.

**Changing a project's source locale is a metadata change only** (`updateProject`). No catalog is
read or written; the workspace, analysis, both manifests and MCP all derive the source from the
project record. With catalogs present, the new source locale must have one
(`ProjectSourceCatalogRequiredError`), enforced server-side. `project-settings.service.ts` holds
the read-only impact previews (`previewSourceLocaleChange`, built on `compareSourceKeySets` in
`translation-tree.ts` → `flattenCatalogLeaves`, so it agrees with the Workspace and Analysis on
what a key is; `getProjectDeletionImpact`, counts only, no token secrets).

## Catalogs and keys

- **Nested JSON catalogs are the only source of truth.** There is no table of keys. The workspace,
  Analysis and MCP are views over the same catalogs, built by `src/server/domain/translation-tree.ts`.
- **A key exists when it is stored, not when it has text.** An empty string counts as translated.
- **A stored key that cannot be written as a dotted path** (a segment with a literal `.`, or an unsafe
  one such as `__proto__`) is left out of the workspace and Analysis. It stays stored and editable in
  the JSON editor.
- **Every write goes through `CatalogService`**, which stores the catalog and its history entry
  (`catalog_changes`) in one atomic batch: there is never a change without its record. An entry holds
  only the changed texts and who changed them; see `catalog-history.service.ts`.
- **An operation on several locales is one write per locale.** Every revision is checked before the
  first write, and the result says what was saved in each locale.
- **Slugs never change**: they are part of public URLs. Uniqueness is a database constraint, as is one
  catalog per project, locale and namespace.

Etyma is reserved for Glossa's own UI/runtime i18n. It should not become catalog-management domain logic, and Glossa-specific product behavior should not move into Etyma.

## Current Foundation

- `src/app/ui` contains small owned UI primitives following the Volt copy-and-own direction.
- `src/app/i18n` contains the Glossa UI i18n: `en/es/uk.json` catalogs defined with `@etyma/core` (`i18n.ts`) and provided through `@etyma/angular`.
- `src/server/routes` contains Analog API route handlers.
- `src/server/domain` and `src/server/services` contain behavior that routes delegate to.
- `src/server/cms` centralizes ForgeCMS/D1 integration and schema-facing definitions.
- Tables are created by a deploy step (`pnpm schema:sync`, `src/server/cms/schema.ts`), never while
  serving a request. Forge's D1 adapter only learns its collections inside `syncSchema()`, so
  `registerCollectionsOffline` runs that call against an empty stand-in database, once per Worker
  instance and with no network. Remove it when Forge can register collections on its own.
- A Worker instance keeps one ready runtime per D1 binding (`getCmsRuntime`). It stores the finished
  value, never a pending promise, and never a failure.
- `users`, `projects`, and `catalogs` are registered with the ForgeCMS typed Local API.
- Human authentication uses Forge HttpOnly session cookies. Browser code never stores session tokens in localStorage or sessionStorage.
- `admin` and `editor` may mutate projects/catalogs. `viewer` is read-only.
- Locale removal is restricted when it would silently lose catalog data (`PROJECT_LOCALE_CONFLICT`).
  Whole-project deletion is a separate, deliberate, `admin`-only operation that removes the
  project's catalogs and revokes its tokens.
- Only `admin` may create/list/revoke/delete a project's access tokens; a machine token can
  never manage another token.
- The machine API lives under `/api/machine/v1/*`, entirely separate from the human
  `/api/projects/*` routes, and requires a machine (`role: 'machine'`) principal — see
  `docs/MACHINE_API.md`.
