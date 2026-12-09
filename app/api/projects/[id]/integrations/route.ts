import { requireAdmin } from '@/lib/access';
import { now, run } from '@/lib/db';
import { body, handler } from '@/lib/http';
import { ensureIntegration, integrationView } from '@/lib/sync/settings';

export const GET = handler<{ id: string }>(async (_request, { id }) => {
  await requireAdmin(id);
  return integrationView(id);
});

type Input = { discordToken?: string };

/** Secrets are stored only in this computer's data folder (data/frame-review.db), never in git. Empty string clears. */
export const PATCH = handler<{ id: string }>(async (request, { id }) => {
  await requireAdmin(id);
  const input = await body<Input>(request);
  ensureIntegration(id);
  const clean = (value: string) => value.trim().slice(0, 300) || null;
  if (typeof input.discordToken === 'string') {
    run('UPDATE integrations SET discord_token = ?, discord_bot = NULL WHERE project_id = ?', clean(input.discordToken.replace(/^Bot\s+/i, '')), id);
  }
  run('UPDATE integrations SET updated_at = ? WHERE project_id = ?', now(), id);
  return integrationView(id);
});
