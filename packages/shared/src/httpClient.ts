import { AppError } from './http.js';

export async function requestJson<T>(url: string, init: RequestInit = {}, timeoutMs = 3000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new AppError(503, 'upstream_unavailable', 'Un servicio interno no está disponible');
  }
  if (!res.ok) {
    let body: { error?: { code?: string; message?: string; details?: unknown } } | null = null;
    try {
      body = (await res.json()) as typeof body;
    } catch {
      // respuesta no JSON
    }
    const code = body?.error?.code ?? 'upstream_error';
    const message = body?.error?.message ?? `Error del servicio interno (${res.status})`;
    throw new AppError(res.status >= 500 ? 502 : res.status, code, message, body?.error?.details);
  }
  return (await res.json()) as T;
}
