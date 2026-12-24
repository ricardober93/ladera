import type { Pool } from '@ladera/shared';

export type Role = 'customer' | 'admin';

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: Role;
  phone: string | null;
  address: string | null;
  createdAt: string;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  phone: string | null;
  address: string | null;
  createdAt: string;
}

export interface UserRepo {
  findByEmail(email: string): Promise<UserRecord | null>;
  findById(id: string): Promise<UserRecord | null>;
  create(input: { id?: string; name: string; email: string; passwordHash: string; role: Role }): Promise<UserRecord>;
  update(
    id: string,
    patch: { name?: string; phone?: string | null; address?: string | null },
  ): Promise<UserRecord | null>;
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    phone: user.phone,
    address: user.address,
    createdAt: user.createdAt,
  };
}

interface UserRow {
  id: string;
  name: string;
  email: string;
  password_hash: string;
  role: Role;
  phone: string | null;
  address: string | null;
  created_at: Date | string;
}

function mapRow(row: UserRow): UserRecord {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    passwordHash: row.password_hash,
    role: row.role,
    phone: row.phone,
    address: row.address,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export class PgUserRepo implements UserRepo {
  constructor(private readonly pool: Pool) {}

  async findByEmail(email: string): Promise<UserRecord | null> {
    const { rows } = await this.pool.query<UserRow>('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async findById(id: string): Promise<UserRecord | null> {
    const { rows } = await this.pool.query<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async create(input: { id?: string; name: string; email: string; passwordHash: string; role: Role }): Promise<UserRecord> {
    const id = input.id ?? crypto.randomUUID();
    const { rows } = await this.pool.query<UserRow>(
      `INSERT INTO users (id, name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [id, input.name, input.email, input.passwordHash, input.role],
    );
    return mapRow(rows[0]!);
  }

  async update(
    id: string,
    patch: { name?: string; phone?: string | null; address?: string | null },
  ): Promise<UserRecord | null> {
    const current = await this.findById(id);
    if (!current) return null;
    const next = {
      name: patch.name ?? current.name,
      phone: patch.phone !== undefined ? patch.phone : current.phone,
      address: patch.address !== undefined ? patch.address : current.address,
    };
    const { rows } = await this.pool.query<UserRow>(
      `UPDATE users SET name = $2, phone = $3, address = $4 WHERE id = $1 RETURNING *`,
      [id, next.name, next.phone, next.address],
    );
    return rows[0] ? mapRow(rows[0]) : null;
  }
}

export async function migrateUserDb(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      email text NOT NULL,
      password_hash text NOT NULL,
      role text NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'admin')),
      phone text,
      address text,
      created_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique ON users (lower(email));
  `);
}

export const DEMO_USERS = {
  admin: {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Admin LADERA',
    email: 'admin@ladera.coffee',
    password: 'admin1234',
    role: 'admin' as const,
  },
  customer: {
    id: '22222222-2222-4222-8222-222222222222',
    name: 'Cliente Demo',
    email: 'cliente@ladera.coffee',
    password: 'cliente1234',
    role: 'customer' as const,
  },
};

export async function seedUsers(
  pool: Pool,
  hash: (password: string) => Promise<string>,
  logger: { info: (obj: unknown, msg?: string) => void },
): Promise<void> {
  for (const demo of Object.values(DEMO_USERS)) {
    const passwordHash = await hash(demo.password);
    await pool.query(
      `INSERT INTO users (id, name, email, password_hash, role)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT DO NOTHING`,
      [demo.id, demo.name, demo.email, passwordHash, demo.role],
    );
  }
  logger.info('Usuarios demo listos');
}
