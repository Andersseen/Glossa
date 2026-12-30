import { effect, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';

/** Names the page in the browser tab, and follows it when the data or the language changes. */
export function usePageTitle(name: () => string): void {
  const title = inject(Title);

  effect(() => title.setTitle(`${name()} · Glossa`));
}
