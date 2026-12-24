import { ChangeDetectionStrategy, Component } from '@angular/core';
import { injectT } from '@etyma/angular';
import { NgpBreadcrumbs } from 'ng-primitives/breadcrumbs';

import { i18n } from '../../i18n/i18n';

@Component({
  selector: 'ui-breadcrumbs',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgpBreadcrumbs],
  template: `<nav ngpBreadcrumbs [attr.aria-label]="t('nav.breadcrumb')">
    <ng-content />
  </nav>`,
})
export class UiBreadcrumbs {
  protected readonly t = injectT(i18n);
}
