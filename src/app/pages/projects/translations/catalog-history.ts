import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  output,
  signal,
  type OnInit,
} from '@angular/core';
import { injectI18n } from '@etyma/angular';
import { firstValueFrom } from 'rxjs';

import { injectApiErrors } from '../../../i18n/api-error';
import { i18n } from '../../../i18n/i18n';
import { UiBadge } from '../../../ui/badge';
import { UiButton } from '../../../ui/button';
import { UiError } from '../../../ui/form-field';
import { UiSkeleton } from '../../../ui/skeleton';
import { localeDisplayName } from './locale-label';
import type {
  CatalogChange,
  CatalogHistoryResponse,
} from './translation-workspace.types';

/** Who changed which texts and when, newest first, with a way back for each change. */
@Component({
  selector: 'app-catalog-history',
  imports: [UiBadge, UiButton, UiError, UiSkeleton],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 class="sr-only">{{ t('history.title') }}</h2>
    <p role="status" class="text-sm" [class.mb-4]="notice()">{{ notice() }}</p>
    @if (restoreError()) {
      <ui-error class="mb-4 block">{{ restoreError() }}</ui-error>
    }

    @if (loading() && entries().length === 0) {
      <div class="grid gap-4" [attr.aria-label]="t('history.loading')">
        <ui-skeleton width="18rem" height="1.25rem" />
        <ui-skeleton width="100%" height="12rem" />
      </div>
    } @else if (loadError()) {
      <div class="grid justify-items-start gap-3">
        <ui-error>{{ loadError() }}</ui-error>
        <ui-button type="button" variant="outline" (click)="load(1)">
          {{ t('common.tryAgain') }}
        </ui-button>
      </div>
    } @else if (entries().length === 0) {
      <p class="text-muted-foreground text-sm">{{ t('history.empty') }}</p>
    } @else {
      <ol class="border-border overflow-hidden rounded-lg border">
        @for (entry of entries(); track entry.id) {
          <li class="border-border border-b px-4 py-4 last:border-b-0">
            <div class="flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="flex flex-wrap items-center gap-2 font-medium">
                  {{ localeName(entry.locale) }}
                  <span class="text-muted-foreground font-mono text-xs">
                    {{ entry.locale }}
                  </span>
                  @if (!entry.previousRevision) {
                    <ui-badge variant="secondary">{{
                      t('history.catalogCreated')
                    }}</ui-badge>
                  } @else if (!entry.revision) {
                    <ui-badge variant="destructive">{{
                      t('history.catalogDeleted')
                    }}</ui-badge>
                  }
                </p>
                <p class="text-muted-foreground mt-1 text-sm break-words">
                  {{ authorName(entry) }} ·
                  <time [attr.datetime]="entry.changedAt">{{
                    formatDate(entry.changedAt)
                  }}</time>
                </p>
              </div>
              <!-- Before a creation there was nothing: undoing it would empty the catalog. -->
              @if (canWrite() && entry.previousRevision) {
                <ui-button
                  type="button"
                  variant="outline"
                  size="sm"
                  [disabled]="restoring() !== null"
                  (click)="restore(entry)"
                >
                  {{
                    restoring() === entry.id
                      ? t('history.restoring')
                      : t('history.restore')
                  }}
                  <span class="sr-only">
                    {{ localeName(entry.locale) }},
                    {{ formatDate(entry.changedAt) }}
                  </span>
                </ui-button>
              }
            </div>

            <ul class="mt-3 grid gap-3">
              @for (change of textsOf(entry); track $index) {
                <li class="text-sm">
                  <p class="font-mono text-xs font-medium break-all">
                    {{ change.path.join('.') }}
                  </p>
                  <dl class="mt-1 grid gap-1 sm:grid-cols-2 sm:gap-4">
                    <div>
                      <dt class="text-muted-foreground text-xs">
                        {{ t('history.before') }}
                      </dt>
                      <dd class="break-words">
                        @if (change.before === null) {
                          <em class="text-muted-foreground">{{
                            t('history.none')
                          }}</em>
                        } @else {
                          <span
                            class="whitespace-pre-wrap"
                            [textContent]="change.before"
                          ></span>
                        }
                      </dd>
                    </div>
                    <div>
                      <dt class="text-muted-foreground text-xs">
                        {{ t('history.after') }}
                      </dt>
                      <dd class="break-words">
                        @if (change.after === null) {
                          <em class="text-muted-foreground">{{
                            t('history.notStored')
                          }}</em>
                        } @else {
                          <span
                            class="whitespace-pre-wrap"
                            [textContent]="change.after"
                          ></span>
                        }
                      </dd>
                    </div>
                  </dl>
                </li>
              }
            </ul>
            @if (entry.total > entry.changes.length) {
              <ui-button
                type="button"
                variant="ghost"
                size="sm"
                class="mt-3"
                (click)="toggleTexts(entry)"
              >
                {{
                  expanded().has(entry.id)
                    ? t('history.showFewer')
                    : t('history.showAll', { count: entry.total })
                }}
              </ui-button>
              @if (expandError() === entry.id) {
                <ui-error class="mt-2 block">
                  {{ t('history.showAllError') }}
                </ui-error>
              }
            }
          </li>
        }
      </ol>

      @if (hasMore()) {
        <ui-button
          type="button"
          variant="outline"
          class="mt-4"
          [disabled]="loading()"
          (click)="load(page() + 1)"
        >
          {{ t('history.loadMore') }}
        </ui-button>
      }
    }
  `,
})
export class CatalogHistory implements OnInit {
  readonly projectSlug = input.required<string>();
  readonly canWrite = input(false);

  /** A restore changed the catalogs, so whatever shows them must read them again. */
  readonly restored = output();

  private readonly http = inject(HttpClient);
  private readonly i18n = injectI18n(i18n);
  private readonly apiErrors = injectApiErrors();
  protected readonly t = this.i18n.t;

  protected readonly entries = signal<CatalogChange[]>([]);
  protected readonly page = signal(1);
  protected readonly hasMore = signal(false);
  protected readonly loading = signal(true);
  protected readonly loadError = signal('');
  protected readonly restoring = signal<string | null>(null);
  protected readonly restoreError = signal('');
  protected readonly notice = signal('');

  /** All the texts of the changes opened in full, by change id. */
  protected readonly expanded = signal<
    ReadonlyMap<string, CatalogChange['changes']>
  >(new Map());
  protected readonly expandError = signal<string | null>(null);

  protected readonly localeName = localeDisplayName;

  ngOnInit(): void {
    void this.load(1);
  }

  protected authorName({ author }: CatalogChange): string {
    if (!author) return this.t('history.unknownAuthor');

    return author.type === 'token'
      ? this.t('history.byToken', { name: author.name })
      : author.name;
  }

  protected formatDate(value: string): string {
    return new Intl.DateTimeFormat(this.i18n.locale(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  }

  protected textsOf(entry: CatalogChange): CatalogChange['changes'] {
    return this.expanded().get(entry.id) ?? entry.changes;
  }

  protected async toggleTexts({ id }: CatalogChange): Promise<void> {
    this.expandError.set(null);

    if (this.expanded().has(id)) {
      this.expanded.update(
        (expanded) => new Map([...expanded].filter(([open]) => open !== id)),
      );
      return;
    }

    try {
      const { change } = await firstValueFrom(
        this.http.get<{ change: CatalogChange }>(
          `${this.url()}/${encodeURIComponent(id)}`,
        ),
      );
      this.expanded.update((expanded) =>
        new Map(expanded).set(id, change.changes),
      );
    } catch {
      this.expandError.set(id);
    }
  }

  protected async load(page: number): Promise<void> {
    this.loading.set(true);
    this.loadError.set('');

    try {
      const response = await firstValueFrom(
        this.http.get<CatalogHistoryResponse>(this.url(), {
          params: { page },
        }),
      );
      const known = page === 1 ? [] : this.entries();
      const ids = new Set(known.map(({ id }) => id));

      // A change made meanwhile shifts the pages, so one entry can come twice.
      this.entries.set([
        ...known,
        ...response.entries.filter(({ id }) => !ids.has(id)),
      ]);
      this.page.set(page);
      this.hasMore.set(response.hasMore);
    } catch (error) {
      this.loadError.set(this.apiErrors.read(error, this.t('history.error')));
    } finally {
      this.loading.set(false);
    }
  }

  protected async restore(entry: CatalogChange): Promise<void> {
    this.restoring.set(entry.id);
    this.restoreError.set('');
    this.notice.set('');

    try {
      const { restored } = await firstValueFrom(
        this.http.post<{ restored: boolean }>(
          `${this.url()}/${encodeURIComponent(entry.id)}/restore`,
          {},
        ),
      );
      const locale = localeDisplayName(entry.locale);
      this.notice.set(
        this.t(restored ? 'history.restored' : 'history.unchanged', { locale }),
      );

      if (restored) {
        this.restored.emit();
        await this.load(1);
      }
    } catch (error) {
      this.restoreError.set(
        this.apiErrors.read(error, this.t('history.restoreError')),
      );
    } finally {
      this.restoring.set(null);
    }
  }

  private url(): string {
    return `/api/projects/${encodeURIComponent(this.projectSlug())}/history`;
  }
}
