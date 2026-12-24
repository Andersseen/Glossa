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
import { LOCALE_COOKIE, readRememberedLocale } from './locale-cookie';

const ONE_YEAR_S = 60 * 60 * 24 * 365;

/**
 * Starts the app in the language last chosen, and keeps `<html lang>` on the one being shown. A
 * cookie rather than `localStorage`, so the server already renders that language.
 */
export function provideRememberedLocale(): EnvironmentProviders {
  return provideAppInitializer(() => {
    const service = injectI18n(i18n);
    const document = inject(DOCUMENT);
    const request = injectRequest();
    const remembered = readRememberedLocale(
      request ? (request.headers.cookie ?? '') : document.cookie,
    );

    effect(() => {
      document.documentElement.lang = service.locale();
    });

    return remembered ? service.activate(remembered) : undefined;
  });
}

/** Saves the user's choice for the next visit. Browser only. */
export function injectRememberLocale(): (locale: string) => void {
  const document = inject(DOCUMENT);

  return (locale) => {
    document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${ONE_YEAR_S}; samesite=lax`;
  };
}
