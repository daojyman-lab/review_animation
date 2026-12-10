import { fail, handler } from '@/lib/http';
import { cleanLecturePayload, stageLecture } from '@/lib/sync/lecture';

const MAX_BYTES = 1024 * 1024;

/**
 * fcsub (on this PC) hands over the feedback it found in a class recording. No sign-in: the
 * draft only sits in memory until a signed-in member opens /import/lecture?id=… and confirms.
 */
export const POST = handler(async (request) => {
  const raw = await request.text();
  if (raw.length > MAX_BYTES) fail(413, '피드백 목록이 너무 큽니다.');
  let input: unknown;
  try { input = JSON.parse(raw); } catch { fail(400, '요청 형식을 확인해 주세요.'); }
  const payload = cleanLecturePayload(input);
  const id = stageLecture(payload);
  return { id, path: `/import/lecture?id=${id}`, items: payload.items.length };
});
