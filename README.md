# Glossa

Glossa is a translation control plane for humans, applications, and AI agents. Humans edit
translations through a key-centric, multi-locale workspace — no JSON required; applications
consume public translation JSON, cacheable and always revalidated, through stable Cloudflare URLs; and agents interact
through a project-scoped remote MCP server, authenticated with the same access token as the
machine catalog API. All three read and write the same catalogs, so there is no publish or
synchronization step between them.

Glossa is in production and serves the texts of Volt UI, Volt UI Recipes, Etyma's site and
`my-blog`. It has
authenticated project CRUD, project locale configuration, the human translation workspace
(create/edit/rename/delete a key), raw JSON catalog editing as an advanced escape hatch,
existing-catalog import for onboarding, editable project settings (including correcting the
source locale) and safe, admin-only project deletion, project-wide translation completeness and key-set diff
analysis, ForgeCMS-backed persistence, a Cloudflare D1 production target, project access
tokens, a machine catalog API with optimistic-concurrency writes, public runtime catalog
delivery, and a remote MCP server. It does not yet implement AI translation, translation
memory, review workflows, target-only orphan-key cleanup, or a CLI.

## Architecture

Glossa is a single Analog.js application:

```text
Angular / Analog UI
  -> Glossa API routes
  -> Glossa domain and services
  -> ForgeCMS typed Local API
  -> Cloudflare D1
```

ForgeCMS provides the generic CMS/data foundation beneath Glossa. It is infrastructure, not Glossa's external API contract. Etyma powers Glossa's own UI i18n (`@etyma/core` + `@etyma/angular`, catalogs in `src/app/i18n`).

Glossa's primary sign-in is "Continue with DevAuth" — a short OAuth 2.1/OIDC redirect to DevAuth, an external identity provider. Glossa keeps its own `users` collection, `admin`/`editor`/`viewer` roles, and its own opaque application session; DevAuth only answers "who is this." Local email/password sign-in remains available as a break-glass fallback. See `docs/ARCHITECTURE.md` for the full flow.

A project's `admin` can also issue a project-scoped **access token** from that project's
"Access tokens" tab, for an AI coding agent, CI process, or developer tool. See
`docs/MACHINE_API.md` for the full machine API and the recommended discovery flow — in short:

```bash
export GLOSSA_URL="https://glossa.example"
export GLOSSA_TOKEN="glossa_..."

curl -s \
  -H "Authorization: Bearer $GLOSSA_TOKEN" \
  "$GLOSSA_URL/api/machine/v1/project"
```

A project explicitly opted into **public delivery** exposes its catalogs as unauthenticated,
cacheable JSON at stable URLs (`/i18n/:slug/manifest.json`, `/i18n/:slug/:locale.json`) — see
`docs/PUBLIC_DELIVERY.md`. The same project access token above also authenticates Glossa's
remote **MCP server** at `/mcp`, giving an AI coding agent project-scoped translation tools —
reading, writing, renaming and deleting keys, reading delivery URLs, and analyzing project-wide
completeness (`analyze_translations`) — without a consumer repository implementing any protocol
glue itself. See `docs/MCP.md` for the full tool list.

A **static** consumer, such as an Astro SSG site, reads those URLs at build time, so a Glossa edit
only reaches it after a rebuild. A project admin can save a **Cloudflare deploy hook** under
**Delivery → Static site rebuild**. Glossa then POSTs to it in the background about 20 seconds
after the last translation change, whichever way it was made, so changes close together share one
build. If that build could not be started, the same panel says **There are unpublished changes** and
offers **Build now**. The hook URL is a secret: it is shown masked after saving and never returned. A failing
hook never fails the translation change. See `docs/DEPLOY_HOOKS.md`.

## Editing translations

A project's **Translations** tab is the normal way to work on translations, and it is
key-centric rather than file-centric. The source locale defines the canonical key list; each
key is shown once, with its value in every configured locale side by side:

```text
nav.home        en · Source   Home
Home                     es   Inicio
3 / 3                    uk   Головна
```

