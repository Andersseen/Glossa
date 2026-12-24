import { injectT } from '@etyma/angular';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';

import { injectApiErrors } from '../../../i18n/api-error';
import { i18n } from '../../../i18n/i18n';
import { UiButton } from '../../../ui/button';
import { buttonVariants } from '../../../ui/button/variants';
import {
  UiDrawer,
  UiDrawerClose,
  UiDrawerContent,
  UiDrawerDescription,
  UiDrawerOverlay,
  UiDrawerTitle,
} from '../../../ui/drawer';
import { UiError } from '../../../ui/form-field';
import { localeDisplayName } from './locale-label';
import type {
  TranslationCatalogState,
  TranslationEntry,
} from './translation-workspace.types';

/** Self-contained like `RenameKeyPanel` — owns its own drawer, request, and error state. */
@Component({
  selector: 'app-delete-key-panel',
  imports: [
    UiButton,
    UiDrawer,
    UiDrawerClose,
    UiDrawerContent,
    UiDrawerDescription,
    UiDrawerOverlay,
    UiDrawerTitle,
    UiError,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button
      type="button"
      [uiDrawer]="deleteDrawer"
      [disabled]="disabled()"
      (click)="resetState()"
      class="border-destructive/40 text-destructive hover:bg-destructive/10 focus-visible:ring-ring inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium outline-none focus-visible:ring-2 disabled:pointer-events-none disabled:opacity-50"
    >
      {{ t('keys.delete') }}
    </button>

    <ng-template #deleteDrawer let-close="close">
      <div uiDrawerOverlay></div>
      <section
        uiDrawerContent
        side="right"
        class="flex w-[440px] max-w-[92vw] flex-col p-5"
      >
        <h2 uiDrawerTitle>{{ t('keys.deleteTitle') }}</h2>
        <p uiDrawerDescription class="mt-2">
          {{ t('keys.deleteWarning') }}
        </p>

        <div class="mt-6 flex flex-1 flex-col gap-4 overflow-y-auto">
          <p class="font-mono text-sm font-semibold break-all">
            {{ entry().key }}
          </p>

          @if (translatedValues().length > 0) {
            <dl class="grid gap-3">
              @for (value of translatedValues(); track value.locale) {
                <div>
                  <dt class="text-muted-foreground text-xs font-medium">
                    {{ value.label }}
                  </dt>
                  <dd class="text-sm break-words">{{ value.value }}</dd>
                </div>
              }
            </dl>
          }

          @if (error()) {
            <ui-error>{{ error() }}</ui-error>
          }

          <div class="flex justify-end gap-3">
            <ui-drawer-close
              srLabel=""
              [class]="cancelButtonClass"
              (click)="resetState()"
            >
              {{ t('common.cancel') }}
            </ui-drawer-close>
            <ui-button
              type="button"
              variant="destructive"
              [disabled]="submitting()"
              (click)="submit(close)"
            >
              {{ submitting() ? t('common.deleting') : t('keys.deleteAction') }}
            </ui-button>
          </div>
        </div>
      </section>
    </ng-template>
  `,
})
export class DeleteKeyPanel {
  protected readonly t = injectT(i18n);
  protected readonly apiErrors = injectApiErrors();

  readonly projectSlug = input.required<string>();
  readonly entry = input.required<TranslationEntry>();
  readonly catalogs = input.required<Record<string, TranslationCatalogState>>();
  readonly disabled = input(false);

  readonly deleted = output<void>();

  private readonly http = inject(HttpClient);

  protected readonly cancelButtonClass = buttonVariants({
    variant: 'outline',
    size: 'md',
  });

  protected readonly error = signal('');
  protected readonly submitting = signal(false);

  protected readonly translatedValues = computed(() =>
    Object.entries(this.entry().values)
      .filter(([, value]) => value.exists)
      .map(([locale, value]) => ({
        locale,
        label: localeDisplayName(locale),
        value: value.value ?? '',
      })),
  );

  protected resetState(): void {
    this.error.set('');
    this.submitting.set(false);
  }

  protected async submit(close: () => void): Promise<void> {
    if (this.submitting()) {
      return;
    }

    this.submitting.set(true);
    this.error.set('');

    try {
      await firstValueFrom(
        this.http.post(
          `/api/projects/${encodeURIComponent(this.projectSlug())}/translations/delete`,
          {
            key: this.entry().key,
            expectedRevisions: this.expectedRevisions(),
          },
        ),
      );

      this.deleted.emit();
      close();
    } catch (error) {
      this.reportFailure(error);
    } finally {
      this.submitting.set(false);
    }
  }

  private expectedRevisions(): Record<string, string> {
    const revisions: Record<string, string> = {};

    for (const [locale, state] of Object.entries(this.catalogs())) {
      if (state.revision) {
        revisions[locale] = state.revision;
      }
    }

    return revisions;
  }

  private reportFailure(error: unknown): void {
    if (!(error instanceof HttpErrorResponse)) {
      this.error.set(this.t('keys.deleteError'));
      return;
    }

    const code = error.error?.error?.code;

    if (code === 'CATALOG_REVISION_CONFLICT') {
      this.error.set(this.t('keys.deleteConflict'));
      return;
    }

    this.error.set(this.apiErrors.read(error, this.t('keys.deleteError')));
  }
}
