import { createMessageFormatter } from '@etyma/core';

import { i18n, SUPPORTED_LOCALES } from './i18n';

describe('Glossa UI i18n', () => {
  it('defines the source and secondary locales', () => {
    expect(i18n.locales).toEqual([...SUPPORTED_LOCALES]);
    expect(i18n.sourceLocale).toBe('en');
  });

  it('keeps every locale on the same keys as the source', async () => {
    const keys = (catalog: object): string[] => {
      const walk = (value: object, prefix: string): string[] =>
        Object.entries(value).flatMap(([key, child]) =>
          typeof child === 'object' && child !== null
            ? walk(child, `${prefix}${key}.`)
            : [`${prefix}${key}`],
        );
      return walk(catalog, '').sort();
    };
    const en = (await import('./en.json')).default;
    expect(keys((await import('./es.json')).default)).toEqual(keys(en));
    expect(keys((await import('./uk.json')).default)).toEqual(keys(en));
  });

  it('formats every message in every language, with the same variables', async () => {
    const catalogs = {
      en: (await import('./en.json')).default,
      es: (await import('./es.json')).default,
      uk: (await import('./uk.json')).default,
    };
    const issues: unknown[] = [];
    const formatter = createMessageFormatter({
      onIssue: (issue) => issues.push(issue),
    });
    const variables = (message: string) =>
      [
        ...new Set(
          [...message.matchAll(/\$(\w+)/g)].map(([, name]) => name ?? ''),
        ),
      ].sort();

    for (const [locale, catalog] of Object.entries(catalogs)) {
      for (const [group, messages] of Object.entries(catalog)) {
        for (const [key, message] of Object.entries(messages)) {
          const id = `${locale} ${group}.${key}`;
          const source = (
            catalogs.en as Record<string, Record<string, string>>
          )[group]?.[key];

          expect(variables(message), id).toEqual(variables(source ?? ''));
          for (const count of [1, 3, 12]) {
            const params = Object.fromEntries(
              variables(message).map((name) => [name, count]),
            );
            formatter.format(locale, id, message, params);
          }
        }
      }
    }
    expect(issues).toEqual([]);
  });
});