Search matches translation keys and source values, and the All / Missing / Complete filters
use one simple rule: a key is complete when every configured locale stores a value for it (an
empty string counts — clearing a translation is a decision, not a gap). **Add translation**
creates a new key from the same screen; its source value is required and target values are
optional, so a key can be added before anyone has translated it.

Saving submits only the locales that actually changed, each with the revision the workspace
was loaded with. If someone else — another person, or an agent through MCP — changed that
locale in the meantime, the save is rejected rather than overwriting them, and the workspace
asks for a reload. Values are written through the same `CatalogService` path as every other
write, so an edit is visible to the machine API, MCP, and public delivery immediately, with no
publish step. MessageFormat syntax (`{$count :number}`, `{$year :number useGrouping=never}`)
is stored exactly as typed and never reformatted.

The per-locale **raw JSON editor** (`/projects/:slug/catalogs/:locale`) is still there,
clearly marked as advanced — for bulk edits, cleanup, and anything the key-centric workspace
deliberately does not cover.

### History

**Translations → History** lists every change to the project's catalogs, newest first: who made it (a
person or an access token), when, and each text before and after. Every way of writing is covered,
because they all go through one function: the editors, import, rename and delete, the machine API and
MCP. Only the changed texts are stored, for one year, and the history is deleted with its project.

The list shows the first five texts of each change; **Show all** loads the rest.

**Restore previous texts** puts the texts of one change back as they were, whatever they say now, and
leaves every other text alone. It is itself a recorded change, so it can be undone too. Admins and
editors can restore; viewers can only read. Changes made before this feature existed are not listed.

### Exporting catalogs

- **Overview → Export project** downloads `<project>.json`: the project settings and every catalog.
- **Export JSON** in a locale's advanced editor downloads `<project>.<locale>.json`, the plain
  catalog the importer reads.

Both come from `GET /api/projects/:slug/export` (`?locale=es` for one locale) and need any signed-in
role.

### Renaming and deleting a key

The Translations tab also supports **create, edit, rename and delete** — the full lifecycle of
a key — without ever opening JSON. **Rename key** and **Delete key** on the selected key act on
the logical key across every configured locale in one operation, not one locale at a time:

- **Rename** moves the value at the old path to the new path in every locale that has it,
  preserved exactly (including MessageFormat syntax), prunes any old parent group left empty,
  and leaves a locale that never had the key still without it. It refuses the whole rename —
  writing nothing — if the new key already exists in any configured locale (even one the
  source locale does not define), if the old key does not exist in the source locale, or if
  the new key is the same as the old one.
- **Delete** removes the key from every locale that has it and prunes any parent group left
  empty; a locale that never had the key is left untouched, not treated as an error.

Both are preflighted end-to-end — every configured locale's revision, plus the rename
collision check — before any catalog is written, using the revisions the workspace was loaded
with. If anything has changed since, the whole operation is refused (`409`) rather than
applying to only some locales, and the UI asks for a reload rather than silently retrying.
Unsaved edits on the selected key disable Rename/Delete until they are saved, so a destructive
action never discards them. Both write through the same `CatalogService` path as every other
change, so they are immediately visible to the raw JSON editor, the machine API, MCP, and (if
enabled) public delivery — no publish step, no second concurrency model. Renaming or deleting a
key is a structural, cross-locale change, so it is deliberately a dedicated action, not part of
the value-edit save.

## Analyzing translation completeness

The Translations tab has a lightweight **Workspace / Analysis** switch — Workspace stays the
default surface for everyday editing; **Analysis** is a supplementary, read-only view of
project-wide completeness, derived from the same catalogs, with no separate storage:

```text
Locale       Coverage      Translated      Missing      Extra
English      100%          1144 / 1144     0            —
Español       97%          1110 / 1144     34           2
Українська    91%          1041 / 1144     103          0
```

Coverage is a **key-set diff**, not a comparison of translated values — a translated string is
expected to differ from its source, so Glossa never flags `en: "Home"` / `es: "Inicio"` as a
mismatch. The source locale defines the canonical key list; `coverage` is
`translated keys / source keys` (`null`, not an invented `100%`, when there is no source
catalog yet), and a target locale's **extra/target-only keys** — ones it has that the source
locale does not define — are listed separately and never enlarge that denominator. Selecting a
locale reveals its exact missing and extra keys; clicking a missing key returns to the
Workspace with that key already selected, ready to translate. No cleanup action exists for
extra keys yet — they stay stored and editable in the raw JSON catalog, same as before this
view existed. The same analysis is available to AI agents over MCP as `analyze_translations` —
see `docs/MCP.md`.

