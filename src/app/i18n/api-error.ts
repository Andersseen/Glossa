import { HttpErrorResponse } from '@angular/common/http';
import { injectI18n } from '@etyma/angular';

import en from './en.json';
import { i18n } from './i18n';

export type ApiError = { code: string; message: string };

type ServerErrorCode = keyof typeof en.serverErrors;

/**
 * Turns an API error into text for the person reading the screen. The server writes its messages in
 * English, often with details, so English shows them as they are; any other language shows the
 * translation for the error's code, or the caller's fallback when the code has none.
 */
export function injectApiErrors() {
  const { locale, t } = injectI18n(i18n);

  const describe = (error: ApiError, fallback = error.message): string => {
    if (locale() === i18n.sourceLocale) return error.message;

    return isKnown(error.code) ? t(`serverErrors.${error.code}`) : fallback;
  };

  return {
    describe,
    /** The message for a failed request, or `fallback` when the response carries none. */
    read(error: unknown, fallback: string): string {
      const body: unknown =
        error instanceof HttpErrorResponse ? error.error?.error : undefined;

      return isApiError(body) ? describe(body, fallback) : fallback;
    },
  };
}

function isKnown(code: string): code is ServerErrorCode {
  return Object.hasOwn(en.serverErrors, code);
}

function isApiError(value: unknown): value is ApiError {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as ApiError).code === 'string' &&
    typeof (value as ApiError).message === 'string'
  );
}
