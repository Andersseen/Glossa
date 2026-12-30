import { injectT } from '@etyma/angular';
import { HttpClient } from '@angular/common/http';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MOVEMENT_DIRECTIVES } from 'angular-movement';
import { LmnFolderIcon } from 'lumen-icons/folder';
import { LmnPlusIcon } from 'lumen-icons/plus';
import { firstValueFrom } from 'rxjs';

import { i18n } from '../../i18n/i18n';
import { usePageTitle } from '../../layout/page-title';
import { AuthClient, type AuthUser } from '../../auth/auth-client';
import { AppShell } from '../../layout/app-shell';
import { EmptyState } from '../../layout/empty-state';
import { PageHeader } from '../../layout/page-header';
import { UiBadge } from '../../ui/badge';
import { buttonVariants } from '../../ui/button/variants';
import {
  UiCard,
  UiCardContent,
  UiCardDescription,
  UiCardHeader,
  UiCardTitle,
} from '../../ui/card';
import { UiSkeleton } from '../../ui/skeleton';

type Project = {
  id: string;
  name: string;
  slug: string;
  sourceLocale: string;
  locales: string[];
};

function devauthMessage(result: string | null) {
  if (result === 'linked') return 'devauth.linked';
  return result === 'in-use' ? 'devauth.inUse' : null;
}

@Component({
  selector: 'app-projects-index',
  imports: [
    AppShell,
    EmptyState,
    PageHeader,
    RouterLink,
    UiBadge,
    LmnFolderIcon,
    LmnPlusIcon,
    UiCard,
    UiCardContent,
    UiCardDescription,
    UiCardHeader,
    UiCardTitle,
    UiSkeleton,
    ...MOVEMENT_DIRECTIVES,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-shell>
      <app-page-header
        [title]="t('nav.projects')"
        [description]="t('projects.description')"
      >
        @if (canWrite()) {
          <a routerLink="/projects/new" [class]="newProjectClass">
            <lmn-plus aria-hidden="true" [size]="16" />
            {{ t('projects.new') }}
          </a>
        }
      </app-page-header>

      @if (deletedProject(); as deleted) {
        <p
          class="border-border bg-muted mt-6 rounded-lg border px-4 py-3 text-sm"
          role="status"
        >
          {{ t('projects.deleted', { name: deleted }) }}
        </p>
      }

      @if (devauthResult) {
        <p
          class="border-border bg-muted mt-6 rounded-lg border px-4 py-3 text-sm"
          role="status"
        >
          {{ t(devauthResult) }}
        </p>
      }

      <div class="mt-10" [move]="'fade-up'">
        @if (loading()) {
          <div
            class="grid gap-4 sm:grid-cols-2"
            [attr.aria-label]="t('projects.loading')"
          >
            <ui-card>
              <ui-card-header>
                <ui-skeleton height="1.25rem" width="45%" />
                <ui-skeleton height="1rem" width="35%" />
              </ui-card-header>
              <ui-card-content class="grid gap-3">
                <ui-skeleton height="1rem" width="60%" />
                <ui-skeleton height="1.5rem" width="75%" />
              </ui-card-content>
            </ui-card>
            <ui-card class="hidden sm:block">
              <ui-card-header>
                <ui-skeleton height="1.25rem" width="50%" />
                <ui-skeleton height="1rem" width="40%" />
              </ui-card-header>
              <ui-card-content class="grid gap-3">
                <ui-skeleton height="1rem" width="55%" />
                <ui-skeleton height="1.5rem" width="70%" />
              </ui-card-content>
            </ui-card>
          </div>
        } @else if (error()) {
          <p class="text-destructive text-sm">{{ error() }}</p>
        } @else if (projects().length === 0) {
          <app-empty-state
            [title]="t('projects.empty')"
            [description]="t('projects.emptyDescription')"
          >
            <lmn-folder
              slot="icon"
              class="text-muted-foreground"
              aria-hidden="true"
            />
            @if (canWrite()) {
              <a routerLink="/projects/new" [class]="emptyActionClass">
                {{ t('projects.new') }}
              </a>
            }
          </app-empty-state>
        } @else {
          <div class="grid gap-4 sm:grid-cols-2">
            @for (project of projects(); track project.id) {
              <a
                [routerLink]="['/projects', project.slug]"
                class="focus-visible:ring-ring rounded-lg outline-none focus-visible:ring-2"
              >
                <ui-card
                  class="hover:border-primary/60 h-full rounded-lg transition hover:shadow-md"
                >
                  <ui-card-header>
                    <ui-card-title>{{ project.name }}</ui-card-title>
                    <ui-card-description>
                      {{ project.slug }}
                    </ui-card-description>
                  </ui-card-header>
                  <ui-card-content class="grid gap-4">
                    <dl
                      class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm"
                    >
                      <dt class="text-muted-foreground">
                        {{ t('common.source') }}
                      </dt>
                      <dd class="font-medium">{{ project.sourceLocale }}</dd>
                      <dt class="text-muted-foreground">
                        {{ t('common.locales') }}
                      </dt>
                      <dd class="flex flex-wrap gap-1.5">
                        @for (locale of project.locales; track locale) {
                          <ui-badge variant="secondary">{{ locale }}</ui-badge>
                        }
                      </dd>
                    </dl>
                  </ui-card-content>
                </ui-card>
              </a>
            }
          </div>
        }
      </div>
    </app-shell>
  `,
})
export default class ProjectsIndexPage {
  protected readonly t = injectT(i18n);

  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthClient);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  /** Set by the project Settings "Delete project" flow, which lands here with `?deleted=<slug>`. */
  protected readonly deletedProject = signal(
    this.route.snapshot.queryParamMap.get('deleted') ?? '',
  );
  /** Set by the DevAuth linking flow, which comes back here with `?devauth=…`. */
  protected readonly devauthResult = devauthMessage(
    this.route.snapshot.queryParamMap.get('devauth'),
  );
  protected readonly newProjectClass = buttonVariants({ variant: 'solid' });
  protected readonly emptyActionClass = buttonVariants({ variant: 'outline' });
  protected readonly projects = signal<Project[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly canWrite = computed(() =>
    ['admin', 'editor'].includes(this.auth.user()?.role ?? ''),
  );

  constructor() {
    usePageTitle(() => this.t('nav.projects'));

    // Not while rendering on the server: that request does not carry the session.
    afterNextRender(() => void this.load());

    // The confirmation is remembered in a signal; drop the query param so a refresh or a shared
    // link does not repeat a message about something that already happened.
    afterNextRender(() => {
      if (this.deletedProject() || this.devauthResult) {
        void this.router.navigate([], {
          queryParams: { deleted: null, devauth: null },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
      }
    });
  }

  private async load(): Promise<void> {
    let user: AuthUser | null;

    try {
      user = await this.auth.loadCurrentUser();
    } catch {
      // No answer is not "no session": say it, rather than loading forever or asking to sign in.
      this.error.set(this.t('projects.loadError'));
      this.loading.set(false);
      return;
    }

    if (!user) {
      await this.router.navigate(['/signin'], {
        queryParams: { redirect: '/projects' },
      });
      return;
    }

    await this.loadProjects();
  }

  private async loadProjects(): Promise<void> {
    try {
      const response = await firstValueFrom(
        this.http.get<{ projects: Project[] }>('/api/projects'),
      );
      this.projects.set(response.projects);
    } catch {
      this.error.set(this.t('projects.loadError'));
    } finally {
      this.loading.set(false);
    }
  }
}
