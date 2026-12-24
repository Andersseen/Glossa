import type { ChangeAuthor } from '../domain/catalog-change';
import type { AuthenticatedUser } from './auth-http';
import type { ProjectMachineContext } from './machine-http';

export function personAuthor(user: AuthenticatedUser): ChangeAuthor {
  return { type: 'person', name: user.name || user.email || user.id };
}

export function tokenAuthor({
  principal,
}: ProjectMachineContext): ChangeAuthor {
  return { type: 'token', name: principal.name || principal.id };
}
