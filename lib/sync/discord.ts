/** Minimal Discord REST client for a bot that only reads messages. */

const API = (process.env.DISCORD_API ?? 'https://discord.com/api/v10').replace(/\/$/, '');

export class DiscordError extends Error {}

/** View Channel + Read Message History: all the bot needs. */
export const BOT_PERMISSIONS = 1024 + 65536;

async function call<T>(token: string, path: string, params: Record<string, string | number> = {}): Promise<T> {
  const url = new URL(API + path);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Authorization: `Bot ${token}`, 'User-Agent': 'FrameReview (local, 1.0)' },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new DiscordError('디스코드에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.');
  }
  if (response.status === 401) throw new DiscordError('디스코드 봇 토큰이 맞지 않습니다. 개발자 포털에서 토큰을 다시 복사해 주세요.');
  if (response.status === 403) throw new DiscordError('봇이 이 채널을 볼 수 없습니다. 봇을 서버에 초대했는지, 채널 보기·메시지 기록 보기 권한이 있는지 확인해 주세요.');
  if (response.status === 404) throw new DiscordError('디스코드 채널을 찾지 못했습니다.');
  if (response.status === 429) {
    const data = await response.json().catch(() => ({})) as { retry_after?: number };
    throw new DiscordError(`디스코드 요청이 많아 ${Math.ceil(data.retry_after ?? 5)}초 뒤에 다시 시도합니다.`);
  }
  if (!response.ok) throw new DiscordError(`디스코드가 오류를 돌려줬습니다 (${response.status}).`);
  return await response.json() as T;
}

export type DiscordUser = { id: string; username: string; global_name?: string | null; bot?: boolean };
export type DiscordAttachment = { id: string; filename: string; content_type?: string; url: string };
export type DiscordMessage = {
  id: string;
  channel_id: string;
  type: number;
  content: string;
  author: DiscordUser;
  timestamp: string;
  mentions?: DiscordUser[];
  attachments?: DiscordAttachment[];
  message_reference?: { message_id?: string };
  webhook_id?: string;
};

export function me(token: string) {
  return call<DiscordUser>(token, '/users/@me');
}

/** Text channels in every server the bot was invited to. */
export async function listChannels(token: string) {
  const guilds = await call<{ id: string; name: string }[]>(token, '/users/@me/guilds');
  const result: { guildId: string; guild: string; id: string; name: string }[] = [];
  for (const guild of guilds) {
    const channels = await call<{ id: string; name: string; type: number; position?: number }[]>(token, `/guilds/${guild.id}/channels`);
    channels.filter((channel) => channel.type === 0 || channel.type === 5)
      .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
      .forEach((channel) => result.push({ guildId: guild.id, guild: guild.name, id: channel.id, name: channel.name }));
  }
  return result;
}

export function getChannel(token: string, channelId: string) {
  return call<{ id: string; name?: string; guild_id?: string }>(token, `/channels/${channelId}`);
}

/** Messages newer than `after`, oldest first. Without `after`, the latest `initial` messages. */
export async function messagesSince(token: string, channelId: string, after: string | null, initial = 50): Promise<DiscordMessage[]> {
  if (!after) {
    const batch = await call<DiscordMessage[]>(token, `/channels/${channelId}/messages`, { limit: Math.min(100, initial) });
    return batch.reverse();
  }
  const result: DiscordMessage[] = [];
  let cursor = after;
  for (let page = 0; page < 20; page++) {
    const batch = await call<DiscordMessage[]>(token, `/channels/${channelId}/messages`, { after: cursor, limit: 100 });
    if (batch.length === 0) break;
    // Discord returns newest first; walk forward from the oldest.
    batch.sort((a, b) => (a.id.length - b.id.length) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    result.push(...batch);
    cursor = batch[batch.length - 1].id;
    if (batch.length < 100) break;
  }
  return result;
}

export function inviteUrl(applicationId: string) {
  return `https://discord.com/oauth2/authorize?client_id=${applicationId}&scope=bot&permissions=${BOT_PERMISSIONS}`;
}
