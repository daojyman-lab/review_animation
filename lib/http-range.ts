/** Quoted validator for a stored file. It changes whenever the bytes on disk are replaced. */
export function fileTag(size: number, mtimeMs: number) {
  return `"${size.toString(36)}-${Math.trunc(mtimeMs).toString(36)}"`;
}

export type RangePlan = { status: 200 } | { status: 206; start: number; end: number } | { status: 304 } | { status: 416 };

/** Decide how to answer a conditional or partial file request. */
export function planRange(headers: Headers, size: number, tag: string): RangePlan {
  const cached = headers.get('if-none-match');
  if (cached && (cached.trim() === '*' || cached.split(',').some((value) => value.trim().replace(/^W\//, '') === tag))) return { status: 304 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(headers.get('range')?.trim() ?? '');
  if (!match || (!match[1] && !match[2])) return { status: 200 };
  // A browser holding part of an older file must receive the new one from the beginning.
  const condition = headers.get('if-range');
  if (condition && condition.trim() !== tag) return { status: 200 };
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start >= size || end < start) return { status: 416 };
  return { status: 206, start, end };
}
