export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NEXT_PHASE !== 'phase-production-build') {
    const { startReviewCopies } = await import('./lib/review-copy');
    startReviewCopies();
  }
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.SYNC_DISABLED !== '1') {
    const { startSyncLoop } = await import('./lib/sync/scheduler');
    startSyncLoop();
  }
}
