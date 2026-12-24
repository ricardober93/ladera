import { Hono } from 'hono';
import { z } from 'zod';
import {
  AppError,
  ORDER_STATUSES,
  ORDER_STATUS_LABELS,
  createMetrics,
  errorPayload,
  isOrderStatus,
  parseJsonBody,
  requestIdOf,
  type AppEnv,
  type OrderStatus,
} from '@ladera/shared';
import type { OrderService } from './service.js';
import { toOrderDTO, type OrderRepository } from './types.js';

export interface OrderAppDeps {
  repo: OrderRepository;
  service: OrderService;
}

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const createOrderSchema = z.object({
  contact: z.object({
    name: z.string().trim().min(2, 'El nombre es obligatorio').max(120),
    email: z.string().trim().regex(emailRegex, 'Email inválido').max(200),
    phone: z.string().trim().max(40).nullable().optional(),
  }),
  shipping: z.object({
    address: z.string().trim().min(5, 'La dirección es obligatoria').max(300),
    city: z.string().trim().min(2, 'La ciudad es obligatoria').max(120),
    notes: z.string().trim().max(300).nullable().optional(),
  }),
  paymentMethodToken: z.string().trim().min(3, 'Falta el método de pago').max(200),
  idempotencyKey: z.string().trim().min(8, 'Falta la clave de idempotencia').max(120),
});

const changeStatusSchema = z.object({
  status: z.enum(ORDER_STATUSES),
  note: z.string().trim().max(300).optional(),
});

export function createOrderApp(deps: OrderAppDeps) {
  const app = new Hono<AppEnv>();
  const metrics = createMetrics('order');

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

  app.get('/health', (c) => c.json({ status: 'ok', service: 'order' }));
  app.get('/metrics', metrics.handler);

  const requireUser = async (c: any, next: () => Promise<void>) => {
    const userId = c.req.header('x-user-id');
    if (!userId) throw new AppError(401, 'unauthenticated', 'Inicia sesión para continuar');
    await next();
  };

  const requireAdmin = async (c: any, next: () => Promise<void>) => {
    const userId = c.req.header('x-user-id');
    const role = c.req.header('x-user-role');
    if (!userId) throw new AppError(401, 'unauthenticated', 'Inicia sesión para continuar');
    if (role !== 'admin') throw new AppError(403, 'forbidden', 'Se requiere rol de administrador');
    await next();
  };

  app.post('/api/orders', requireUser, async (c) => {
    const userId = c.req.header('x-user-id')!;
    const input = await parseJsonBody(c, createOrderSchema);
    const { order, created } = await deps.service.createOrder({
      userId,
      contact: { name: input.contact.name, email: input.contact.email.toLowerCase(), phone: input.contact.phone ?? null },
      shipping: { address: input.shipping.address, city: input.shipping.city, notes: input.shipping.notes ?? null },
      paymentMethodToken: input.paymentMethodToken,
      idempotencyKey: input.idempotencyKey,
    });
    return c.json({ order: toOrderDTO(order) }, created ? 201 : 200);
  });

  app.get('/api/orders', requireUser, async (c) => {
    const userId = c.req.header('x-user-id')!;
    const orders = await deps.repo.listByUser(userId);
    return c.json({ orders: orders.map(toOrderDTO) });
  });

  app.get('/api/orders/:id', requireUser, async (c) => {
    const userId = c.req.header('x-user-id')!;
    const role = c.req.header('x-user-role');
    const details = await deps.repo.getById(c.req.param('id'));
    if (!details || (details.order.userId !== userId && role !== 'admin')) {
      throw new AppError(404, 'order_not_found', 'Pedido no encontrado');
    }
    return c.json({ order: toOrderDTO(details) });
  });

  app.get('/api/internal/orders/:id', async (c) => {
    const details = await deps.repo.getById(c.req.param('id'));
    if (!details) throw new AppError(404, 'order_not_found', 'Pedido no encontrado');
    return c.json({ order: toOrderDTO(details) });
  });

  app.get('/api/admin/orders', requireAdmin, async (c) => {
    const rawStatus = c.req.query('status');
    let status: OrderStatus | undefined;
    if (rawStatus) {
      if (!isOrderStatus(rawStatus)) throw new AppError(422, 'validation_error', 'Estado de pedido inválido');
      status = rawStatus;
    }
    const orders = await deps.repo.listAll(status);
    return c.json({ orders: orders.map(toOrderDTO) });
  });

  app.patch('/api/admin/orders/:id/status', requireAdmin, async (c) => {
    const input = await parseJsonBody(c, changeStatusSchema);
    const note = input.note || `Estado actualizado a ${ORDER_STATUS_LABELS[input.status]}`;
    const updated = await deps.service.changeStatus(c.req.param('id'), input.status, note);
    return c.json({ order: toOrderDTO(updated) });
  });

  return app;
}
