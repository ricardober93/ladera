import { Hono } from 'hono';
import { z } from 'zod';
import {
  AppError,
  createMetrics,
  errorPayload,
  parseJsonBody,
  requestIdOf,
  type AppEnv,
} from '@ladera/shared';
import type { PaymentService } from './service.js';
import type { PaymentRepo } from './types.js';

export interface PaymentAppDeps {
  repo: PaymentRepo;
  service: PaymentService;
}

const tokenizeSchema = z.object({
  cardNumber: z.string().trim().min(12, 'Número de tarjeta inválido').max(25, 'Número de tarjeta inválido'),
  holder: z.string().trim().max(120).optional(),
});

export function createPaymentApp(deps: PaymentAppDeps) {
  const app = new Hono<AppEnv>();
  const metrics = createMetrics('payment');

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

  app.get('/health', (c) => c.json({ status: 'ok', service: 'payment' }));
  app.get('/metrics', metrics.handler);

  const requireUser = async (c: any, next: () => Promise<void>) => {
    const userId = c.req.header('x-user-id');
    if (!userId) throw new AppError(401, 'unauthenticated', 'Inicia sesión para continuar');
    await next();
  };

  app.post('/api/payments/methods', requireUser, async (c) => {
    const userId = c.req.header('x-user-id')!;
    const input = await parseJsonBody(c, tokenizeSchema);
    const method = await deps.service.tokenizeCard({ userId, cardNumber: input.cardNumber });
    return c.json({ method }, 201);
  });

  app.get('/api/payments/order/:orderId', requireUser, async (c) => {
    const userId = c.req.header('x-user-id')!;
    const role = c.req.header('x-user-role');
    const payment = await deps.repo.getPaymentByOrder(c.req.param('orderId'));
    if (!payment || (payment.userId !== userId && role !== 'admin')) {
      throw new AppError(404, 'payment_not_found', 'Pago no encontrado');
    }
    return c.json({
      payment: {
        orderId: payment.orderId,
        status: payment.status,
        amountCents: payment.amountCents,
        currency: payment.currency,
        brand: payment.methodBrand,
        last4: payment.methodLast4,
        failureReason: payment.failureReason,
        createdAt: payment.createdAt,
      },
    });
  });

  return app;
}
