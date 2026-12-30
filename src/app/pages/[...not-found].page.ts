import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { injectResponse } from '@analogjs/router/tokens';
import { injectT } from '@etyma/angular';

import { i18n } from '../i18n/i18n';
import { usePageTitle } from '../layout/page-title';
import { buttonVariants } from '../ui/button/variants';

@Component({
  selector: 'app-not-found',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main
      class="bg-background text-foreground flex min-h-screen items-center justify-center px-5 py-10"
    >
      <section class="grid w-full max-w-sm justify-items-start gap-4">
        <p class="text-muted-foreground text-sm font-medium">404</p>
        <h1 class="text-3xl font-semibold tracking-normal">
          {{ t('notFound.title') }}
        </h1>
        <p class="text-muted-foreground text-base leading-7">
          {{ t('notFound.description') }}
        </p>
        <a routerLink="/projects" [class]="linkClass">
          {{ t('notFound.back') }}
        </a>
      </section>
    </main>
  `,
})
export default class NotFoundPage {
  protected readonly t = injectT(i18n);
  protected readonly linkClass = buttonVariants({ variant: 'solid' });

  constructor() {
    usePageTitle(() => this.t('notFound.title'));

    // Present only while rendering on the server, which is what answers the browser's request.
    const response = injectResponse();
    if (response) response.statusCode = 404;
  }
}
