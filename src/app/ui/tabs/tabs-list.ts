import { ChangeDetectionStrategy, Component } from '@angular/core';
import { provideRovingFocusGroupState } from 'ng-primitives/roving-focus';
import { NgpTabList, provideTabListState } from 'ng-primitives/tabs';

@Component({
  selector: 'ui-tabs-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [],
  providers: [provideTabListState(), provideRovingFocusGroupState()],
  host: {
    class:
      'flex h-10 w-fit max-w-full items-center justify-start overflow-x-auto rounded-md bg-muted p-1 text-muted-foreground',
  },
  hostDirectives: [NgpTabList],
  template: ` <ng-content /> `,
})
export class UiTabsList {}
