import { injectI18n } from '@etyma/angular';
import { HttpClient } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { LmnCopyIcon } from 'lumen-icons/copy';
import { LmnKeyIcon } from 'lumen-icons/key';
import { LmnPlusIcon } from 'lumen-icons/plus';
import { LmnXMarkIcon } from 'lumen-icons/x-mark';

import { injectApiErrors } from '../../i18n/api-error';
import { i18n } from '../../i18n/i18n';
import { AuthClient } from '../../auth/auth-client';
import { UiBadge } from '../../ui/badge';
import type { BadgeVariants } from '../../ui/badge/variants';
import { UiButton } from '../../ui/button';
import {
  UiDrawer,
  UiDrawerClose,
  UiDrawerContent,
  UiDrawerOverlay,
  UiDrawerTitle,
} from '../../ui/drawer';
import { UiError, UiFormField, UiHint, UiLabel } from '../../ui/form-field';
import { UiInput } from '../../ui/input';

type ProjectTokenScope = 'catalog:read' | 'catalog:write';
type ProjectTokenStatus = 'active' | 'revoked' | 'expired';

type ProjectAccessToken = {
  id: string;
  name: string;
  scopes: ProjectTokenScope[];
  status: ProjectTokenStatus;
  createdAt: string;
  expiresAt?: string;
  revokedAt?: string;
  lastUsedAt?: string;
};

const STATUS_BADGE_VARIANT: Record<
  ProjectTokenStatus,
  NonNullable<BadgeVariants['variant']>
> = {
  active: 'solid',
  revoked: 'destructive',
  expired: 'secondary',
};

