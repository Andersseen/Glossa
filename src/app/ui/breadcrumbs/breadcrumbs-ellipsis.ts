import { ChangeDetectionStrategy, Component } from '@angular/core';
import { injectT } from '@etyma/angular';
import { NgpBreadcrumbEllipsis } from 'ng-primitives/breadcrumbs';

import { i18n } from '../../i18n/i18n';

@Component({
  selector: 'ui-breadcrumb-ellipsis',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgpBreadcrumbEllipsis],
  host: { class: 'inline-flex items-center' },
  template: `
    <span
      ngpBreadcrumbEllipsis
      class="flex h-9 w-9 items-center justify-center"
      [attr.aria-label]="t('common.more')"
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="24"
        height="24"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        class="h-4 w-4"
        aria-hidden="true"
      >
        <circle cx="12" cy="12" r="1" />
        <circle cx="19" cy="12" r="1" />
        <circle cx="5" cy="12" r="1" />
      </svg>
    </span>
  `,
})
export class UiBreadcrumbEllipsis {
  protected readonly t = injectT(i18n);
}
