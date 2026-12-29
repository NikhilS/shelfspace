import {router} from '../trpc';
import {allowlistRouter} from './allowlist';
import {booksRouter} from './books';
import {catalogRouter} from './catalog';
import {collaboratorsRouter} from './collaborators';
import {constellationsRouter} from './constellations';
import {diagnosticsRouter} from './diagnostics';
import {duplicateClustersRouter} from './duplicateClusters';
import {enrichmentJobsRouter} from './enrichmentJobs';
import {librariesRouter} from './libraries';
import {oauthClientsRouter} from './oauthClients';
import {readingStatesRouter} from './readingStates';
import {recommendationsRouter} from './recommendations';
import {reviewsRouter} from './reviews';
import {stagedBooksRouter} from './stagedBooks';
import {usersRouter} from './users';
import {waitlistRouter} from './waitlist';

export const appRouter = router({
  users: usersRouter,
  allowlist: allowlistRouter,
  waitlist: waitlistRouter,
  oauthClients: oauthClientsRouter,
  libraries: librariesRouter,
  collaborators: collaboratorsRouter,
  books: booksRouter,
  reviews: reviewsRouter,
  stagedBooks: stagedBooksRouter,
  duplicateClusters: duplicateClustersRouter,
  enrichmentJobs: enrichmentJobsRouter,
  readingStates: readingStatesRouter,
  recommendations: recommendationsRouter,
  constellations: constellationsRouter,
  catalog: catalogRouter,
  diagnostics: diagnosticsRouter,
});

export type AppRouter = typeof appRouter;
