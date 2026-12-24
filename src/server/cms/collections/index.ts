import type { CollectionDefinition } from '@forge-cms/core';

import { catalogChangesCollection } from './catalog-changes';
import { catalogsCollection } from './catalogs';
import { deployHooksCollection } from './deploy-hooks';
import { externalIdentitiesCollection } from './external-identities';
import { projectsCollection } from './projects';
import { signinAttemptsCollection } from './signin-attempts';
import { ssoSessionsCollection } from './sso-sessions';
import { usersCollection } from './users';

const typedUsersCollection = usersCollection as CollectionDefinition<
  'users',
  typeof usersCollection.fields
>;

export const collections = [
  typedUsersCollection,
  projectsCollection,
  catalogsCollection,
  externalIdentitiesCollection,
  ssoSessionsCollection,
  deployHooksCollection,
  catalogChangesCollection,
  signinAttemptsCollection,
] satisfies [
  typeof typedUsersCollection,
  typeof projectsCollection,
  typeof catalogsCollection,
  typeof externalIdentitiesCollection,
  typeof ssoSessionsCollection,
  typeof deployHooksCollection,
  typeof catalogChangesCollection,
  typeof signinAttemptsCollection,
];