## Project settings and deleting a project

Every project has a **Settings** tab (next to Overview, Translations, Access tokens and
Delivery). `admin` and `editor` can edit; `viewer` sees the same values read-only.

- **Name**, **source locale** and **configured locales** are editable. The **slug** is shown
  read-only: it appears in public delivery URLs and human routes, and a slug migration is out
  of scope.
- **Source locale** is chosen from the project's configured locales only. It decides which
  translation keys are canonical (the Workspace key list, Analysis, key rename/delete, and the
  manifests a consuming application inspects), so changing it never moves or rewrites catalog
  content — only the project record changes, and every surface (Workspace, Analysis, Machine
  API `GET /project`, MCP `get_project`, the public manifest) reflects it immediately, with no
  sync step.
  - A project with **no catalogs yet** can change it freely — the fix for "I created the
    project with the wrong source locale" before importing anything.
  - Once **catalogs exist**, the new source locale must have a catalog (the server refuses
    with `PROJECT_SOURCE_CATALOG_REQUIRED` otherwise, whatever the UI showed). Before saving,
    Glossa previews the impact — which keys stop being canonical and which become canonical
    (`GET /api/projects/:slug/source-locale-preview?locale=es`, read-only, using the same
    key semantics as the Workspace and Analysis) — and asks for an explicit confirmation when
    that key set changes. The two catalogs are not required to match; differing is often the
    very thing being fixed. Applications may need to use the same source locale configuration.
- **Locales** can be added, and removed only when they have no catalog — removing a locale
  never deletes a catalog (`PROJECT_LOCALE_CONFLICT`).

Under **Danger zone**, an **admin** can **delete the project**. The confirmation shows what
will be removed (catalogs, configured locales, active access tokens, public delivery status, and
the deploy hook if one is configured; it is removed and never called) and
requires typing the project's slug before **Delete permanently** enables. Deletion removes the
project **and all of its catalogs**, revokes every access token bound to it, and stops public
delivery on the next request (`/i18n/*` copies must be revalidated, and nothing is cached on the server). Users, sign-in identities, sessions and every other project are untouched.
Editors, viewers and machine tokens cannot delete a project.

Deletion runs as separate steps in a fixed order — revoke tokens, delete each catalog, delete the
project record — and **the project record is never deleted while an owned catalog remains**.
If a step fails part-way the project is kept, the API answers `500 PROJECT_DELETE_INCOMPLETE`,
and catalogs already deleted stay deleted (there is no rollback); running the deletion again
finishes it.

## Migrating an existing project

An application that already has locale JSON files (`en.json`, `es.json`, `uk.json`, ...)
does not need a script, a CLI, or a Glossa-specific HTTP client to move them into Glossa. The
whole migration happens in the Glossa web UI:

1. **Create a project** and configure its source locale and locale list to match the files
   you have. (If you get the source locale wrong, correct it under **Settings** before
   importing — no need to recreate the project.)
2. Open the project's **Overview** tab and click **Import catalogs**.
3. Drag and drop (or pick) the existing JSON files. The locale is inferred from each
   filename (`en.json` → `en`) and matched against the project's configured locales; an
   unrecognized or non-standard filename can be mapped manually, but never to an
   unconfigured or already-used locale.
4. **Preview** the batch — file, locale, message count, and whether it is a new catalog or
   would replace one that already exists. Replacing an existing catalog always requires
   explicit, per-file confirmation; nothing is written until every file in the batch passes
   validation.
5. **Import**. Each catalog is written through the same `CatalogService` path (and the same
   revision/optimistic-concurrency model) as a normal editor save or a machine API write —
   there is no separate import storage or a second concurrency model, and no publish step:
   the imported content is immediately visible in the Catalogs UI, the machine API, MCP, and
   (if enabled) public delivery.
