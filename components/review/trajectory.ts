import type { Trajectory, View } from '@/lib/types';

export type PathRange = 'all' | number;
type Pt = [number, number];

/** Frame → position for every frame between the first and last key. Manual keys are joined with a Catmull-Rom curve. */
export function samplePath(trajectory: Pick<Trajectory, 'points' | 'source'>): Map<number, Pt> {
  const keys = trajectory.points;
  const result = new Map<number, Pt>();
  if (keys.length === 0) return result;
  for (let i = 0; i < keys.length; i++) {
    const [f0, x0, y0] = keys[i];
    result.set(f0, [x0, y0]);
    const next = keys[i + 1];
    if (!next) break;
    const [f1, x1, y1] = next;
    const span = f1 - f0;
    if (span <= 1) continue;
    const prev = keys[i - 1] ?? keys[i];
    const after = keys[i + 2] ?? next;
    for (let f = f0 + 1; f < f1; f++) {
      const t = (f - f0) / span;
      if (trajectory.source === 'max') {
        result.set(f, [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t]);
      } else {
        const t2 = t * t, t3 = t2 * t;
        const cr = (p0: number, p1: number, p2: number, p3: number) => 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
        result.set(f, [cr(prev[1], x0, x1, after[1]), cr(prev[2], y0, y1, after[2])]);
      }
    }
  }
  return result;
}

export function layersForView(trajectories: Trajectory[], view: View | null) {
  if (!view) return [];
  return trajectories.filter((item) => item.viewId === view.id || (item.viewId === null && view.primary));
}

type PaintOptions = { frame: number; range: PathRange; editing?: boolean; ghost?: boolean };

export function paintTrajectory(ctx: CanvasRenderingContext2D, w: number, h: number, trajectory: Trajectory, { frame, range, editing, ghost }: PaintOptions) {
  const path = samplePath(trajectory);
  if (path.size === 0) return;
  const frames = [...path.keys()].sort((a, b) => a - b);
  const visible = range === 'all' ? frames : frames.filter((f) => Math.abs(f - frame) <= range);
  if (visible.length === 0) return;
  const fade = (f: number) => range === 'all' ? 1 : Math.max(0.2, 1 - Math.abs(f - frame) / (range + 1));
  const keyFrames = new Set(trajectory.points.map((point) => point[0]));
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = trajectory.color;
  ctx.fillStyle = trajectory.color;
  if (ghost) ctx.setLineDash([6, 5]);
  // Path line, segment by segment so it can fade away from the current frame.
  ctx.lineWidth = ghost ? 1.5 : 2;
  for (let i = 1; i < visible.length; i++) {
    const a = visible[i - 1], b = visible[i];
    if (b - a > 1) continue;
    const [x0, y0] = path.get(a)!; const [x1, y1] = path.get(b)!;
    ctx.globalAlpha = (ghost ? 0.5 : 0.85) * fade(b);
    ctx.beginPath(); ctx.moveTo(x0 * w, y0 * h); ctx.lineTo(x1 * w, y1 * h); ctx.stroke();
  }
  ctx.setLineDash([]);
  // One dot per frame: their spacing shows the timing.
  for (const f of visible) {
    const [x, y] = path.get(f)!;
    ctx.globalAlpha = (ghost ? 0.5 : 1) * fade(f);
    if (editing && keyFrames.has(f)) {
      ctx.fillRect(x * w - 4, y * h - 4, 8, 8);
      ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.strokeRect(x * w - 4, y * h - 4, 8, 8); ctx.strokeStyle = trajectory.color;
    } else {
      ctx.beginPath(); ctx.arc(x * w, y * h, ghost ? 2 : 2.6, 0, Math.PI * 2); ctx.fill();
    }
  }
  // Current frame marker and label.
  const current = path.get(frame);
  if (current) {
    const [x, y] = current;
    ctx.globalAlpha = ghost ? 0.6 : 1;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x * w, y * h, 7, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(x * w, y * h, 2.5, 0, Math.PI * 2); ctx.fill();
    if (!ghost) {
      ctx.font = '600 11px Pretendard, sans-serif';
      const label = trajectory.name;
      const tw = ctx.measureText(label).width;
      ctx.globalAlpha = 0.85;
      ctx.fillStyle = 'rgba(10,11,14,.8)';
      ctx.fillRect(x * w + 10, y * h - 18, tw + 10, 16);
      ctx.fillStyle = trajectory.color;
      ctx.globalAlpha = 1;
      ctx.fillText(label, x * w + 15, y * h - 6);
    }
  }
  ctx.restore();
}

export const PATH_COLORS = ['#ffd43b', '#ff6b6b', '#4dabf7', '#69db7c', '#f783ac', '#ffa94d', '#9775fa', '#3bc9db'];

export type MaxExport = {
  format: 'frame-review-trajectory';
  version: number;
  source?: string;
  camera?: string;
  width?: number;
  height?: number;
  fps?: number;
  start: number;
  end: number;
  layers: { name: string; points: [number, number, number][] }[];
};

export function parseMaxExport(text: string): MaxExport {
  let data: MaxExport;
  try { data = JSON.parse(text); } catch { throw new Error('JSON 파일을 읽을 수 없습니다.'); }
  if (data?.format !== 'frame-review-trajectory' || !Array.isArray(data.layers)) throw new Error('프레임 리뷰 궤적 스크립트로 내보낸 파일이 아닙니다.');
  if (data.layers.length === 0) throw new Error('파일에 궤적이 없습니다.');
  return data;
}
