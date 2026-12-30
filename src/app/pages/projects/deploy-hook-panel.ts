import { injectI18n } from '@etyma/angular';
import { HttpClient } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';

import { injectApiErrors } from '../../i18n/api-error';
import { i18n } from '../../i18n/i18n';
import { AuthClient } from '../../auth/auth-client';
import { UiBadge } from '../../ui/badge';
import { UiButton } from '../../ui/button';
import { buttonVariants } from '../../ui/button/variants';
import {
  UiDrawer,
  UiDrawerClose,
  UiDrawerContent,
  UiDrawerDescription,
  UiDrawerOverlay,
  UiDrawerTitle,
} from '../../ui/drawer';
import { UiError, UiFormField, UiHint, UiLabel } from '../../ui/form-field';
import { UiInput } from '../../ui/input';

type DeployHookFailure = 'http_error' | 'network_error' | 'timeout';

type DeployHookView =
  | { configured: false }
  | {
      configured: true;
      provider: 'cloudflare';
      enabled: boolean;
      urlPreview: string;
      lastAttemptAt: string | null;
      lastSuccessAt: string | null;
      lastStatusCode: number | null;
      lastError: DeployHookFailure | null;
      unpublishedChanges: boolean;
    };

type ConfiguredHook = Extract<DeployHookView, { configured: true }>;

type TestResponse = {
  success: boolean;
  statusCode?: number;
  error?: DeployHookFailure;
  attemptedAt: string;
  deployHook: DeployHookView;
};

type TestState =
  | { kind: 'idle' }
  | { kind: 'testing' }
  | { kind: 'succeeded' }
  | { kind: 'failed'; message: string };

/** While there are unpublished changes: how often to ask again, and how many times at most. */
const REFRESH_MS = 10_000;
const MAX_REFRESHES = 6;

/**
 * Admin-only management of the project's static-site deploy hook (Cloudflare), shown inside the
 * Delivery tab. The hook URL is a credential: it is typed once into the drawer, sent to the server,
 * and cleared from memory — every later render shows the server's masked `urlPreview` only.
 */
