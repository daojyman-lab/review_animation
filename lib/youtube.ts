export function youtubeId(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'youtu.be') return parsed.pathname.slice(1) || null;
    if (/(^|\.)youtube\.com$/.test(parsed.hostname)) {
      if (parsed.pathname.startsWith('/shorts/') || parsed.pathname.startsWith('/embed/')) return parsed.pathname.split('/')[2] || null;
      return parsed.searchParams.get('v');
    }
  } catch { /* not a URL */ }
  return null;
}


/** Check whether a page allows being framed (X-Frame-Options / CSP frame-ancestors). */
export async function canEmbed(url: string): Promise<boolean> {
  try {
    const host = new URL(url).hostname;
    if (/^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.|\[)/i.test(host) || host.endsWith('.local')) return false;
    const response = await fetch(url, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(4000) });
    response.body?.cancel().catch(() => undefined);
    const xfo = response.headers.get('x-frame-options');
    if (xfo && /deny|sameorigin/i.test(xfo)) return false;
    const csp = response.headers.get('content-security-policy') ?? '';
    const ancestors = /frame-ancestors([^;]*)/i.exec(csp)?.[1]?.trim();
    if (ancestors && !/(^|\s)\*(\s|$)/.test(ancestors)) return false;
    return true;
  } catch {
    return false;
  }
}