6. Enable **Public Delivery** if the consuming application should read Glossa at runtime,
   and create a project **access token** under **Access tokens** if agents or CI need the
   machine API or MCP.
7. From then on, use the **Translations** tab — the imported keys are immediately editable
   there across every locale.

Nested JSON structure and any MessageFormat syntax in the values (`{$count}`,
`{$year :number useGrouping=never}`, ...) are preserved exactly — import is JSON ingestion,
never translation or reformatting.

## Stack

- Analog.js with Angular 22 and Vite
- Standalone, zoneless, signal-first Angular
- Tailwind CSS 4 semantic tokens
- Volt-style owned UI primitives in `src/app/ui`
- Lumen Icons
- Angular Movement
- ForgeCMS packages from npm
- Cloudflare Pages with a D1 binding named `DB`
- DevAuth OAuth 2.1/OIDC SSO as the primary sign-in, with HttpOnly cookie sessions backed by the ForgeCMS users collection
- Vitest and Playwright

## Prerequisites

- Node >= 22
- pnpm 10.30.1

## Install

```bash
pnpm install
```

## Development

```bash
pnpm dev
```

The dev server runs at `http://localhost:5173`.

For authenticated local development, set `AUTH_SECRET` and `BOOTSTRAP_ADMIN_KEY` in your local environment or `.dev.vars`. The in-memory development runtime may use Forge's dev signing secret when `AUTH_SECRET` is absent, but production D1 runtime requires `AUTH_SECRET`.

Create the first administrator once:

```bash
curl -X POST http://localhost:5173/api/auth/bootstrap \
  -H 'content-type: application/json' \
  -H 'x-glossa-bootstrap-key: your-bootstrap-key' \
  -d '{"email":"admin@example.com","password":"change-this-password","name":"Admin"}'
```

The bootstrap route is unusable without `BOOTSTRAP_ADMIN_KEY` and returns a conflict after the first user exists.

### DevAuth SSO

1. Register Glossa as a client on your DevAuth provider (client id, client secret, and the
   exact redirect URI `<origin>/api/auth/sso/callback` — DevAuth matches redirect URIs
   byte for byte, no wildcards).
2. Put `DEV_AUTH_ISSUER`, `DEV_AUTH_CLIENT_ID`, `DEV_AUTH_CLIENT_SECRET`, and
   `DEV_AUTH_REDIRECT_URI` in `.dev.vars` (see `.env.example` for the shape). `pnpm dev`
   loads that file automatically; it is gitignored, so the secret never lands in a commit.
3. Open `/signin` and choose "Continue with DevAuth." That's it — no bootstrap step, no
   password.

The first person to sign in through DevAuth becomes Glossa's `admin`; anyone after that is
provisioned as a `viewer` for an admin to promote. If a Glossa user already exists with the
same email (a bootstrapped admin, say), that account is adopted instead of duplicated. When it is
an `admin` or `editor` and DevAuth has not verified the email, sign in with the Glossa password
instead and choose **Link DevAuth** in the navigation; after that DevAuth works directly. From
the first sign-in onwards the identity is keyed on the provider's stable subject, so a later
change to the email at DevAuth never moves the link.

Glossa deliberately does not run its own second gate on _who_ may sign in: DevAuth already
decides that, applying its signup allowlist to every account-creation path and failing
closed. Glossa's own decision is _what_ a person may do, which is the role on their user
row. Revoking someone's access therefore means removing them at DevAuth — deleting their
Glossa user drops their role and kills their sessions immediately, but does not stop them
signing in again.

Local email/password sign-in stays available under "Use local credentials" as a
break-glass fallback if DevAuth is unavailable, and the `BOOTSTRAP_ADMIN_KEY` route above
still works for creating an admin without a provider.

