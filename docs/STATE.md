# Current State

What is running today, what is still open, and the limits worth knowing. How each part works lives
in the document that owns it; this file does not repeat it.

Last reviewed: 2026-12-30.

## Running

Glossa is in production at `https://glossa.andersseen.dev`, on Cloudflare Pages with the D1 database
in `wrangler.jsonc`. It uses ForgeCMS 0.13.3 and Etyma 1.0.0 from npm. Every push to `main` deploys.

| Area                                                        | Where it is documented                |
| ----------------------------------------------------------- | ------------------------------------- |
| Editing, history, export, import, analysis, settings        | [README](../README.md)                |
| Layers, sign-in, tokens, concurrency, catalogs, persistence | [ARCHITECTURE](ARCHITECTURE.md)       |
| Catalog API for CI and agents                               | [MACHINE_API](MACHINE_API.md)         |
| Tools for AI agents                                         | [MCP](MCP.md)                         |
| `/i18n/*`: cacheable, always revalidated with an `ETag`     | [PUBLIC_DELIVERY](PUBLIC_DELIVERY.md) |
| Rebuilding static sites after a change                      | [DEPLOY_HOOKS](DEPLOY_HOOKS.md)       |

Consumers in production: Volt UI and Volt UI Recipes read `/i18n/volt-ui` while serving pages, and
Etyma's site reads `/i18n/etyma-www`;
`my-blog` reads `/i18n/my-blog` while building.

## Open

- **`my-blog` has no deploy hook yet.** Create one in its Cloudflare project and save it under
  Glossa → my-blog → Delivery. No code change is needed. Until then an edit reaches that site only on
  its next build. A failed hook call is recorded and not retried.
- **ForgeCMS cannot register collections without inspecting the database.** `registerCollectionsOffline`
  in `src/server/cms/schema.ts` works around it; remove it when the ForgeCMS version in use can.

## Known limits

- Changes made before 2026-12-30 carry no date in the deploy hook, so **Unpublished changes** starts
  counting from the first change after that release.
- History starts with the release that added it (2026-12-24) and keeps one year: each change clears up
  to 20 older ones of its project.
- One language holds up to 1.9 MB, because D1 stores at most 2 MB in a row; more is refused with
  `CATALOG_TOO_LARGE`. A change whose texts, before and after, exceed that is recorded as several
  history entries, each restored on its own.
- Writing several locales at once is one write per locale. All revisions are checked first, and the
  answer says which locales were saved if another writer still gets in between.
- Deleting a project is a sequence of writes, not a transaction; running it again finishes it.
- Error details that come from the server are in English in every interface language.
- Playwright runs against ForgeCMS's in-memory adapter. Delivery, simultaneous writes, history and
  sign-in limits are also tested against the D1 engine Wrangler runs locally
  (`src/server/testing/local-d1.ts`). No test calls Cloudflare's deploy hooks.
- Keys a target locale has and the source does not are reported, never cleaned up; remove them in the
  JSON editor.
