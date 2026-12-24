import { Hono } from 'hono';
import { z } from 'zod';
import {
  AppError,
  SESSION_COOKIE,
  bearerToken,
  clearCookie,
  createMetrics,
  errorPayload,
  parseCookies,
  parseJsonBody,
  requestIdOf,
  sessionCookie,
  signSession,
  verifySession,
  type AppEnv,
} from '@ladera/shared';
import { hashPassword, verifyPassword } from './password.js';
import { toPublicUser, type UserRepo } from './repo.js';

export interface UserAppDeps {
  repo: UserRepo;
  jwtSecret: string;
  secureCookies?: boolean;
}

const emailSchema = z
  .string()
  .trim()
  .min(3)
  .max(200)
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Email inválido');

const registerSchema = z.object({
  name: z.string().trim().min(2, 'El nombre debe tener al menos 2 caracteres').max(120),
  email: emailSchema,
  password: z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(200),
});

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'La contraseña es obligatoria'),
});

const profileSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  address: z.string().trim().max(300).nullable().optional(),
});

export function createUserApp(deps: UserAppDeps) {
  const app = new Hono<AppEnv>();
  const metrics = createMetrics('user');

  app.use('*', async (c, next) => {
    const requestId = c.req.header('x-request-id') ?? crypto.randomUUID();
    c.set('requestId', requestId);
    c.header('x-request-id', requestId);
    await next();
  });
  app.use('*', metrics.middleware);

  app.onError((err, c) => {
    const { status, body } = errorPayload(err, requestIdOf(c));
    if (status >= 500) console.error(err);
    return c.json(body, status as 500);
  });

  app.get('/health', (c) => c.json({ status: 'ok', service: 'user' }));
  app.get('/metrics', metrics.handler);

  const setSession = (c: Parameters<typeof sessionCookie> extends never ? never : any, token: string) => {
    const secure = deps.secureCookies ?? c.req.header('x-forwarded-proto') === 'https';
    c.header('Set-Cookie', sessionCookie(token, secure), { append: true });
  };

  app.post('/api/auth/register', async (c) => {
    const input = await parseJsonBody(c, registerSchema);
    const email = input.email.toLowerCase();
    const existing = await deps.repo.findByEmail(email);
    if (existing) {
      throw new AppError(409, 'email_taken', 'Ya existe una cuenta con ese email');
    }
    const passwordHash = await hashPassword(input.password);
    const user = await deps.repo.create({ name: input.name, email, passwordHash, role: 'customer' });
    const token = await signSession({ id: user.id, email: user.email, name: user.name, role: user.role }, deps.jwtSecret);
    setSession(c, token);
    return c.json({ user: toPublicUser(user) }, 201);
  });

  app.post('/api/auth/login', async (c) => {
    const input = await parseJsonBody(c, loginSchema);
    const user = await deps.repo.findByEmail(input.email.toLowerCase());
    if (!user || !(await verifyPassword(input.password, user.passwordHash))) {
      throw new AppError(401, 'invalid_credentials', 'Email o contraseña incorrectos');
    }
    const token = await signSession({ id: user.id, email: user.email, name: user.name, role: user.role }, deps.jwtSecret);
    setSession(c, token);
    return c.json({ user: toPublicUser(user) });
  });

  app.post('/api/auth/logout', (c) => {
    c.header('Set-Cookie', clearCookie(SESSION_COOKIE), { append: true });
    return c.json({ ok: true });
  });

  const requireAuth = async (c: any, next: () => Promise<void>) => {
    const cookies = parseCookies(c.req.header('cookie'));
    const token = cookies[SESSION_COOKIE] ?? bearerToken(c.req.header('authorization'));
    if (!token) throw new AppError(401, 'unauthenticated', 'Inicia sesión para continuar');
    const user = await verifySession(token, deps.jwtSecret);
    if (!user) throw new AppError(401, 'invalid_session', 'Tu sesión expiró; inicia sesión de nuevo');
    c.set('user', user);
    await next();
  };

  app.get('/api/auth/me', requireAuth, async (c) => {
    const authUser = c.get('user')!;
    const user = await deps.repo.findById(authUser.id);
    if (!user) throw new AppError(401, 'invalid_session', 'La cuenta ya no existe');
    return c.json({ user: toPublicUser(user) });
  });

  app.patch('/api/users/me', requireAuth, async (c) => {
    const authUser = c.get('user')!;
    const patch = await parseJsonBody(c, profileSchema);
    const updated = await deps.repo.update(authUser.id, patch);
    if (!updated) throw new AppError(404, 'user_not_found', 'Usuario no encontrado');
    return c.json({ user: toPublicUser(updated) });
  });

  return app;
}
