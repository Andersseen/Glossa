import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  signal,
} from '@angular/core';
import { provideRovingFocusGroupState } from 'ng-primitives/roving-focus';
import { NgpTabList, provideTabListState } from 'ng-primitives/tabs';

type HiddenSide = 'start' | 'end' | 'both';

@Component({
  selector: 'ui-tabs-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [],
  providers: [provideTabListState(), provideRovingFocusGroupState()],
  host: {
    class:
      'flex h-10 w-fit max-w-full items-center justify-start overflow-x-auto rounded-md bg-muted p-1 text-muted-foreground data-[more=both]:mask-x-from-[calc(100%-3rem)] data-[more=end]:mask-r-from-[calc(100%-3rem)] data-[more=start]:mask-l-from-[calc(100%-3rem)]',
    '[attr.data-more]': 'more()',
    '(scroll)': 'measure()',
  },
  hostDirectives: [NgpTabList],
  template: ` <ng-content /> `,
})
export class UiTabsList {
  /** Where there are tabs out of sight; that edge fades out, so it is clear the bar slides. */
  protected readonly more = signal<HiddenSide | null>(null);
  private readonly list =
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    const destroyRef = inject(DestroyRef);

    afterNextRender(() => {
      // Both the bar (the screen turns) and its tabs (the language changes) can change width.
      const observer = new ResizeObserver(() => this.measure());
      observer.observe(this.list);
      for (const tab of this.list.children) observer.observe(tab);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  protected measure(): void {
    const { scrollLeft, scrollWidth, clientWidth } = this.list;
    // One pixel of margin: browsers round these measures differently.
    const start = scrollLeft > 1;
    const end = scrollLeft + clientWidth < scrollWidth - 1;

    this.more.set(start && end ? 'both' : start ? 'start' : end ? 'end' : null);
  }
}
