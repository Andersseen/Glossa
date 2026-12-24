import {
  afterRenderEffect,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  input,
} from '@angular/core';
import {
  NgpTabButton,
  injectTabButtonState,
  provideTabButtonState,
} from 'ng-primitives/tabs';

@Component({
  selector: 'ui-tabs-trigger',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [provideTabButtonState()],
  host: {
    class:
      'inline-flex items-center justify-center whitespace-nowrap rounded-sm px-3 py-1.5 text-sm font-medium ring-offset-background transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 cursor-pointer data-[state=active]:border data-[state=active]:border-input data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-sm',
    '[attr.data-state]': "tabButtonState().active() ? 'active' : 'inactive'",
    '[attr.aria-disabled]': "disabled() ? 'true' : null",
  },
  hostDirectives: [
    {
      directive: NgpTabButton,
      inputs: ['ngpTabButtonValue: value', 'ngpTabButtonDisabled: disabled'],
    },
  ],
  template: ` <ng-content /> `,
})
export class UiTabsTrigger {
  readonly value = input.required<string>();
  readonly disabled = input<boolean, unknown>(false, {
    transform: booleanAttribute,
  });
  protected readonly tabButtonState = injectTabButtonState();
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    // On a narrow screen the list scrolls: the active tab must not start out of sight. Only the
    // list moves; `scrollIntoView` would move the page too.
    afterRenderEffect(() => {
      if (!this.tabButtonState().active()) return;

      const tab = this.element.nativeElement;
      const list = tab.parentElement;
      if (!list) return;

      const offset =
        tab.getBoundingClientRect().left - list.getBoundingClientRect().left;
      list.scrollLeft += offset - (list.clientWidth - tab.offsetWidth) / 2;
    });
  }
}
