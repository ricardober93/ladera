export interface ApiError extends Error {
  code?: string;
  status?: number;
  details?: unknown;
}

export async function api<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? 'GET',
      headers: opts.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    const err = new Error('No pudimos conectar con la tienda. Revisa tu conexión e intenta de nuevo.') as ApiError;
    err.code = 'network_error';
    throw err;
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    // sin cuerpo JSON
  }
  if (!res.ok) {
    const error = (data as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    const err = new Error(error?.message ?? 'Ocurrió un error inesperado') as ApiError;
    err.code = error?.code ?? 'error';
    err.status = res.status;
    err.details = error?.details;
    throw err;
  }
  return data as T;
}

export function notifyCartUpdated(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('ladera:cart-updated'));
}

export function notifyAuthChanged(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('ladera:auth-changed'));
}
