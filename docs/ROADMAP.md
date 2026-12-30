# Roadmap

What is done and what may come next. The details of what runs today are in [STATE](STATE.md).

## Done

- **0.1 Foundation.** Analog SSR and API, Cloudflare Pages and D1, UI shell, tests, CI.
- **0.2 Projects and catalogs.** Projects, locales, JSON catalogs, and their API.
- **0.3 Translation editor and completeness.** Key-by-key editing in every locale, rename and delete,
  missing keys, analysis, import.
- **0.4 Project API and tokens.** Project access tokens, the machine API, MCP, public delivery.
- **0.5 Use by real projects.** Volt UI, Volt UI Recipes, Etyma's site and `my-blog` read their
  texts from Glossa.
  Deploy hooks for static sites, simultaneous writes that lose nothing, change history with restore,
  export, sign-in limits, and an interface in English, Spanish and Ukrainian.

## Candidates

Nothing is scheduled. In no particular order:

- Upgrade to ForgeCMS 1.x and drop the offline collection registration.
- Retry a failed deploy hook, if real use shows it is needed.
- Clean up keys that only a target locale has.
- A command-line tool to pull and push catalogs from a repository.

Not planned for now: AI translation, translation memory, review workflow, comments, namespaces in the
interface, teams and billing.
