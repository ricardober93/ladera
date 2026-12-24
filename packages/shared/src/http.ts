import type { Context } from 'hono';
import { ZodError } from 'zod';
import type { AuthUser } from './auth.js';

export interface AppVariables {
  requestId: string;
  user?: AuthUser;
  cartId?: string;
}

export type AppEnv = { Variables: AppVariables };
export type AppContext = Context<AppEnv>;

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function errorPayload(err: unknown, requestId: string) {
  if (err instanceof AppError) {
    return {
      status: err.status,
      body: {
        error: { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) },
        requestId,
      },
    };
  }
  if (err instanceof ZodError) {
    return {
      status: 422,
      body: {
        error: {
          code: 'validation_error',
          message: 'Datos inválidos',
          details: err.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
        },
        requestId,
      },
    };
  }
  return {
    status: 500,
    body: { error: { code: 'internal_error', message: 'Error interno del servidor' }, requestId },
  };
}

export function requestIdOf(c: Context): string {
  return (c.get as (key: string) => string | undefined)('requestId') ?? c.req.header('x-request-id') ?? 'unknown';
}

export function userOf(c: Context): AuthUser | undefined {
  return (c.get as (key: string) => AuthUser | undefined)('user');
}

export async function parseJsonBody<T>(c: Context, schema: { parse: (value: unknown) => T }): Promise<T> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new AppError(400, 'invalid_json', 'El cuerpo de la petición debe ser JSON válido');
  }
  try {
    return schema.parse(raw);
  } catch (err) {
    if (err instanceof ZodError) {
      throw new AppError(
        422,
        'validation_error',
        'Datos inválidos',
        err.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      );
    }
    throw err;
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
