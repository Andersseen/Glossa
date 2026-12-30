import { injectT } from '@etyma/angular';
import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { LmnArrowRightEndOnRectangleIcon } from 'lumen-icons/arrow-right-end-on-rectangle';
import { LmnShieldCheckIcon } from 'lumen-icons/shield-check';

import { i18n } from '../i18n/i18n';
import { usePageTitle } from '../layout/page-title';
import { AuthClient } from '../auth/auth-client';
import { UiButton } from '../ui/button';
import { UiError, UiFormField, UiLabel } from '../ui/form-field';
import { UiInput } from '../ui/input';

const SSO_ERROR_MESSAGES = {
  access_denied: 'signin.cancelled',
  invalid_state: 'signin.invalidState',
  expired_transaction: 'signin.expired',
  account_not_linked: 'signin.notLinked',
  email_not_verified: 'signin.emailNotVerified',
  provider_unavailable: 'signin.unavailable',
} as const;

/** The message for the `?error=` the SSO callback redirects with; any other code is a plain failure. */
function ssoErrorKey(code: string) {
  return Object.hasOwn(SSO_ERROR_MESSAGES, code)
    ? SSO_ERROR_MESSAGES[code as keyof typeof SSO_ERROR_MESSAGES]
    : 'signin.ssoFailed';
}

@Component({
  selector: 'app-signin',
  imports: [
    LmnArrowRightEndOnRectangleIcon,
    LmnShieldCheckIcon,
    UiButton,
    UiError,
    UiFormField,
    UiLabel,
    UiInput,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main
      class="bg-background text-foreground flex min-h-screen items-center justify-center px-5 py-10"
    >
      <section class="grid w-full max-w-sm gap-8">
        <header class="grid gap-2">
          <p class="text-muted-foreground text-sm font-medium">
            {{ t('app.name') }}
          </p>
          <h1 class="text-3xl font-semibold tracking-normal">
            {{ t('signin.title') }}
          </h1>
        </header>

        @if (providerError) {
          <ui-error>{{ t(providerError) }}</ui-error>
        }

        <ui-button
          type="button"
          class="gap-2"
          [disabled]="ssoRedirecting()"
          (click)="continueWithDevAuth()"
        >
          <lmn-shield-check slot="leading" aria-hidden="true" [size]="16" />
          {{
            ssoRedirecting() ? t('signin.redirecting') : t('signin.withDevAuth')
          }}
        </ui-button>

        <details class="grid gap-5" [open]="needsPassword">
          <summary
            class="text-muted-foreground focus-visible:ring-ring cursor-pointer text-sm font-medium select-none focus-visible:ring-2 focus-visible:outline-none"
          >
            {{ t('signin.local') }}
          </summary>

          <form class="mt-5 grid gap-5" (submit)="submit($event)" novalidate>
            <ui-form-field>
              <ui-label htmlFor="email">{{ t('signin.email') }}</ui-label>
              <ui-input
                id="email"
                type="email"
                autocomplete="email"
                [value]="email()"
                (valueChange)="email.set($event)"
                required
              />
            </ui-form-field>

            <ui-form-field>
              <ui-label htmlFor="password">{{ t('signin.password') }}</ui-label>
              <ui-input
                id="password"
                type="password"
                autocomplete="current-password"
                [value]="password()"
                (valueChange)="password.set($event)"
                required
              />
            </ui-form-field>

            @if (error()) {
              <ui-error>{{ error() }}</ui-error>
            }

            <ui-button type="submit" class="gap-2" [disabled]="submitting()">
              <lmn-arrow-right-end-on-rectangle
                slot="leading"
                aria-hidden="true"
                [size]="16"
              />
              {{ submitting() ? t('signin.submitting') : t('signin.title') }}
            </ui-button>
          </form>
        </details>
      </section>
    </main>
  `,
})
export default class SigninPage {
  protected readonly t = injectT(i18n);

  private readonly auth = inject(AuthClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  private readonly ssoError = this.route.snapshot.queryParamMap.get('error');
  protected readonly providerError = this.ssoError
    ? ssoErrorKey(this.ssoError)
    : null;

  /** The way in for this error is the password form, so it starts open. */
  protected readonly needsPassword = this.ssoError === 'email_not_verified';

  protected readonly email = signal('');
  protected readonly password = signal('');
  protected readonly submitting = signal(false);
  protected readonly ssoRedirecting = signal(false);
  protected readonly error = signal('');
  protected readonly valid = computed(
    () => this.email().trim().length > 0 && this.password().length > 0,
  );

  constructor() {
    usePageTitle(() => this.t('signin.title'));
  }

  protected continueWithDevAuth(): void {
    this.ssoRedirecting.set(true);
    this.auth.loginWithDevAuth(this.safeRedirect());
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    this.error.set('');

    if (!this.valid()) {
      this.error.set(this.t('signin.required'));
      return;
    }

    this.submitting.set(true);

    try {
      await this.auth.signin(this.email().trim(), this.password());
      await this.router.navigateByUrl(this.safeRedirect());
    } catch (error) {
      this.error.set(this.describe(error));
    } finally {
      this.submitting.set(false);
    }
  }

  private describe(error: unknown): string {
    if (error instanceof HttpErrorResponse && error.status === 401) {
      return this.t('signin.invalid');
    }

    if (error instanceof HttpErrorResponse && error.status === 429) {
      const seconds = Number(error.headers.get('retry-after')) || 60;
      return this.t('signin.tooMany', { minutes: Math.ceil(seconds / 60) });
    }

    return this.t('signin.failed');
  }

  private safeRedirect(): string {
    const redirect = this.route.snapshot.queryParamMap.get('redirect');
    return redirect?.startsWith('/') && !redirect.startsWith('//')
      ? redirect
      : '/projects';
  }
}
