import { injectT } from '@etyma/angular';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  linkedSignal,
  output,
} from '@angular/core';

import { i18n } from '../../../i18n/i18n';
import { UiBadge } from '../../../ui/badge';
import { UiButton } from '../../../ui/button';
import { UiError, UiFormField, UiHint, UiLabel } from '../../../ui/form-field';
import { UiTextarea } from '../../../ui/textarea';
import { localeDisplayName } from './locale-label';
import type {
  TranslationEntry,
  TranslationFieldChange,
} from './translation-workspace.types';

type LocaleField = {
  locale: string;
  label: string;
  isSource: boolean;
  exists: boolean;
  original: string;
  value: string;
  dirty: boolean;
  /** The stored value moved on after this edit began (someone else saved). */
  changedMeanwhile: boolean;
  inputId: string;
};

type Drafts = Record<string, { value: string; base: string }>;

@Component({
  selector: 'app-translation-key-editor',
  imports: [
    UiBadge,
    UiButton,
    UiError,
    UiFormField,
    UiHint,
    UiLabel,
    UiTextarea,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="grid gap-6">
      <div>
        <p class="text-muted-foreground text-xs font-medium">
          {{ t('workspace.translationKey') }}
        </p>
        <h2 class="mt-1 font-mono text-base font-semibold break-all">
          {{ entry().key }}
        </h2>
        <p class="mt-2 flex flex-wrap items-center gap-2">
          @if (entry().complete) {
            <ui-badge variant="secondary">
              {{ entry().translatedCount }} / {{ entry().totalLocales }}
            </ui-badge>
          } @else {
            <ui-badge variant="outline">
              {{ entry().translatedCount }} / {{ entry().totalLocales }}
            </ui-badge>
            <ui-badge variant="destructive">{{ t('common.missing') }}</ui-badge>
          }
        </p>
      </div>

      <div class="grid gap-5">
        @for (field of fields(); track field.locale) {
          <ui-form-field>
            <ui-label [htmlFor]="field.inputId">
              <span class="flex flex-wrap items-center gap-2">
                {{ field.label }}
                <span class="text-muted-foreground font-mono text-xs">
                  {{ field.locale }}
                </span>
                @if (field.isSource) {
                  <ui-badge variant="outline">{{
                    t('common.source')
                  }}</ui-badge>
                }
                @if (!field.exists) {
                  <ui-badge variant="secondary">{{
                    t('workspace.notTranslated')
                  }}</ui-badge>
                }
              </span>
            </ui-label>
            <ui-textarea
              [id]="field.inputId"
              [value]="field.value"
              (valueChange)="setDraft(field.locale, $event)"
              [rows]="3"
              [readonly]="!canWrite()"
              spellcheck="false"
            />
            @if (field.changedMeanwhile) {
              <ui-hint>
                {{ t('workspace.changedMeanwhile', { text: field.original }) }}
              </ui-hint>
            }
          </ui-form-field>
        }
      </div>

      @if (error()) {
        <ui-error>{{ error() }}</ui-error>
      }

      <div class="flex flex-wrap items-center justify-between gap-3">
        <p class="text-muted-foreground text-sm" aria-live="polite">
          @if (saving()) {
            {{ t('common.saving') }}
          } @else if (saved()) {
            {{ t('common.saved') }}
          } @else if (canWrite() && dirtyLocales().length > 0) {
            {{ t('workspace.unsaved', { count: dirtyLocales().length }) }}
          }
        </p>
        @if (canWrite()) {
          <ui-button
            type="button"
            [disabled]="saving() || dirtyLocales().length === 0"
            (click)="submit()"
          >
            {{ saving() ? t('common.saving') : t('common.save') }}
          </ui-button>
        }
      </div>
    </div>
  `,
})
export class TranslationKeyEditor {
  protected readonly t = injectT(i18n);

  readonly entry = input.required<TranslationEntry>();
  readonly sourceLocale = input.required<string>();
  readonly locales = input.required<readonly string[]>();
  readonly canWrite = input(false);
  readonly saving = input(false);
  readonly saved = input(false);
  readonly error = input('');

  readonly save = output<TranslationFieldChange[]>();
  /** Lets the workspace disable Rename/Delete while an edit is unsaved, without lifting draft state up. */
  readonly dirtyChange = output<boolean>();

  /**
   * What the user typed, per locale, with the stored value they started from. Switching keys clears
   * it. When the same key is re-read (after a save or a reload) only text that still differs from
   * what is stored survives, so a reload after a conflict never throws typed text away.
   */
  private readonly drafts = linkedSignal<TranslationEntry, Drafts>({
    source: this.entry,
    computation: (entry, previous) => {
      if (previous?.source.key !== entry.key) return {};

      return Object.fromEntries(
        Object.entries(previous.value).filter(
          ([locale, draft]) =>
            draft.value !== (entry.values[locale]?.value ?? ''),
        ),
      );
    },
  });

  constructor() {
    effect(() => this.dirtyChange.emit(this.dirtyLocales().length > 0));
  }

  protected readonly fields = computed<LocaleField[]>(() => {
    const originals = this.originalValues();
    const drafts = this.drafts();
    const entry = this.entry();
    const keyId = entry.key.replace(/[^a-zA-Z0-9]+/g, '-');

    return this.orderedLocales().map((locale) => {
      const original = originals[locale] ?? '';
      const draft = drafts[locale];
      const value = draft?.value ?? original;

      return {
        locale,
        label: localeDisplayName(locale),
        isSource: locale === this.sourceLocale(),
        exists: entry.values[locale]?.exists ?? false,
        original,
        value,
        dirty: value !== original,
        changedMeanwhile:
          draft !== undefined && value !== original && draft.base !== original,
        inputId: `translation-${keyId}-${locale}`,
      };
    });
  });

  protected readonly dirtyLocales = computed(() =>
    this.fields()
      .filter((field) => field.dirty)
      .map((field) => field.locale),
  );

  protected setDraft(locale: string, value: string): void {
    const stored = this.originalValues()[locale] ?? '';

    this.drafts.update((drafts) => ({
      ...drafts,
      [locale]: { value, base: drafts[locale]?.base ?? stored },
    }));
  }

  /** Only the locales the human actually touched are submitted — never the whole key. */
  protected submit(): void {
    const changes = this.fields()
      .filter((field) => field.dirty)
      .map((field) => ({ locale: field.locale, value: field.value }));

    if (changes.length > 0) {
      this.save.emit(changes);
    }
  }

  /** Source locale first — it is the value every other locale is translated from. */
  private readonly orderedLocales = computed(() => {
    const source = this.sourceLocale();
    const rest = this.locales().filter((locale) => locale !== source);
    return this.locales().includes(source) ? [source, ...rest] : rest;
  });

  private readonly originalValues = computed(() => {
    const entry = this.entry();
    const values: Record<string, string> = {};

    for (const locale of this.orderedLocales()) {
      values[locale] = entry.values[locale]?.value ?? '';
    }

    return values;
  });
}