## Testing

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm e2e
pnpm check
```

`pnpm check` runs formatting, linting, type checking, unit tests, and a production build.

## Cloudflare

Build for Cloudflare Pages:

```bash
pnpm build:cf
```

Preview locally with Wrangler:

```bash
pnpm preview:cf
```

The `database_id` in `wrangler.jsonc` is the real production database. It is an identifier, not a
secret. `pnpm preview:cf` uses a local copy and never touches it.

Do not commit Cloudflare secrets. Use dashboard configuration or `.dev.vars` locally for secrets when the app actually needs them.

### Deployment

`.github/workflows/deploy.yml` deploys to Cloudflare Pages on every push to `main` (and on
manual dispatch): it runs `pnpm check`, then `pnpm build:cf`, then
`pnpm schema:sync --remote`, then `wrangler pages deploy dist/analog/public`.

**Database schema.** Requests never create or inspect tables; `pnpm schema:sync` does, before the
code that needs them is published. It applies additive changes only (new tables, columns and
indexes), which the version still online ignores. A change that needs a migration, or a token
without D1 access, stops the deploy with nothing written and the current version still online.

| Where                       | How the schema gets there                                                |
| --------------------------- | ------------------------------------------------------------------------ |
| `pnpm dev`, unit tests, e2e | In-memory store; nothing to run                                          |
| `pnpm preview:cf`           | Runs `pnpm schema:sync --local` first                                    |
| Production                  | The deploy workflow. `pnpm schema:sync --remote --check` only reports it |

`pnpm deploy:cf` runs that same sequence locally. `wrangler` reads its own login (run
`pnpm exec wrangler login` once), but the schema step needs `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` exported. Useful for a first deploy before CI credentials exist, or to ship
without waiting on a push to `main`. Named `deploy:cf` rather than `deploy`: pnpm reserves
the bare `deploy` command for workspace package deploys and would otherwise shadow it.

One-time setup, only needed to deploy Glossa to another Cloudflare account:

1. Create the D1 database and keep the binding name `DB`:
   `pnpm exec wrangler d1 create glossa`.
2. Put the `database_id` it prints in `wrangler.jsonc`, in place of the current one.
3. Create the Pages project (named `glossa`, matching `wrangler.jsonc`) and bind `DB` to
   that D1 database in its settings.
4. Set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as GitHub repository secrets,
   visible to the `production` environment. The token needs the
   "Cloudflare Pages: Edit" and "D1: Edit" permissions.
5. On the Pages project, set `DEV_AUTH_ISSUER`, `DEV_AUTH_CLIENT_ID`, and
   `DEV_AUTH_REDIRECT_URI` as variables, and `DEV_AUTH_CLIENT_SECRET` plus `AUTH_SECRET` as
   **secrets** (never committed). The redirect URI must match the one registered at DevAuth
   byte for byte — that provider does no wildcard matching.
6. Point the Pages project at the domain whose callback URL you registered, so
   `DEV_AUTH_REDIRECT_URI` and the deployed origin agree.
7. Optionally set `BOOTSTRAP_ADMIN_KEY` if you also want a password-based admin; SSO alone
   does not need one.

After the first deploy, hit `/api/health`, then sign in with "Continue with DevAuth" — the
first sign-in becomes the admin.

## Environment

See `.env.example`. Required production values are `AUTH_SECRET` and, only during
first-admin setup, `BOOTSTRAP_ADMIN_KEY` — both remain Glossa's own local Forge
auth/session fallback, unrelated to DevAuth. DevAuth SSO additionally requires
`DEV_AUTH_ISSUER`, `DEV_AUTH_CLIENT_ID`, `DEV_AUTH_CLIENT_SECRET` (secret, server-only —
never exposed to Angular, never logged), and `DEV_AUTH_REDIRECT_URI`.

## Repository Structure

```text
src/app        Angular UI, layout, UI primitives, i18n catalog boundary
src/server     API routes, Glossa domain/services, ForgeCMS integration
docs           Architecture, APIs, current state and roadmap
e2e            Playwright tests (Chromium, Firefox, WebKit)
```

## Scripts

- `pnpm dev` starts Vite.
- `pnpm build` builds the Analog app.
- `pnpm build:cf` builds with the Cloudflare Pages preset.
- `pnpm preview` runs the built Analog server.
- `pnpm preview:cf` previews the Pages output through Wrangler.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm e2e` run quality checks.
- `pnpm format` and `pnpm format:check` run Prettier.
- `pnpm check` runs the local quality gate.

## Contributing

See `CONTRIBUTING.md`.

## License

MIT. See `LICENSE`.
