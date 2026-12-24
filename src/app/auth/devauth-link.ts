import { HttpClient } from '@angular/common/http';
import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { injectT } from '@etyma/angular';
import { firstValueFrom } from 'rxjs';

import { i18n } from '../i18n/i18n';
import { UiButton } from '../ui/button';
import { UiError } from '../ui/form-field';
import { AuthClient } from './auth-client';

/** Whether to offer linking. Asked once per account: every page has the shell, some of them twice. */
@Injectable({ providedIn: 'root' })
class DevAuthLinkState {
  private readonly http = inject(HttpClient);
  private askedFor: string | undefined;

  readonly offered = signal(false);

  async check(userId: string): Promise<void> {
    if (userId === this.askedFor) return;

    this.askedFor = userId;
    this.offered.set(false);

    try {
      const { available, linked } = await firstValueFrom(
        this.http.get<{ available: boolean; linked: boolean }>(
          '/api/auth/sso/link',
        ),
      );
      this.offered.set(available && !linked);
    } catch {
      // Without an answer there is nothing to offer; the next visit asks again.
      this.askedFor = undefined;
    }
  }
}

/** Lets someone signed in with a password link DevAuth to that account. Hidden once it is linked. */
@Component({
  selector: 'app-devauth-link',
  imports: [UiButton, UiError],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (state.offered()) {
      <ui-button
        type="button"
        variant="outline"
        size="sm"
        [disabled]="linking()"
        (click)="link()"
      >
        {{ linking() ? t('devauth.linking') : t('devauth.link') }}
      </ui-button>
      @if (failed()) {
        <ui-error>{{ t('devauth.error') }}</ui-error>
      }
    }
  `,
})
export class DevAuthLink {
  protected readonly t = injectT(i18n);
  protected readonly state = inject(DevAuthLinkState);
  protected readonly linking = signal(false);
  protected readonly failed = signal(false);

  private readonly auth = inject(AuthClient);
  private readonly http = inject(HttpClient);

  constructor() {
    // The user is known only after the page asks for it. Never runs on the server.
    afterRenderEffect(() => {
      const userId = this.auth.user()?.id;
      if (userId) void this.state.check(userId);
    });
  }

  protected async link(): Promise<void> {
    this.linking.set(true);
    this.failed.set(false);

    try {
      const { url } = await firstValueFrom(
        this.http.post<{ url: string }>('/api/auth/sso/link', {}),
      );
      window.location.href = url;
    } catch {
      this.failed.set(true);
      this.linking.set(false);
    }
  }
}
