import { sign, verify } from 'hono/jwt';

export type Role = 'customer' | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
}

interface TokenPayload extends AuthUser {
  sub: string;
  iat: number;
  exp: number;
}

export const SESSION_COOKIE = 'ladera_session';
export const CART_COOKIE = 'ladera_cart';
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;
export const CART_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export async function signSession(user: AuthUser, secret: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      iat: now,
      exp: now + SESSION_MAX_AGE_SECONDS,
    },
    secret,
  );
}

export async function verifySession(token: string, secret: string): Promise<AuthUser | null> {
  try {
    const payload = (await verify(token, secret, 'HS256')) as unknown as TokenPayload;
    if (!payload.sub || !payload.email || !payload.role) return null;
    return { id: payload.sub, email: payload.email, name: payload.name ?? '', role: payload.role };
  } catch {
    return null;
  }
}

export function parseCookies(header: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(value);
      } catch {
        out[key] = value;
      }
    }
  }
  return out;
}

function serializeCookie(name: string, value: string, maxAge: number, secure: boolean): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function sessionCookie(token: string, secure = false): string {
  return serializeCookie(SESSION_COOKIE, token, SESSION_MAX_AGE_SECONDS, secure);
}

export function cartCookie(cartId: string, secure = false): string {
  return serializeCookie(CART_COOKIE, cartId, CART_COOKIE_MAX_AGE_SECONDS, secure);
}

export function clearCookie(name: string): string {
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function bearerToken(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}