@Component({
  selector: 'app-access-tokens-panel',
  imports: [
    UiBadge,
    UiButton,
    UiDrawer,
    UiDrawerClose,
    UiDrawerContent,
    UiDrawerOverlay,
    UiDrawerTitle,
    UiError,
    UiFormField,
    UiHint,
    UiInput,
    UiLabel,
    LmnCopyIcon,
    LmnKeyIcon,
    LmnPlusIcon,
    LmnXMarkIcon,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (!isAdmin()) {
      <p class="text-muted-foreground text-sm">
        {{ t('tokens.adminOnly') }}
      </p>
    } @else {
      <div class="flex flex-wrap items-start justify-between gap-4">
        <p class="text-muted-foreground max-w-lg text-sm">
          {{ t('tokens.description') }}
        </p>
        <button
          type="button"
          [uiDrawer]="createTokenDrawer"
          (click)="openCreateDrawer()"
          class="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-ring inline-flex h-10 shrink-0 items-center gap-2 rounded-lg px-4 text-sm font-medium outline-none focus-visible:ring-2"
        >
          <lmn-plus aria-hidden="true" [size]="16" />
          {{ t('tokens.new') }}
        </button>
      </div>

      @if (loading()) {
        <p class="text-muted-foreground mt-6 text-sm">
          {{ t('tokens.loading') }}
        </p>
      } @else if (loadError() && tokens().length === 0) {
        <p class="text-destructive mt-6 text-sm">{{ loadError() }}</p>
      } @else if (tokens().length === 0) {
        <div
          class="border-border mt-6 grid place-items-center rounded-lg border border-dashed px-6 py-10 text-center"
        >
          <lmn-key
            aria-hidden="true"
            [size]="24"
            class="text-muted-foreground"
          />
          <p class="text-muted-foreground mt-3 text-sm">
            {{ t('tokens.empty') }}
          </p>
        </div>
      } @else {
        <div class="border-border mt-6 overflow-x-auto rounded-lg border">
          <table class="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr
                class="border-border text-muted-foreground border-b text-xs uppercase"
              >
                <th scope="col" class="px-4 py-3 font-medium">
                  {{ t('common.name') }}
                </th>
                <th scope="col" class="px-4 py-3 font-medium">
                  {{ t('tokens.scopes') }}
                </th>
                <th scope="col" class="px-4 py-3 font-medium">
                  {{ t('common.status') }}
                </th>
                <th scope="col" class="px-4 py-3 font-medium">
                  {{ t('tokens.created') }}
                </th>
                <th scope="col" class="px-4 py-3 font-medium">
                  {{ t('tokens.lastUsed') }}
                </th>
                <th scope="col" class="px-4 py-3 font-medium">
                  {{ t('tokens.expires') }}
                </th>
                <th scope="col" class="px-4 py-3 font-medium">
                  <span class="sr-only">{{ t('tokens.actions') }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              @for (token of tokens(); track token.id) {
                <tr
                  class="border-border last:border-b-0 [&:not(:last-child)]:border-b"
                >
                  <td class="px-4 py-3 font-medium">{{ token.name }}</td>
                  <td class="px-4 py-3">
                    <div class="flex flex-wrap gap-1">
                      @for (scope of token.scopes; track scope) {
                        <ui-badge variant="outline">{{ scope }}</ui-badge>
                      }
                    </div>
                  </td>
                  <td class="px-4 py-3">
                    <ui-badge [variant]="statusVariant(token.status)">
                      {{ statusLabel(token.status) }}
                    </ui-badge>
                  </td>
                  <td class="text-muted-foreground px-4 py-3">
                    {{ formatDate(token.createdAt) }}
                  </td>
                  <td class="text-muted-foreground px-4 py-3">
                    {{
                      token.lastUsedAt
                        ? formatDate(token.lastUsedAt)
                        : t('common.never')
                    }}
                  </td>
                  <td class="text-muted-foreground px-4 py-3">
                    {{
                      token.expiresAt
                        ? formatDate(token.expiresAt)
                        : t('common.never')
                    }}
                  </td>
                  <td class="px-4 py-3">
                    @if (confirming()?.id === token.id) {
                      <div class="flex items-center justify-end gap-2">
                        <span class="text-xs font-medium">
                          {{
                            confirming()?.action === 'revoke'
                              ? t('tokens.confirmRevoke')
                              : t('tokens.confirmDelete')
                          }}
                        </span>
                        <ui-button
                          type="button"
                          size="sm"
                          variant="destructive"
                          [disabled]="actingOnId() === token.id"
                          (click)="confirmAction(token)"
                        >
                          {{ t('common.confirm') }}
                        </ui-button>
                        <ui-button
                          type="button"
                          size="sm"
                          variant="outline"
                          [disabled]="actingOnId() === token.id"
                          (click)="cancelConfirm()"
                        >
                          {{ t('common.cancel') }}
                        </ui-button>
                      </div>
                    } @else {
                      <div class="flex items-center justify-end gap-2">
                        @if (token.status === 'active') {
                          <ui-button
                            type="button"
                            size="sm"
                            variant="outline"
                            (click)="requestConfirm(token, 'revoke')"
                          >
                            {{ t('tokens.revoke') }}
                          </ui-button>
                        }
                        <ui-button
                          type="button"
                          size="sm"
                          variant="destructive"
                          (click)="requestConfirm(token, 'delete')"
                        >
                          {{ t('common.delete') }}
                        </ui-button>
                      </div>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }

      @if (actionError()) {
        <ui-error class="mt-3">{{ actionError() }}</ui-error>
      }
    }

    <ng-template #createTokenDrawer>
      <div uiDrawerOverlay></div>
      <section uiDrawerContent side="right" class="flex flex-col p-5">
        <div class="flex items-start justify-between gap-4">
          <h2 uiDrawerTitle>
            {{
              createdSecret() ? t('tokens.createdTitle') : t('tokens.newTitle')
            }}
          </h2>
          <ui-drawer-close (click)="resetCreateState()">
            <lmn-x-mark aria-hidden="true" [size]="16" />
          </ui-drawer-close>
        </div>

        @if (createdSecret(); as secret) {
          <div class="mt-6 flex flex-col gap-4">
            <p class="text-muted-foreground text-sm">
              {{ t('tokens.copyNow') }}
            </p>
            <div
              class="border-border bg-muted rounded-lg border p-3 text-xs break-all select-all"
            >
              {{ secret }}
            </div>
            <ui-button type="button" class="gap-2" (click)="copySecret()">
              <lmn-copy slot="leading" aria-hidden="true" [size]="16" />
              {{ copied() ? t('common.copied') : t('common.copy') }}
            </ui-button>
            <p class="text-muted-foreground text-xs">
              {{ t('tokens.storeAs') }}
            </p>
          </div>
        } @else {
          <form
            class="mt-6 flex flex-1 flex-col gap-5"
            (submit)="submitCreate($event)"
            novalidate
          >
            <ui-form-field>
              <ui-label
                htmlFor="token-name"
                [error]="createSubmitted() && !tokenName().trim()"
              >
                {{ t('common.name') }}
              </ui-label>
              <ui-input
                id="token-name"
                [value]="tokenName()"
                (valueChange)="tokenName.set($event)"
                placeholder="Volt UI — CI"
                autocomplete="off"
                required
              />
              @if (createSubmitted() && !tokenName().trim()) {
                <ui-error>{{ t('tokens.nameRequired') }}</ui-error>
              }
            </ui-form-field>

            <fieldset class="grid gap-3">
              <legend class="text-sm font-medium">
                {{ t('tokens.scopes') }}
              </legend>
              <label class="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  class="border-input mt-0.5 size-4 rounded"
                  [checked]="scopeRead()"
                  [disabled]="scopeWrite()"
                  (change)="onReadChange($any($event.target).checked)"
                />
                <span>
                  {{ t('tokens.read') }}
                  <span class="text-muted-foreground block text-xs">
                    {{ t('tokens.readHint') }}
                  </span>
                </span>
              </label>
              <label class="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  class="border-input mt-0.5 size-4 rounded"
                  [checked]="scopeWrite()"
                  (change)="onWriteChange($any($event.target).checked)"
                />
                <span>
                  {{ t('tokens.write') }}
                  <span class="text-muted-foreground block text-xs">
                    {{ t('tokens.writeHint') }}
                  </span>
                </span>
              </label>
              @if (createSubmitted() && !scopeRead() && !scopeWrite()) {
                <ui-error>{{ t('tokens.scopeRequired') }}</ui-error>
              }
            </fieldset>

            <ui-form-field>
              <ui-label htmlFor="token-expires">{{
                t('tokens.expiration')
              }}</ui-label>
              <ui-input
                id="token-expires"
                type="date"
                [value]="tokenExpiresAt()"
                (valueChange)="tokenExpiresAt.set($event)"
              />
              <ui-hint>{{ t('tokens.expirationHint') }}</ui-hint>
            </ui-form-field>

            @if (createError()) {
              <ui-error>{{ createError() }}</ui-error>
            }

            <div class="mt-auto flex justify-end pt-4">
              <ui-button type="submit" [disabled]="creating()">
                {{ creating() ? t('common.creating') : t('tokens.create') }}
              </ui-button>
            </div>
          </form>
        }
      </section>
    </ng-template>
  `,
})
export class AccessTokensPanel {
  protected readonly i18n = injectI18n(i18n);
  protected readonly t = this.i18n.t;
  protected readonly apiErrors = injectApiErrors();

  readonly projectSlug = input.required<string>();

  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthClient);

  protected readonly isAdmin = computed(
    () => this.auth.user()?.role === 'admin',
  );

  protected readonly tokens = signal<ProjectAccessToken[]>([]);
  protected readonly loading = signal(true);
  protected readonly loadError = signal('');

  protected readonly tokenName = signal('');
  protected readonly scopeRead = signal(true);
  protected readonly scopeWrite = signal(false);
  protected readonly tokenExpiresAt = signal('');
  protected readonly createSubmitted = signal(false);
  protected readonly creating = signal(false);
  protected readonly createError = signal('');
  protected readonly createdSecret = signal<string | null>(null);
  protected readonly copied = signal(false);

  protected readonly confirming = signal<{
    id: string;
    action: 'revoke' | 'delete';
  } | null>(null);
  protected readonly actingOnId = signal<string | null>(null);
  protected readonly actionError = signal('');

  constructor() {
    // Browser-only: this panel nests inside a conditionally-rendered ancestor
    // (`@else if (project(); as project)`), so its constructor only runs once that ancestor's own
    // async load resolves. SSR's pending-request tracking does not reliably wait for HTTP calls
    // started that late in a cascading render, and aborts them once the page is otherwise stable —
    // `afterNextRender` (browser-platforms-only by contract) sidesteps that entirely by deferring
    // the fetch to the real client render.
    afterNextRender(() => void this.load());
  }

  protected async load(): Promise<void> {
    if (!this.isAdmin()) {
      this.loading.set(false);
      return;
    }

    this.loading.set(true);
    this.loadError.set('');

    try {
      const response = await firstValueFrom(
        this.http.get<{ tokens: ProjectAccessToken[] }>(
          `/api/projects/${encodeURIComponent(this.projectSlug())}/tokens`,
        ),
      );
      this.tokens.set(response.tokens);
    } catch {
      this.loadError.set(this.t('tokens.loadError'));
    } finally {
      this.loading.set(false);
    }
  }

  protected openCreateDrawer(): void {
    this.resetCreateState();
  }

  protected resetCreateState(): void {
    this.tokenName.set('');
    this.scopeRead.set(true);
    this.scopeWrite.set(false);
    this.tokenExpiresAt.set('');
    this.createSubmitted.set(false);
    this.createError.set('');
    this.createdSecret.set(null);
    this.copied.set(false);
  }

  protected onReadChange(checked: boolean): void {
    // Write implies read — unchecking read while write is on would be a contradiction, so read
    // stays locked on whenever write is selected (the checkbox is disabled in that state).
    this.scopeRead.set(checked || this.scopeWrite());
  }

  protected onWriteChange(checked: boolean): void {
    this.scopeWrite.set(checked);

    if (checked) {
      this.scopeRead.set(true);
    }
  }

  protected async submitCreate(event: Event): Promise<void> {
    event.preventDefault();
    this.createSubmitted.set(true);
    this.createError.set('');

    if (!this.tokenName().trim() || (!this.scopeRead() && !this.scopeWrite())) {
      return;
    }

    const scopes: ProjectTokenScope[] = this.scopeWrite()
      ? ['catalog:read', 'catalog:write']
      : ['catalog:read'];

    this.creating.set(true);

    try {
      const response = await firstValueFrom(
        this.http.post<{ token: ProjectAccessToken; secret: string }>(
          `/api/projects/${encodeURIComponent(this.projectSlug())}/tokens`,
          {
            name: this.tokenName().trim(),
            scopes,
            ...(this.tokenExpiresAt()
              ? { expiresAt: this.tokenExpiresAt() }
              : {}),
          },
        ),
      );

      this.createdSecret.set(response.secret);
      this.tokens.update((tokens) => [...tokens, response.token]);
    } catch (error) {
      this.createError.set(
        this.apiErrors.read(error, this.t('tokens.createError')),
      );
    } finally {
      this.creating.set(false);
    }
  }

  protected async copySecret(): Promise<void> {
    const secret = this.createdSecret();

    if (!secret) {
      return;
    }

    try {
      await navigator.clipboard.writeText(secret);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      // Clipboard API unavailable or denied — the secret text stays visible and selectable.
    }
  }

  protected requestConfirm(
    token: ProjectAccessToken,
    action: 'revoke' | 'delete',
  ): void {
    this.actionError.set('');
    this.confirming.set({ id: token.id, action });
  }

  protected cancelConfirm(): void {
    this.confirming.set(null);
  }

  protected async confirmAction(token: ProjectAccessToken): Promise<void> {
    const pending = this.confirming();

    if (!pending || pending.id !== token.id) {
      return;
    }

    this.actingOnId.set(token.id);
    this.actionError.set('');

    try {
      if (pending.action === 'revoke') {
        const response = await firstValueFrom(
          this.http.post<{ token: ProjectAccessToken }>(
            `/api/projects/${encodeURIComponent(this.projectSlug())}/tokens/${encodeURIComponent(token.id)}/revoke`,
            {},
          ),
        );
        this.tokens.update((tokens) =>
          tokens.map((item) => (item.id === token.id ? response.token : item)),
        );
      } else {
        await firstValueFrom(
          this.http.delete(
            `/api/projects/${encodeURIComponent(this.projectSlug())}/tokens/${encodeURIComponent(token.id)}`,
          ),
        );
        this.tokens.update((tokens) =>
          tokens.filter((item) => item.id !== token.id),
        );
      }

      this.confirming.set(null);
    } catch (error) {
      this.actionError.set(
        this.apiErrors.read(
          error,
          pending.action === 'revoke'
            ? this.t('tokens.revokeError')
            : this.t('tokens.deleteError'),
        ),
      );
    } finally {
      this.actingOnId.set(null);
    }
  }

  protected statusVariant(
    status: ProjectTokenStatus,
  ): NonNullable<BadgeVariants['variant']> {
    return STATUS_BADGE_VARIANT[status];
  }

  protected statusLabel(status: ProjectTokenStatus): string {
    return this.t(`tokens.${status}`);
  }

  protected formatDate(value: string): string {
    return new Date(value).toLocaleDateString(this.i18n.locale(), {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }
}
