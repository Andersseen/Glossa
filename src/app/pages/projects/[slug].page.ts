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
import type { RouteMeta } from '@analogjs/router';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MOVEMENT_DIRECTIVES } from 'angular-movement';
import { LmnDocumentTextIcon } from 'lumen-icons/document-text';
import { firstValueFrom } from 'rxjs';

import { i18n } from '../../i18n/i18n';
import { usePageTitle } from '../../layout/page-title';
import { AuthClient, type AuthUser } from '../../auth/auth-client';
import { AppShell } from '../../layout/app-shell';
import { confirmLeavingUnsaved } from '../../layout/unsaved-changes';
import { PageHeader } from '../../layout/page-header';
import { AccessTokensPanel } from './access-tokens-panel';
import { CatalogImportPanel } from './catalog-import/catalog-import-panel';
import { DeliveryPanel, type DeliveryProject } from './delivery-panel';
import { ProjectSettingsPanel } from './project-settings-panel';
import type { Project } from './project.types';
import { TranslationsPanel } from './translations/translations-panel';
import { UiBadge } from '../../ui/badge';
import {
  UiBreadcrumbItem,
  UiBreadcrumbLink,
  UiBreadcrumbList,
  UiBreadcrumbPage,
  UiBreadcrumbSeparator,
  UiBreadcrumbs,
} from '../../ui/breadcrumbs';
import { buttonVariants } from '../../ui/button/variants';
import { UiCard, UiCardContent } from '../../ui/card';
import { UiSeparator } from '../../ui/separator';
import {
  UiTabs,
  UiTabsContent,
  UiTabsList,
  UiTabsTrigger,
} from '../../ui/tabs';
import { UiSkeleton } from '../../ui/skeleton';

type Catalog = {
  locale: string;
};

export const routeMeta: RouteMeta = {
  canDeactivate: [confirmLeavingUnsaved],
};

