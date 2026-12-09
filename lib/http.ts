export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const fail = (status: number, message: string): never => {
  throw new HttpError(status, message);
};

type Ctx<P> = { params: Promise<P> };

export function handler<P = Record<string, string>>(fn: (request: Request, params: P) => Promise<unknown> | unknown) {
  return async (request: Request, context: Ctx<P>) => {
    try {
      const result = await fn(request, await context.params);
      if (result instanceof Response) return result;
      return Response.json(result ?? { ok: true });
    } catch (error) {
      if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
      console.error(error);
      return Response.json({ error: '서버에서 요청을 처리하지 못했습니다.' }, { status: 500 });
    }
  };
}

export async function body<T = Record<string, unknown>>(request: Request): Promise<T> {
  try {
    return await request.json() as T;
  } catch {
    return fail(400, '요청 형식을 확인해 주세요.');
  }
}

export function str(value: unknown, field: string, max = 200): string {
  if (typeof value !== 'string' || !value.trim()) return fail(400, `${field}을(를) 입력해 주세요.`);
  return value.trim().slice(0, max);
}
