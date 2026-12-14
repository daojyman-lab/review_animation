import { createHash, randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import type { Access } from './access';
import { STROKE_TOOLS, type Stroke, type StrokeTool } from './types';

/** Guest display names are not proof of ownership. Keep editing local to the browser and share. */
export async function sketchOwner(access: Access) {
  if (access.kind === 'member') return 'member:' + access.user.id;
  const jar = await cookies();
  let key = jar.get('fr_sketch_guest')?.value;
  if (!key) {
    key = randomBytes(24).toString('hex');
    jar.set('fr_sketch_guest', key, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 31536000 });
  }
  return 'guest:' + createHash('sha256').update(access.shareId + ':' + key).digest('hex');
}

export function cleanStrokes(value: unknown): Stroke[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 200).map((stroke) => ({
    color: typeof stroke?.color === 'string' && /^#[0-9a-f]{6}$/i.test(stroke.color) ? stroke.color : '#ff4d4f',
    width: Math.min(40, Math.max(1, Number(stroke?.width) || 4)),
    points: (Array.isArray(stroke?.points) ? stroke.points : []).slice(0, 4000)
      .map((point: unknown) => Array.isArray(point) ? [Number(point[0]), Number(point[1])] as [number, number] : null)
      .filter((point: [number, number] | null): point is [number, number] => !!point && point.every((n) => Number.isFinite(n) && n >= -0.5 && n <= 1.5))
      .map(([x, y]: [number, number]) => [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000] as [number, number]),
    ...(STROKE_TOOLS.includes(stroke?.tool) && stroke.tool !== 'pen' ? { tool: stroke.tool as StrokeTool } : {}),
    ...(Number.isFinite(Number(stroke?.opacity)) && Number(stroke.opacity) < 1 ? { opacity: Math.max(0.05, Math.round(Number(stroke.opacity) * 100) / 100) } : {}),
  })).filter((stroke) => stroke.points.length > 0);
}