@Component({
  selector: 'app-project-detail',
  imports: [
    AccessTokensPanel,
    AppShell,
    CatalogImportPanel,
    DeliveryPanel,
    PageHeader,
    ProjectSettingsPanel,
    RouterLink,
    TranslationsPanel,
    LmnDocumentTextIcon,
    UiBadge,
    UiBreadcrumbItem,
    UiBreadcrumbLink,
    UiBreadcrumbList,
    UiBreadcrumbPage,
    UiBreadcrumbSeparator,
    UiBreadcrumbs,
    UiCard,
    UiCardContent,
    UiSeparator,
    UiSkeleton,
    UiTabs,
    UiTabsContent,
    UiTabsList,
    UiTabsTrigger,
    ...MOVEMENT_DIRECTIVES,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-shell>
      @if (loading()) {
        <div
          class="grid max-w-4xl gap-8"
          [attr.aria-label]="t('project.loading')"
        >
          <ui-skeleton width="14rem" height="1rem" />
          <div class="grid gap-3">
            <ui-skeleton width="9rem" height="1rem" />
            <ui-skeleton width="18rem" height="2rem" />
          </div>
          <ui-card>
            <ui-card-content class="grid gap-5 pt-6">
              <ui-skeleton width="11rem" height="1.25rem" />
              <ui-skeleton width="100%" height="1px" />
              <ui-skeleton width="60%" height="1.25rem" />
              <ui-skeleton width="75%" height="1.25rem" />
            </ui-card-content>
          </ui-card>
        </div>
      } @else if (error()) {
        <p class="text-destructive mt-10 text-sm">{{ error() }}</p>
      } @else if (project(); as project) {
        <ui-breadcrumbs>
          <ui-breadcrumb-list>
            <ui-breadcrumb-item>
              <ui-breadcrumb-link href="/projects">{{
                t('nav.projects')
              }}</ui-breadcrumb-link>
            </ui-breadcrumb-item>
            <ui-breadcrumb-separator />
            <ui-breadcrumb-item>
              <ui-breadcrumb-page>{{ project.name }}</ui-breadcrumb-page>
            </ui-breadcrumb-item>
          </ui-breadcrumb-list>
        </ui-breadcrumbs>

        <app-page-header
          class="mt-8"
          [title]="project.name"
          [description]="t('project.description')"
          [move]="'fade-up'"
        >
          <p slot="meta" class="text-muted-foreground mt-2 text-sm">
            {{ project.slug }}
          </p>
        </app-page-header>

        <ui-tabs
          class="mt-10 block"
          [value]="activeTab()"
          (valueChange)="onTabChange($event)"
        >
          <ui-tabs-list [attr.aria-label]="t('project.sections')">
            <ui-tabs-trigger value="overview">{{
              t('project.overview')
            }}</ui-tabs-trigger>
            <ui-tabs-trigger value="translations">
              {{ t('project.translations') }}
            </ui-tabs-trigger>
            <ui-tabs-trigger value="tokens">{{
              t('project.tokens')
            }}</ui-tabs-trigger>
            <ui-tabs-trigger value="delivery">{{
              t('project.delivery')
            }}</ui-tabs-trigger>
            <ui-tabs-trigger value="settings">{{
              t('project.settings')
            }}</ui-tabs-trigger>
          </ui-tabs-list>

          <ui-tabs-content value="overview" class="mt-8">
            <section [move]="'fade-up'">
              <h2 class="text-xl font-semibold">{{ t('project.overview') }}</h2>
              <ui-separator class="my-4" />
              <dl class="grid gap-6 sm:grid-cols-2">
                <div>
                  <dt class="text-muted-foreground text-sm">
                    {{ t('common.sourceLocale') }}
                  </dt>
                  <dd class="mt-2 text-lg font-semibold">
                    {{ project.sourceLocale }}
                  </dd>
                </div>
                <div>
                  <dt class="text-muted-foreground text-sm">
                    {{ t('common.locales') }}
                  </dt>
                  <dd class="mt-2 flex flex-wrap gap-2">
                    @for (locale of project.locales; track locale) {
                      <ui-badge variant="secondary">{{ locale }}</ui-badge>
                    }
                  </dd>
                </div>
              </dl>
            </section>

            <section class="mt-10" [move]="'fade-up'">
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 class="text-xl font-semibold">
                    {{ t('project.catalogs') }}
                  </h2>
                  <p class="text-muted-foreground mt-1 text-sm">
                    {{ t('project.catalogsHint') }}
                  </p>
                </div>
                <div class="flex flex-wrap items-center gap-3">
                  @if (catalogs().length > 0) {
                    <a
                      [href]="exportUrl(project.slug)"
                      download
                      [class]="exportLinkClass"
                    >
                      {{ t('project.export') }}
                    </a>
                  }
                  @if (canWrite()) {
                    <app-catalog-import-panel
                      [projectSlug]="project.slug"
                      [project]="project"
                      (imported)="reloadCatalogs()"
                    />
                  }
                </div>
              </div>
              <ui-separator class="my-4" />
              <div class="border-border overflow-hidden rounded-lg border">
                @for (catalog of catalogRows(); track catalog.locale) {
                  <a
                    [routerLink]="[
                      '/projects',
                      project.slug,
                      'catalogs',
                      catalog.locale,
                    ]"
                    class="border-border hover:bg-muted focus-visible:ring-ring grid gap-3 px-4 py-3 text-sm outline-none last:border-b-0 focus-visible:ring-2 focus-visible:ring-inset sm:grid-cols-[1fr_auto_auto] sm:items-center"
                    [class.border-b]="!$last"
                  >
                    <div class="flex min-w-0 items-center gap-3">
                      <lmn-document-text
                        class="text-muted-foreground shrink-0"
                        aria-hidden="true"
                        [size]="20"
                      />
                      <span class="font-medium">{{ catalog.fileName }}</span>
                    </div>
                    <div>
                      @if (catalog.source) {
                        <ui-badge variant="outline">{{
                          t('common.sourceLocale')
                        }}</ui-badge>
                      }
                    </div>
                    @if (catalog.ready) {
                      <ui-badge variant="solid">{{
                        t('common.ready')
                      }}</ui-badge>
                    } @else {
                      <ui-badge variant="secondary">{{
                        t('common.notCreated')
                      }}</ui-badge>
                    }
                  </a>
                }
              </div>
            </section>
          </ui-tabs-content>

          <ui-tabs-content value="translations" class="mt-8">
            @if (translationsOpened()) {
              <app-translations-panel
                [projectSlug]="project.slug"
                [canWrite]="canWrite()"
              />
            }
          </ui-tabs-content>

          <ui-tabs-content value="tokens" class="mt-8">
            <app-access-tokens-panel [projectSlug]="project.slug" />
          </ui-tabs-content>

          <ui-tabs-content value="delivery" class="mt-8">
            <app-delivery-panel
              [projectSlug]="project.slug"
              [project]="project"
              [active]="activeTab() === 'delivery'"
              (projectUpdated)="onProjectUpdated($event)"
            />
          </ui-tabs-content>

          <ui-tabs-content value="settings" class="mt-8">
            @if (settingsOpened()) {
              <app-project-settings-panel
                [project]="project"
                [canWrite]="canWrite()"
                [catalogLocales]="catalogLocales()"
                (saved)="onProjectSaved($event)"
              />
            }
          </ui-tabs-content>
        </ui-tabs>
      }
    </app-shell>
  `,
})
export default class ProjectDetailPage {
  protected readonly t = injectT(i18n);

  private readonly auth = inject(AuthClient);
  private readonly http = inject(HttpClient);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  protected readonly project = signal<Project | null>(null);
  protected readonly catalogs = signal<Catalog[]>([]);
  protected readonly loading = signal(true);
  protected readonly error = signal('');
  protected readonly catalogRows = computed(() => {
    const project = this.project();

    if (!project) {
      return [];
    }

    const readyLocales = new Set(
      this.catalogs().map((catalog) => catalog.locale),
    );

    return project.locales.map((locale) => ({
      locale,
      fileName: `${locale}.json`,
      source: locale === project.sourceLocale,
      ready: readyLocales.has(locale),
    }));
  });
  protected readonly catalogLocales = computed(() =>
    this.catalogs().map((catalog) => catalog.locale),
  );
  protected readonly canWrite = computed(() =>
    ['admin', 'editor'].includes(this.auth.user()?.role ?? ''),
  );

  private readonly slug = this.route.snapshot.paramMap.get('slug') ?? '';
  protected readonly activeTab = signal(
    readInitialTab(this.route.snapshot.queryParamMap.get('tab')),
  );
  /**
   * The tab primitive keeps every panel mounted, so the workspace is created only once the
   * Translations tab has actually been opened — a project page visit never pays for a full
   * workspace request the human did not ask for.
   */
  protected readonly translationsOpened = signal(
    this.activeTab() === 'translations',
  );

  /**
   * Same lazy mount for Settings: its form is only created once the tab is opened, so the
   * always-mounted tab panels never carry a second, hidden "Name"/"Locale" form alongside the
   * ones on Overview, Access tokens and the catalog import panel.
   */
  protected readonly settingsOpened = signal(this.activeTab() === 'settings');

  constructor() {
    usePageTitle(() => this.project()?.name ?? this.slug);

    // Not while rendering on the server: that request does not carry the session.
    afterNextRender(() => void this.load());
  }

  protected readonly exportLinkClass = buttonVariants({
    variant: 'outline',
    size: 'md',
  });

  protected exportUrl(slug: string): string {
    return `/api/projects/${encodeURIComponent(slug)}/export`;
  }

  protected onTabChange(value: string | undefined): void {
    const tab = value ?? 'overview';
    this.activeTab.set(tab);

    if (tab === 'settings') {
      this.settingsOpened.set(true);
    }

    if (tab === 'translations') {
      this.translationsOpened.set(true);
    }
  }

  protected onProjectUpdated(updated: DeliveryProject): void {
    const current = this.project();

    if (current) {
      this.project.set({ ...current, ...updated });
    }
  }

  /**
   * Adopts the saved project everywhere the page reads it (header, Overview, Delivery). A moved
   * source locale also unmounts the Translations panel, so the next visit to that tab loads a
   * fresh workspace and analysis for the new canonical source instead of showing the old one.
   */
  protected onProjectSaved(saved: Project): void {
    const previous = this.project();
    this.project.set(saved);

    if (previous && previous.sourceLocale !== saved.sourceLocale) {
      this.translationsOpened.set(false);
    }
  }

  protected async reloadCatalogs(): Promise<void> {
    const project = this.project();

    if (!project) {
      return;
    }

    try {
      const response = await firstValueFrom(
        this.http.get<{ catalogs: Catalog[] }>(
          `/api/projects/${encodeURIComponent(project.slug)}/catalogs`,
        ),
      );
      this.catalogs.set(response.catalogs);
    } catch {
      // The catalog list keeps its last known state; the user can reload the page if needed.
    }
  }

  private async load(): Promise<void> {
    let user: AuthUser | null;

    try {
      user = await this.auth.loadCurrentUser();
    } catch {
      // No answer is not "no session": say it, rather than loading forever or asking to sign in.
      this.error.set(this.t('project.loadError'));
      this.loading.set(false);
      return;
    }

    if (!user) {
      await this.router.navigate(['/signin'], {
        queryParams: { redirect: this.router.url },
      });
      return;
    }

    await this.loadProject();
  }

  private async loadProject(): Promise<void> {
    const slug = this.route.snapshot.paramMap.get('slug');

    if (!slug) {
      this.error.set(this.t('project.missingSlug'));
      this.loading.set(false);
      return;
    }

    try {
      const [projectResponse, catalogsResponse] = await Promise.all([
        firstValueFrom(
          this.http.get<{ project: Project }>(
            `/api/projects/${encodeURIComponent(slug)}`,
          ),
        ),
        firstValueFrom(
          this.http.get<{ catalogs: Catalog[] }>(
            `/api/projects/${encodeURIComponent(slug)}/catalogs`,
          ),
        ),
      ]);
      this.project.set(projectResponse.project);
      this.catalogs.set(catalogsResponse.catalogs);
    } catch {
      this.error.set(this.t('project.loadError'));
    } finally {
      this.loading.set(false);
    }
  }
}

const PROJECT_TABS = [
  'overview',
  'translations',
  'tokens',
  'delivery',
  'settings',
];

/** Lets "Back to translations" on the raw JSON editor land on the right tab. */
function readInitialTab(value: string | null): string {
  return value && PROJECT_TABS.includes(value) ? value : 'overview';
}
