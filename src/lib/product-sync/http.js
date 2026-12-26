import { after } from 'next/server';
import { setTimeout as wait } from 'node:timers/promises';
import { ApiResponse } from '@/lib/route-handler';
import { SyncError, syncContinuationUrl } from './config.js';
import { runProductSync } from './runner.js';

export const canRunLocalWorker = process.env.NODE_ENV === 'development';

export function withSyncErrors(handler) {
  return async (context) => {
    try {
      return await handler(context);
    } catch (error) {
      if (error instanceof SyncError) return ApiResponse.error(error.message, error.status);
      throw error;
    }
  };
}

export function queueWorker() {
  after(async () => {
    try {
      const { state, retryAfter } = await runProductSync({ localWorker: canRunLocalWorker });
      const shortRetry = state === 'backoff' && retryAfter > 1 && retryAfter <= 8;
      if ((state !== 'checkpointed' && !shortRetry) || process.env.VERCEL_ENV !== 'production' ||
        process.env.PRODUCT_SYNC_CHAIN_WORKERS === 'false' || !process.env.CRON_SECRET) return;
      const endpoint = syncContinuationUrl(process.env.NEXT_PUBLIC_APP_URL);
      if (!endpoint) {
        console.warn('Product sync continuation needs a valid HTTPS app URL.');
        return;
      }
      // The database enforces run_after even if the admin page also requests a continuation.
      if (shortRetry) await wait(retryAfter * 1000 + 250);
      const response = await fetch(endpoint, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(4500),
        headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
      });
      if (!response.ok) console.warn('Product sync continuation is waiting for the next scheduler invocation.');
    } catch (error) {
      console.error('Product sync worker unavailable:', error.cause?.code || error.code || error.name);
    }
  });
}
