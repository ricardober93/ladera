import { describe, expect, it } from 'vitest';
import { createUserApp } from './app.js';
import type { Role, UserRecord, UserRepo } from './repo.js';

class MemoryUserRepo implements UserRepo {
  users = new Map<string, UserRecord>();

  async findByEmail(email: string): Promise<UserRecord | null> {
    for (const user of this.users.values()) {
      if (user.email.toLowerCase() === email.toLowerCase()) return user;
    }
    return null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    return this.users.get(id) ?? null;
  }

  async create(input: { id?: string; name: string; email: string; passwordHash: string; role: Role }): Promise<UserRecord> {
    const user: UserRecord = {
      id: input.id ?? crypto.randomUUID(),
      name: input.name,
      email: input.email,
      passwordHash: input.passwordHash,
      role: input.role,
      phone: null,
      address: null,
      createdAt: new Date().toISOString(),
    };
    this.users.set(user.id, user);
    return user;
  }

  async update(id: string, patch: { name?: string; phone?: string | null; address?: string | null }): Promise<UserRecord | null> {
    const user = this.users.get(id);
    if (!user) return null;
    const updated = { ...user, ...patch };
    this.users.set(id, updated);
    return updated;
  }
}

function setup() {
  const repo = new MemoryUserRepo();
  const app = createUserApp({ repo, jwtSecret: 'test-secret' });
  return { app, repo };
}

const json = (body: unknown) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('user service', () => {
  it('registra un cliente y responde con cookie de sesión', async () => {
    const { app } = setup();
    const res = await app.request('/api/auth/register', json({ name: 'Ana Pérez', email: 'Ana@Ejemplo.com', password: 'secreta123' }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as any;
    expect(body.user.email).toBe('ana@ejemplo.com');
    expect(body.user.role).toBe('customer');
    expect(body.user.passwordHash).toBeUndefined();
    expect(res.headers.get('set-cookie')).toContain('ladera_session=');
    expect(res.headers.get('set-cookie')).toContain('HttpOnly');
  });

  it('rechaza email duplicado', async () => {
    const { app } = setup();
    await app.request('/api/auth/register', json({ name: 'Ana', email: 'ana@ejemplo.com', password: 'secreta123' }));
    const res = await app.request('/api/auth/register', json({ name: 'Otra Ana', email: 'ANA@ejemplo.com', password: 'secreta123' }));
    expect(res.status).toBe(409);
    expect(((await res.json()) as any).error.code).toBe('email_taken');
  });

  it('rechaza contraseña corta', async () => {
    const { app } = setup();
    const res = await app.request('/api/auth/register', json({ name: 'Ana', email: 'ana@ejemplo.com', password: 'corta' }));
    expect(res.status).toBe(422);
  });

  it('inicia sesión y rechaza credenciales inválidas con mensaje genérico', async () => {
    const { app } = setup();
    await app.request('/api/auth/register', json({ name: 'Ana', email: 'ana@ejemplo.com', password: 'secreta123' }));
    const ok = await app.request('/api/auth/login', json({ email: 'ana@ejemplo.com', password: 'secreta123' }));
    expect(ok.status).toBe(200);
    const bad = await app.request('/api/auth/login', json({ email: 'ana@ejemplo.com', password: 'incorrecta' }));
    expect(bad.status).toBe(401);
    expect(((await bad.json()) as any).error.code).toBe('invalid_credentials');
  });

  it('consulta y actualiza el perfil con sesión', async () => {
    const { app } = setup();
    const register = await app.request('/api/auth/register', json({ name: 'Ana', email: 'ana@ejemplo.com', password: 'secreta123' }));
    const cookie = register.headers.get('set-cookie')!.split(';')[0]!;
    const me = await app.request('/api/auth/me', { headers: { cookie } });
    expect(me.status).toBe(200);
    expect(((await me.json()) as any).user.name).toBe('Ana');
    const patch = await app.request('/api/users/me', {
      method: 'PATCH',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Ana María', phone: '3001234567', address: 'Cra 10 # 20-30, Medellín' }),
    });
    expect(patch.status).toBe(200);
    const updated = (await patch.json()) as any;
    expect(updated.user.name).toBe('Ana María');
    expect(updated.user.phone).toBe('3001234567');
  });

  it('rechaza perfil sin sesión', async () => {
    const { app } = setup();
    const res = await app.request('/api/auth/me');
    expect(res.status).toBe(401);
  });

  it('expone health y métricas', async () => {
    const { app } = setup();
    expect((await app.request('/health')).status).toBe(200);
    const metrics = await app.request('/metrics');
    expect(metrics.status).toBe(200);
    expect(await metrics.text()).toContain('http_requests_total');
  });
});
