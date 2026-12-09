import { requireAdmin } from '@/lib/access';
import { run } from '@/lib/db';
import { fail, handler } from '@/lib/http';
import * as discord from '@/lib/sync/discord';
import { integration, syncProject } from '@/lib/sync/engine';
import { integrationView } from '@/lib/sync/settings';

type Params = { id: string; action: string };

function friendly(error: unknown): never {
  if (error instanceof discord.DiscordError) fail(400, error.message);
  throw error;
}

function token(projectId: string) {
  return integration(projectId)?.discord_token ?? fail(400, '디스코드 봇 토큰을 먼저 저장해 주세요.');
}

export const GET = handler<Params>(async (_request, { id, action }) => {
  await requireAdmin(id);
  try {
    if (action === 'discord-channels') return { channels: await discord.listChannels(token(id)) };
  } catch (error) { friendly(error); }
  return fail(404, '알 수 없는 요청입니다.');
});

export const POST = handler<Params>(async (_request, { id, action }) => {
  await requireAdmin(id);
  try {
    if (action === 'test-discord') {
      const bot = await discord.me(token(id));
      run('UPDATE integrations SET discord_bot = ? WHERE project_id = ?', JSON.stringify({ id: bot.id, name: bot.global_name || bot.username }), id);
      return integrationView(id);
    }
    if (action === 'sync') {
      const results = await syncProject(id);
      return { results, view: integrationView(id) };
    }
  } catch (error) { friendly(error); }
  return fail(404, '알 수 없는 요청입니다.');
});
