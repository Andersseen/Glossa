import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { UnsavedChanges } from './layout/unsaved-changes';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(window:beforeunload)': 'unsaved.onBeforeUnload($event)' },
  template: `<router-outlet />`,
})
export class App {
  protected readonly unsaved = inject(UnsavedChanges);
}
