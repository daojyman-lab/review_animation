import { requireAdmin } from '@/lib/access';
import { get, id as newId, now, run } from '@/lib/db';
import { body, fail, handler, str } from '@/lib/http';
import * as discord from '@/lib/sync/discord';
import { integration, syncLink } from '@/lib/sync/engine';
import { integrationView } from '@/lib/sync/settings';

type Input = { externalId?: string; label?: string; workId?: string | null; history?: number };

/** Connect a Discord channel. (SyncSketch items are connected from the bookmark import page.) */
export const POST = handler<{ id: string }>(async (request, { id }) => {
  await requireAdmin(id);
  const input = await body<Input>(request);
  let workId: string | null = null;
  if (input.workId) {
    if (!get('SELECT 1 FROM works WHERE id = ? AND project_id = ?', input.workId, id)) fail(400, '작업을 찾을 수 없습니다.');
    workId = input.workId;
  }
  const token = integration(id)?.discord_token ?? fail(400, '디스코드 봇 토큰을 먼저 저장해 주세요.');
  const externalId = str(input.externalId, '채널', 40);
  const meta: { guildId?: string; history: number } = { history: Math.max(0, Math.min(100, Number(input.history ?? 50) || 0)) };
  let label = typeof input.label === 'string' && input.label.trim() ? input.label.trim().slice(0, 120) : '';
  let cursor: string | null = null;
  try {
    const channel = await discord.getChannel(token, externalId);
    meta.guildId = channel.guild_id;
    label ||= `#${channel.name ?? externalId}`;
    // history = 0 means "only messages from now on": start after the newest message.
    if (meta.history === 0) cursor = (await discord.messagesSince(token, externalId, null, 1))[0]?.id ?? '0';
  } catch (error) {
    if (error instanceof discord.DiscordError) fail(400, error.message);
    throw error;
  }
  if (get("SELECT 1 FROM sync_links WHERE project_id = ? AND source = 'discord' AND external_id = ? AND work_id IS ?", id, externalId, workId)) fail(400, '이미 연결된 채널입니다.');
  const linkId = newId('sl_');
  run("INSERT INTO sync_links (id, project_id, work_id, source, external_id, label, cursor, meta, created_at) VALUES (?, ?, ?, 'discord', ?, ?, ?, ?, ?)",
    linkId, id, workId, externalId, label, cursor, JSON.stringify(meta), now());
  const result = await syncLink(linkId);
  return { result, view: integrationView(id) };
});
