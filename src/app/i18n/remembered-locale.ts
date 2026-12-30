import {
  DOCUMENT,
  effect,
  EnvironmentProviders,
  inject,
  provideAppInitializer,
} from '@angular/core';
import { injectRequest } from '@analogjs/router/tokens';
import { injectI18n } from '@etyma/angular';

import { i18n } from './i18n';
import {
  LOCALE_COOKIE,
  preferredLocale,
  readRememberedLocale,
} from './locale-cookie';

const ONE_YEAR_S = 60 * 60 * 24 * 365;

/**
 * Starts the app in the language last chosen, or else in the one the browser asks for, and keeps `<html lang>` on the one being shown. A
 * cookie rather than `localStorage`, so the server already renders that language. The browser then
 * takes the language of the page it received, so hydration can never disagree with the server.
 */
export function provideRememberedLocale(): EnvironmentProviders {
  return provideAppInitializer(() => {
    const service = injectI18n(i18n);
    const document = inject(DOCUMENT);
    const request = injectRequest();
    const starting = request
      ? (readRememberedLocale(request.headers.cookie ?? '') ??
        preferredLocale(request.headers['accept-language'] ?? ''))
      : (readRememberedLocale(document.cookie) ??
        preferredLocale(document.documentElement.lang));

    effect(() => {
      document.documentElement.lang = service.locale();
    });

    return starting ? service.activate(starting) : undefined;
  });
}

/** Saves the user's choice for the next visit. Browser only. */
export function injectRememberLocale(): (locale: string) => void {
  const document = inject(DOCUMENT);

  return (locale) => {
    document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${ONE_YEAR_S}; samesite=lax`;
  };
}
