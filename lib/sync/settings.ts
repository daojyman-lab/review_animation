import { all, get, now, run } from '../db';
import type { IntegrationRow, LinkRow } from './engine';
import { inviteUrl } from './discord';

export type IntegrationView = {
  discord: { hasToken: boolean; bot: { id: string; name: string; inviteUrl: string } | null };
  links: { id: string; source: 'syncsketch' | 'discord'; label: string; workId: string | null; workName: string | null; versionNumber: number | null; imported: number;
    lastSyncAt: number | null; lastError: string | null }[];
  intervalSec: number;
};

export function ensureIntegration(projectId: string) {
  run('INSERT OR IGNORE INTO integrations (project_id, updated_at) VALUES (?, ?)', projectId, now());
}

/** What the settings screen sees: never the secrets themselves. */
export function integrationView(projectId: string): IntegrationView {
  const row = get<IntegrationRow>('SELECT * FROM integrations WHERE project_id = ?', projectId);
  const bot = row?.discord_bot ? JSON.parse(row.discord_bot) as { id: string; name: string } : null;
  const links = all<LinkRow & { work_name: string | null }>(
    'SELECT l.*, w.name AS work_name FROM sync_links l LEFT JOIN works w ON w.id = l.work_id WHERE l.project_id = ? ORDER BY l.created_at', projectId);
  const versionNumber = (meta: string) => {
    const versionId = (JSON.parse(meta || '{}') as { versionId?: string }).versionId;
    return versionId ? get<{ number: number }>('SELECT number FROM versions WHERE id = ?', versionId)?.number ?? null : null;
  };
  return {
    discord: { hasToken: !!row?.discord_token, bot: bot && row?.discord_token ? { ...bot, inviteUrl: inviteUrl(bot.id) } : null },
    links: links.map((link) => ({ id: link.id, source: link.source, label: link.label, workId: link.work_id, workName: link.work_name, versionNumber: link.source === 'syncsketch' ? versionNumber(link.meta) : null, imported: link.imported,
      lastSyncAt: link.last_sync_at, lastError: link.last_error })),
    intervalSec: Math.max(15, Number(process.env.SYNC_INTERVAL_SEC) || 60),
  };
}
