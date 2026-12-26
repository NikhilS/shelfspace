import {router} from '../trpc';
import {geminiRouter} from './gemini';
import {catalogRouter} from './catalog';
import {authRouter} from './auth';
import {userRouter} from './user';
import {libraryRouter} from './library';
import {bookRouter} from './book';
import {enrichmentRouter} from './enrichment';
import {readingTrackerRouter} from './readingTracker';
import {stagingRouter} from './staging';
import {oauthRouter} from './oauth';

export const appRouter = router({
  gemini: geminiRouter,
  catalog: catalogRouter,
  auth: authRouter,
  user: userRouter,
  library: libraryRouter,
  book: bookRouter,
  enrichment: enrichmentRouter,
  readingTracker: readingTrackerRouter,
  staging: stagingRouter,
  oauth: oauthRouter,
});

export type AppRouter = typeof appRouter;
