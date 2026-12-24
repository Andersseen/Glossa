import {
  computed,
  DestroyRef,
  inject,
  Injectable,
  signal,
  type Signal,
} from '@angular/core';
import type { CanDeactivateFn } from '@angular/router';

const DISCARD_QUESTION = 'You have unsaved changes. Leave without saving them?';

/** Knows whether any open form has unsaved work, and asks before it would be lost. */
@Injectable({ providedIn: 'root' })
export class UnsavedChanges {
  private readonly forms = signal<readonly Signal<boolean>[]>([]);
  readonly any = computed(() => this.forms().some((dirty) => dirty()));

  /** Registers a form's `dirty` signal for as long as the calling component lives. */
  watch(dirty: Signal<boolean>, destroyRef: DestroyRef): void {
    this.forms.update((forms) => [...forms, dirty]);
    destroyRef.onDestroy(() =>
      this.forms.update((forms) => forms.filter((form) => form !== dirty)),
    );
  }

  /** `true` when there is nothing to lose or the user agrees to lose it. Browser only. */
  confirmDiscard(dirty: boolean = this.any()): boolean {
    return !dirty || window.confirm(DISCARD_QUESTION);
  }

  /** Stops protecting the open forms, once the user has agreed to lose what they hold. */
  forget(): void {
    this.forms.set([]);
  }

  /** Closing the tab or reloading: the browser shows its own question, in its own words. */
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.any()) event.preventDefault();
  }
}

/** Shorthand for a component's field initializer or constructor. */
export function watchUnsavedChanges(dirty: Signal<boolean>): UnsavedChanges {
  const unsaved = inject(UnsavedChanges);
  unsaved.watch(dirty, inject(DestroyRef));
  return unsaved;
}

/** Route guard for pages with forms. */
export const confirmLeavingUnsaved: CanDeactivateFn<unknown> = () =>
  inject(UnsavedChanges).confirmDiscard();
