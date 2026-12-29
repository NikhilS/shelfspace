import {beforeEach, describe, expect, it, vi} from 'vitest';
import type {SecurityContext} from '../../auth';
import {serverTelemetryBuffer} from '../../services/telemetry/serverTelemetryBuffer';
import {diagnosticsRouter} from './diagnostics';

describe('diagnosticsRouter', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const makeCaller = (isAdmin: boolean) =>
    diagnosticsRouter.createCaller({
      user: {uid: 'u-1', email: 'user@example.com'},
      isAppAllowed: true,
      isAdmin,
      hasAiPlan: isAdmin,
    } as SecurityContext);

  it('enforces admin-only access on getTelemetry', async () => {
    const reader = makeCaller(false);
    await expect(reader.getTelemetry()).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    const admin = makeCaller(true);
    vi.spyOn(serverTelemetryBuffer, 'getSnapshot').mockReturnValueOnce({
      serverTimeMs: 12345,
      entries: [],
      recentProcedures: [],
      providers: [],
    } as never);
    const snap = await admin.getTelemetry({sinceMs: 1000});
    expect(snap.serverTimeMs).toBe(12345);
    expect(serverTelemetryBuffer.getSnapshot).toHaveBeenCalledWith(1000);
  });
});
