import {z} from 'zod';
import {serverTelemetryBuffer} from '../../services/telemetry/serverTelemetryBuffer';
import {adminProcedure, router} from '../trpc';

export const diagnosticsRouter = router({
  getTelemetry: adminProcedure
    .input(
      z
        .object({
          sinceMs: z.number().optional(),
        })
        .strict()
        .optional(),
    )
    .query(({input}) => {
      return serverTelemetryBuffer.getSnapshot(input?.sinceMs);
    }),
});
