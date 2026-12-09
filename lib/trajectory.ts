import { fail } from './http';

export function cleanPoints(value: unknown): [number, number, number][] {
  if (!Array.isArray(value)) return fail(400, '궤적 좌표 형식을 확인해 주세요.');
  const points = new Map<number, [number, number, number]>();
  for (const item of value.slice(0, 20000)) {
    if (!Array.isArray(item) || item.length < 3) continue;
    const [f, x, y] = item.map(Number);
    if (!Number.isInteger(f) || f < 0 || f > 100000 || ![x, y].every((n) => Number.isFinite(n) && n > -5 && n < 6)) continue;
    points.set(f, [f, Math.round(x * 100000) / 100000, Math.round(y * 100000) / 100000]);
  }
  return [...points.values()].sort((a, b) => a[0] - b[0]);
}

export function cleanColor(value: unknown) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffd43b';
}
