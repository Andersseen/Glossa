import type { RouteMeta } from '@analogjs/router';

/** The server already redirects `/`; this covers navigation inside the application. */
export const routeMeta: RouteMeta = {
  redirectTo: '/projects',
  pathMatch: 'full',
};
