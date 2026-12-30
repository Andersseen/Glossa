import { SUPPORTED_LOCALES } from './i18n';

export const LOCALE_COOKIE = 'glossa-locale';

/** The language in a `Cookie` header or `document.cookie`, or none if absent or not ours. */
export function readRememberedLocale(cookies: string): string | undefined {
  const value = cookies
    .split(';')
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${LOCALE_COOKIE}=`))
    ?.slice(LOCALE_COOKIE.length + 1);

  return SUPPORTED_LOCALES.find((locale) => locale === value);
}

/** The best of our languages for an `Accept-Language` header, or none if it asks for others. */
export function preferredLocale(acceptLanguage: string): string | undefined {
  return acceptLanguage
    .split(',')
    .map((entry) => {
      const [tag = '', ...parameters] = entry.split(';');
      const quality = parameters
        .map((parameter) => parameter.trim())
        .find((parameter) => parameter.startsWith('q='));

      return {
        language: tag.trim().toLowerCase().split('-')[0],
        quality: quality ? Number(quality.slice(2)) : 1,
      };
    })
    .filter(({ quality }) => quality > 0)
    .sort((a, b) => b.quality - a.quality)
    .map(({ language }) =>
      SUPPORTED_LOCALES.find((locale) => locale === language),
    )
    .find((locale) => locale !== undefined);
}