@Component({
  selector: 'app-deploy-hook-panel',
  imports: [
    UiBadge,
    UiButton,
    UiDrawer,
    UiDrawerClose,
    UiDrawerContent,
    UiDrawerDescription,
    UiDrawerOverlay,
    UiDrawerTitle,
    UiError,
    UiFormField,
    UiHint,
    UiInput,
    UiLabel,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="mt-10" aria-labelledby="static-rebuild-heading">
      <h2 id="static-rebuild-heading" class="text-sm font-semibold">
        {{ t('hook.title') }}
      </h2>

      @if (!isAdmin()) {
        <p class="text-muted-foreground mt-1 text-xs">
          {{ t('hook.adminOnly') }}
        </p>
      } @else if (loading()) {
        <p class="text-muted-foreground mt-3 text-sm">
          {{ t('hook.loading') }}
        </p>
      } @else if (loadError()) {
        <ui-error class="mt-3">{{ loadError() }}</ui-error>
      } @else {
        @if (configuredHook(); as hook) {
          <div class="border-border mt-3 rounded-lg border p-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <p class="text-sm font-medium">{{ t('hook.name') }}</p>
              <ui-badge [variant]="hook.enabled ? 'solid' : 'secondary'">
                {{
                  hook.enabled
                    ? t('hook.configuredEnabled')
                    : t('hook.configuredDisabled')
                }}
              </ui-badge>
            </div>

            @if (hook.unpublishedChanges) {
              <div
                class="border-border bg-muted mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border p-3"
                data-testid="deploy-hook-unpublished"
              >
                <div class="min-w-0 flex-1 basis-60">
                  <p class="text-sm font-medium" role="status">
                    {{ t('hook.unpublished') }}
                  </p>
                  <p class="text-muted-foreground mt-1 text-xs">
                    {{
                      hook.enabled
                        ? t('hook.unpublishedHint')
                        : t('hook.unpublishedDisabled')
                    }}
                  </p>
                </div>
                <ui-button
                  type="button"
                  size="sm"
                  [disabled]="busy()"
                  (click)="test()"
                >
                  {{ t('hook.buildNow') }}
                </ui-button>
              </div>
            }

            <dl class="mt-4 grid gap-4 text-sm sm:grid-cols-2">
              <div class="sm:col-span-2">
                <dt class="text-muted-foreground text-xs">
                  {{ t('hook.endpoint') }}
                </dt>
                <dd class="mt-1">
                  <code
                    class="text-xs break-all"
                    data-testid="deploy-hook-preview"
                  >
                    {{ hook.urlPreview }}
                  </code>
                </dd>
              </div>
              <div>
                <dt class="text-muted-foreground text-xs">
                  {{ t('hook.lastTrigger') }}
                </dt>
                <dd class="mt-1">
                  {{
                    hook.lastAttemptAt
                      ? formatDate(hook.lastAttemptAt)
                      : t('common.never')
                  }}
                </dd>
              </div>
              <div>
                <dt class="text-muted-foreground text-xs">
                  {{ t('hook.lastResult') }}
                </dt>
                <dd class="mt-1" data-testid="deploy-hook-last-result">
                  {{ lastResult() }}
                </dd>
              </div>
            </dl>

            <div class="mt-5 flex flex-wrap gap-2">
              <ui-button
                type="button"
                size="sm"
                [disabled]="busy()"
                (click)="test()"
              >
                {{
                  testState().kind === 'testing'
                    ? t('hook.testing')
                    : t('hook.test')
                }}
              </ui-button>
              <ui-button
                type="button"
                size="sm"
                variant="outline"
                [disabled]="busy()"
                (click)="setEnabled(!hook.enabled)"
              >
                {{ hook.enabled ? t('hook.disable') : t('hook.enable') }}
              </ui-button>
              <button
                type="button"
                [uiDrawer]="configureDrawer"
                [disabled]="busy()"
                (click)="resetForm()"
                [class]="outlineSmallButtonClass"
              >
                {{ t('hook.replace') }}
              </button>
              @if (confirmingRemove()) {
                <span class="flex items-center gap-2">
                  <span class="text-xs font-medium">{{
                    t('hook.confirmRemove')
                  }}</span>
                  <ui-button
                    type="button"
                    size="sm"
                    variant="destructive"
                    [disabled]="busy()"
                    (click)="remove()"
                  >
                    {{ t('hook.confirmRemoveAction') }}
                  </ui-button>
                  <ui-button
                    type="button"
                    size="sm"
                    variant="outline"
                    [disabled]="busy()"
                    (click)="confirmingRemove.set(false)"
                  >
                    {{ t('common.cancel') }}
                  </ui-button>
                </span>
              } @else {
                <ui-button
                  type="button"
                  size="sm"
                  variant="destructive"
                  [disabled]="busy()"
                  (click)="confirmingRemove.set(true)"
                >
                  {{ t('hook.remove') }}
                </ui-button>
              }
            </div>

            <p
              class="mt-3 text-sm"
              aria-live="polite"
              data-testid="deploy-hook-test-status"
            >
              @switch (testState().kind) {
                @case ('testing') {
                  {{ t('hook.testing') }}
                }
                @case ('succeeded') {
                  {{ t('hook.triggered') }}
                }
                @case ('failed') {
                  <span class="text-error">{{ testMessage() }}</span>
                }
              }
            </p>
          </div>
        } @else {
          <div
            class="border-border mt-3 rounded-lg border border-dashed px-5 py-6"
          >
            <p class="text-sm font-medium">{{ t('hook.empty') }}</p>
            <p class="text-muted-foreground mt-1 max-w-lg text-sm">
              {{ t('hook.emptyHint') }}
            </p>
            <button
              type="button"
              class="mt-4"
              [uiDrawer]="configureDrawer"
              (click)="resetForm()"
              [class]="solidButtonClass"
            >
              {{ t('hook.configure') }}
            </button>
          </div>
        }

        @if (actionError()) {
          <ui-error class="mt-3">{{ actionError() }}</ui-error>
        }
      }
    </section>

    <ng-template #configureDrawer let-close="close">
      <div uiDrawerOverlay></div>
      <section
        uiDrawerContent
        side="right"
        class="flex w-[480px] max-w-[92vw] flex-col p-5"
      >
        <h2 uiDrawerTitle>
          {{
            configuredHook() ? t('hook.replaceTitle') : t('hook.configureTitle')
          }}
        </h2>
        <p uiDrawerDescription class="mt-2">
          {{ t('hook.explain') }}
        </p>

        <form
          class="mt-6 flex flex-1 flex-col gap-5"
          (submit)="save($event, close)"
          novalidate
        >
          <ui-form-field>
            <ui-label htmlFor="deploy-hook-url" [error]="!!formError()">
              {{ t('hook.url') }}
            </ui-label>
            <ui-input
              id="deploy-hook-url"
              type="url"
              [value]="hookUrl()"
              (valueChange)="setHookUrl($event)"
              placeholder="https://api.cloudflare.com/client/v4/…/deploy_hooks/…"
              autocomplete="off"
              required
              [ariaDescribedBy]="
                formError()
                  ? 'deploy-hook-url-error deploy-hook-url-hint'
                  : 'deploy-hook-url-hint'
              "
            />
            @if (formError()) {
              <ui-error id="deploy-hook-url-error">{{ formError() }}</ui-error>
            }
            <ui-hint id="deploy-hook-url-hint">
              {{ t('hook.secret') }}
            </ui-hint>
          </ui-form-field>

          <p class="text-muted-foreground text-xs">
            {{ t('hook.where') }}
          </p>

          <div class="mt-auto flex justify-end gap-3 pt-4">
            <ui-drawer-close
              srLabel=""
              [class]="cancelButtonClass"
              (click)="resetForm()"
            >
              {{ t('common.cancel') }}
            </ui-drawer-close>
            <ui-button type="submit" [disabled]="saving()">
              {{ saving() ? t('common.savingShort') : t('hook.save') }}
            </ui-button>
          </div>
        </form>
      </section>
    </ng-template>
  `,
})
export class DeployHookPanel {
  protected readonly i18n = injectI18n(i18n);
  protected readonly t = this.i18n.t;
  protected readonly apiErrors = injectApiErrors();

  readonly projectSlug = input.required<string>();
  /** Whether the Delivery tab is the one on screen; its content exists before it is opened. */
  readonly active = input(false);

  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthClient);

  protected readonly solidButtonClass = buttonVariants({ size: 'md' });
  protected readonly outlineSmallButtonClass = buttonVariants({
    variant: 'outline',
    size: 'sm',
  });
  protected readonly cancelButtonClass = buttonVariants({
    variant: 'outline',
    size: 'md',
  });

  protected readonly isAdmin = computed(
    () => this.auth.user()?.role === 'admin',
  );

  protected readonly hook = signal<DeployHookView>({ configured: false });
  protected readonly loading = signal(true);
  protected readonly loadError = signal('');
  protected readonly actionError = signal('');
  protected readonly updating = signal(false);
  protected readonly confirmingRemove = signal(false);
  protected readonly testState = signal<TestState>({ kind: 'idle' });

  private refreshes = 0;

  protected readonly hookUrl = signal('');
  protected readonly formError = signal('');
  protected readonly saving = signal(false);

  protected readonly configuredHook = computed<ConfiguredHook | null>(() => {
    const hook = this.hook();
    return hook.configured ? hook : null;
  });

  protected readonly busy = computed(
    () => this.updating() || this.testState().kind === 'testing',
  );

  protected readonly testMessage = computed(() => {
    const state = this.testState();
    return state.kind === 'failed' ? state.message : '';
  });

  protected readonly lastResult = computed(() => {
    const hook = this.configuredHook();

    if (!hook?.lastAttemptAt) {
      return this.t('hook.noTrigger');
    }

    if (!hook.lastError) {
      return this.t('hook.succeeded', { status: String(hook.lastStatusCode) });
    }

    return this.describeFailure(hook.lastError, hook.lastStatusCode);
  });

  constructor() {
    // Browser-only, like `AccessTokensPanel`: this panel renders inside an async-loaded ancestor.
    afterNextRender(() => void this.load());

    // Texts are edited in another tab of this same page: ask again each time this one is opened.
    effect(() => {
      if (this.active()) {
        this.refreshes = 0;
        void this.refresh();
      }
    });
    // And while something is unpublished, until the automatic build has had time to start.
    effect((onCleanup) => {
      const hook = this.configuredHook();
      if (!this.active() || !hook?.enabled || !hook.unpublishedChanges) return;
      if (this.refreshes >= MAX_REFRESHES) return;

      const timer = setTimeout(() => {
        this.refreshes += 1;
        void this.refresh();
      }, REFRESH_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }

  private get endpoint(): string {
    return `/api/projects/${encodeURIComponent(this.projectSlug())}/deploy-hook`;
  }

  protected async load(): Promise<void> {
    if (!this.isAdmin()) {
      this.loading.set(false);
      return;
    }

    try {
      const response = await firstValueFrom(
        this.http.get<{ deployHook: DeployHookView }>(this.endpoint),
      );
      this.hook.set(response.deployHook);
    } catch {
      this.loadError.set(this.t('hook.loadError'));
    } finally {
      this.loading.set(false);
    }
  }

  /** Brings the state up to date without a "loading" message, and never over an ongoing action. */
  private async refresh(): Promise<void> {
    const skip = () => !this.isAdmin() || this.loading() || this.busy();
    if (untracked(skip)) return;

    try {
      const response = await firstValueFrom(
        this.http.get<{ deployHook: DeployHookView }>(this.endpoint),
      );
      if (skip()) return;
      this.hook.set(response.deployHook);
      this.loadError.set('');
    } catch {
      // What is on screen stays; opening the tab again retries.
    }
  }

  protected resetForm(): void {
    this.hookUrl.set('');
    this.formError.set('');
    this.saving.set(false);
  }

  protected setHookUrl(value: string): void {
    this.hookUrl.set(value);
    this.formError.set('');
  }

  protected async save(event: Event, close: () => void): Promise<void> {
    event.preventDefault();

    if (this.saving()) {
      return;
    }

    const url = this.hookUrl().trim();

    if (!url) {
      this.formError.set(this.t('hook.urlRequired'));
      return;
    }

    this.saving.set(true);
    this.formError.set('');

    try {
      const response = await firstValueFrom(
        this.http.put<{ deployHook: DeployHookView }>(this.endpoint, {
          provider: 'cloudflare',
          url,
          ...(this.configuredHook() ? {} : { enabled: true }),
        }),
      );
      this.hook.set(response.deployHook);
      this.testState.set({ kind: 'idle' });
      this.actionError.set('');
      // The secret has done its job; do not keep it around in component state.
      this.hookUrl.set('');
      close();
    } catch (error) {
      this.formError.set(this.apiErrors.read(error, this.t('hook.saveError')));
    } finally {
      this.saving.set(false);
    }
  }

  protected async setEnabled(enabled: boolean): Promise<void> {
    await this.mutate(
      () =>
        this.http.put<{ deployHook: DeployHookView }>(this.endpoint, {
          enabled,
        }),
      this.t('hook.updateError'),
    );
  }

  protected async remove(): Promise<void> {
    await this.mutate(
      () => this.http.delete<{ deployHook: DeployHookView }>(this.endpoint),
      this.t('hook.removeError'),
    );
    this.confirmingRemove.set(false);
  }

  protected async test(): Promise<void> {
    if (this.busy()) {
      return;
    }

    this.testState.set({ kind: 'testing' });
    this.actionError.set('');

    try {
      const response = await firstValueFrom(
        this.http.post<TestResponse>(`${this.endpoint}/test`, {}),
      );
      this.hook.set(response.deployHook);
      this.testState.set(
        response.success
          ? { kind: 'succeeded' }
          : {
              kind: 'failed',
              message: this.describeTestFailure(
                response.error ?? 'http_error',
                response.statusCode ?? null,
              ),
            },
      );
    } catch (error) {
      this.testState.set({
        kind: 'failed',
        message: this.apiErrors.read(error, this.t('hook.testError')),
      });
    }
  }

  protected formatDate(value: string): string {
    return new Intl.DateTimeFormat(this.i18n.locale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  }

  private async mutate(
    request: () => Observable<{ deployHook: DeployHookView }>,
    fallback: string,
  ): Promise<void> {
    if (this.busy()) {
      return;
    }

    this.updating.set(true);
    this.actionError.set('');

    try {
      const response = await firstValueFrom(request());
      this.hook.set(response.deployHook);
      this.testState.set({ kind: 'idle' });
    } catch (error) {
      this.actionError.set(this.apiErrors.read(error, fallback));
    } finally {
      this.updating.set(false);
    }
  }

  private describeFailure(
    error: DeployHookFailure,
    statusCode: number | null,
  ): string {
    switch (error) {
      case 'timeout':
        return this.t('hook.timeout');
      case 'network_error':
        return this.t('hook.network');
      case 'http_error':
        return statusCode
          ? this.t('hook.httpFailed', { status: String(statusCode) })
          : this.t('hook.failed');
    }
  }

  /** Test-button copy: says what happened, and that content is unaffected either way. */
  private describeTestFailure(
    error: DeployHookFailure,
    statusCode: number | null,
  ): string {
    switch (error) {
      case 'timeout':
        return this.t('hook.testTimeout');
      case 'network_error':
        return this.t('hook.testNetwork');
      case 'http_error':
        return statusCode
          ? this.t('hook.testHttp', { status: String(statusCode) })
          : this.t('hook.testFailed');
    }
  }
}
