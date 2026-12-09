/** Background loop: while the server runs, pull new outside feedback every minute. */
import { syncEverything } from './engine';

const store = globalThis as unknown as { __frSyncTimer?: ReturnType<typeof setInterval>; __frSyncBusy?: boolean };

export function startSyncLoop() {
  if (store.__frSyncTimer) return;
  const seconds = Math.max(15, Number(process.env.SYNC_INTERVAL_SEC) || 60);
  const tick = async () => {
    if (store.__frSyncBusy) return;
    store.__frSyncBusy = true;
    try { await syncEverything(); } catch (error) { console.error('[sync]', error); } finally { store.__frSyncBusy = false; }
  };
  store.__frSyncTimer = setInterval(() => void tick(), seconds * 1000);
  store.__frSyncTimer.unref?.();
  setTimeout(() => void tick(), 5000).unref?.();
}
