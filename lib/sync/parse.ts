/**
 * Pure helpers for turning outside feedback (Discord messages, SyncSketch notes) into
 * app feedback. No database or network access here so they are easy to test.
 */

export type FrameRef = { version: number | null; frame: number | null };

/**
 * Find a version and frame mentioned in free text, e.g. "V2 32f 팔이 늦어요",
 * "v3 120프레임", "버전2 30~40f", "#45f". Frames use the app's numbering (as shown on screen).
 */
export function parseFrameRef(text: string): FrameRef {
  const source = text.replace(/<a?:\w+:\d+>/g, ' ').replace(/https?:\/\/\S+/g, ' ');
  let version: number | null = null;
  const versionMatch = source.match(/(?:^|[^a-z0-9가-힣])v(?:er(?:sion)?)?\.?\s?(\d{1,3})(?![0-9]|\s*(?:f|fr|frames?|프레임)(?![a-z]))/i)
    ?? source.match(/버전\s*(\d{1,3})/)
    ?? source.match(/(\d{1,3})\s*(?:번째\s*)?버전/);
  if (versionMatch) version = Number(versionMatch[1]);

  let frame: number | null = null;
  const frameMatch = source.match(/(?:^|[^a-z0-9])(\d{1,5})\s*(?:[-~–]\s*\d{1,5}\s*)?(?:f|fr|frames?|프레임)(?![a-z])/i)
    ?? source.match(/(?:frame|프레임|fr|f)\s*#?\s*(\d{1,5})(?![0-9])/i)
    ?? source.match(/@\s*(\d{1,5})(?![0-9])/);
  if (frameMatch) frame = Number(frameMatch[1]);
  return { version, frame };
}

/** Version number written in a file or item name: "attack_v03.mp4", "V2", "shot010 v12". */
export function versionFromName(name: string): number | null {
  const match = name.match(/(?:^|[^a-z0-9])v(?:er)?[_\-. ]?(\d{1,3})(?![0-9])/i) ?? name.match(/_(\d{1,3})\.[a-z0-9]{2,4}$/i);
  return match ? Number(match[1]) : null;
}

/** Pick the work whose name appears in the text (longest name wins so "공격2" beats "공격"). */
export function matchWorkByName<T extends { id: string; name: string }>(text: string, works: T[]): T | null {
  const haystack = text.toLowerCase().replace(/\s+/g, '');
  let best: T | null = null;
  for (const work of works) {
    const needle = work.name.toLowerCase().replace(/\s+/g, '');
    if (needle.length >= 2 && haystack.includes(needle) && (!best || needle.length > best.name.replace(/\s+/g, '').length)) best = work;
  }
  return best;
}

type DiscordUser = { id: string; username?: string; global_name?: string | null };
export type DiscordMessageLike = {
  content: string;
  mentions?: DiscordUser[];
  mention_roles?: string[];
};

/** Replace Discord's raw mention tokens (<@123>, <#456>, <:emoji:789>) with readable text. */
export function cleanDiscordText(message: DiscordMessageLike): string {
  const names = new Map((message.mentions ?? []).map((user) => [user.id, user.global_name || user.username || '사용자']));
  return message.content
    .replace(/<@!?(\d+)>/g, (_, id: string) => `@${names.get(id) ?? '사용자'}`)
    .replace(/<@&\d+>/g, '@역할')
    .replace(/<#\d+>/g, '#채널')
    .replace(/<a?:(\w+):\d+>/g, ':$1:')
    .trim();
}

/** Compare Discord snowflake ids (numeric strings longer than 2^53). */
export function snowflakeAfter(a: string, b: string | null): boolean {
  if (!b) return true;
  return a.length !== b.length ? a.length > b.length : a > b;
}

export type Stroke = { color: string; width: number; points: [number, number][] };
