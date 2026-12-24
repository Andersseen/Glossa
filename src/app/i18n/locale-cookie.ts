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
