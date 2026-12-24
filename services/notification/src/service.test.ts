import { describe, expect, it } from 'vitest';
import { cop, makeEvent, type DomainEvent, type Logger, type OrderStatusChangedEvent, type PaymentFailedEvent, type PaymentSucceededEvent } from '@ladera/shared';
import { createNotificationService } from './service.js';
import { buildNotification } from './templates.js';
import type { Mailer, NotificationRecord, NotificationRepo } from './types.js';

class MemoryNotificationRepo implements NotificationRepo {
  records = new Map<string, NotificationRecord>();
  private key(eventId: string, type: string) {
    return `${eventId}:${type}`;
  }
  async findByEvent(eventId: string, type: string) {
    return this.records.get(this.key(eventId, type)) ?? null;
  }
  async upsert(record: NotificationRecord) {
    this.records.set(this.key(record.eventId, record.type), record);
    return record;
  }
}

const logger = { info: () => undefined, warn: () => undefined, error: () => undefined } as unknown as Logger;

function setup(mailerImpl?: Mailer['send']) {
  const repo = new MemoryNotificationRepo();
  const sent: Array<{ to: string; subject: string }> = [];
  let attempts = 0;
  const mailer: Mailer = {
    async send(input) {
      attempts++;
      if (mailerImpl) return mailerImpl(input);
      sent.push({ to: input.to, subject: input.subject });
    },
  };
  const service = createNotificationService({ repo, mailer, appUrl: 'https://ladera.example', logger });
  return { repo, service, sent, getAttempts: () => attempts };
}

const paymentSucceeded = (): PaymentSucceededEvent =>
  makeEvent<PaymentSucceededEvent>({
    type: 'payment.succeeded',
    orderId: '12345678-aaaa-4bbb-8ccc-1234567890ab',
    paymentId: 'pay-1',
    amountCents: cop(54_000),
    currency: 'COP',
    customerName: 'Cliente Demo',
    customerEmail: 'cliente@ladera.coffee',
    methodBrand: 'visa',
    methodLast4: '4242',
  });

const paymentFailed = (): PaymentFailedEvent =>
  makeEvent<PaymentFailedEvent>({
    type: 'payment.failed',
    orderId: '12345678-aaaa-4bbb-8ccc-1234567890ab',
    paymentId: 'pay-2',
    amountCents: cop(54_000),
    currency: 'COP',
    customerName: 'Cliente Demo',
    customerEmail: 'cliente@ladera.coffee',
    reason: 'Tarjeta rechazada',
  });

const statusChanged = (newStatus: OrderStatusChangedEvent['newStatus']): OrderStatusChangedEvent =>
  makeEvent<OrderStatusChangedEvent>({
    type: 'order.status_changed',
    orderId: '12345678-aaaa-4bbb-8ccc-1234567890ab',
    customerName: 'Cliente Demo',
    customerEmail: 'cliente@ladera.coffee',
    previousStatus: 'paid',
    newStatus,
    totalCents: cop(54_000),
    lines: [{ name: 'Casa Blend', qty: 1 }],
  });

describe('plantillas de notificación', () => {
  it('genera correo de pago confirmado en español con monto y enlace', () => {
    const content = buildNotification(paymentSucceeded(), { appUrl: 'https://ladera.example/' })!;
    expect(content.type).toBe('payment_succeeded');
    expect(content.subject).toContain('Pago confirmado');
    expect(content.subject).toContain('12345678');
    expect(content.text).toContain('54.000');
    expect(content.text).toContain('visa');
    expect(content.html).toContain('https://ladera.example/pedido/');
  });

  it('genera correo de pago rechazado con motivo e invitación a reintentar', () => {
    const content = buildNotification(paymentFailed(), { appUrl: 'https://ladera.example' })!;
    expect(content.type).toBe('payment_failed');
    expect(content.text).toContain('Tarjeta rechazada');
    expect(content.text.toLowerCase()).toContain('carrito');
  });

  it('solo envía correo para shipped, delivered y cancelled', () => {
    expect(buildNotification(statusChanged('processing'), { appUrl: 'https://x.test' })).toBeNull();
    expect(buildNotification(statusChanged('shipped'), { appUrl: 'https://x.test' })!.type).toBe('order_shipped');
    expect(buildNotification(statusChanged('delivered'), { appUrl: 'https://x.test' })!.type).toBe('order_delivered');
    expect(buildNotification(statusChanged('cancelled'), { appUrl: 'https://x.test' })!.type).toBe('order_cancelled');
  });

  it('ignora eventos sin plantilla (order.created)', () => {
    const event = { type: 'order.created' } as DomainEvent;
    expect(buildNotification(event, { appUrl: 'https://x.test' })).toBeNull();
  });
});

describe('servicio de notificaciones', () => {
  it('envía el correo una sola vez aunque el evento llegue dos veces', async () => {
    const { service, repo, sent } = setup();
    const event = paymentSucceeded();
    await service.handleEvent(event);
    await service.handleEvent(event);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('cliente@ladera.coffee');
    expect(repo.records.size).toBe(1);
    expect([...repo.records.values()][0]!.status).toBe('sent');
  });

  it('no envía nada para cambios de estado sin plantilla', async () => {
    const { service, sent } = setup();
    await service.handleEvent(statusChanged('processing'));
    expect(sent).toHaveLength(0);
  });

  it('registra el fallo y relanza el error para que el broker reintente', async () => {
    const { service, repo } = setup(async () => {
      throw new Error('SMTP caído');
    });
    const event = paymentSucceeded();
    await expect(service.handleEvent(event)).rejects.toThrow('SMTP caído');
    const record = [...repo.records.values()][0]!;
    expect(record.status).toBe('failed');
    expect(record.error).toContain('SMTP caído');
  });

  it('reintenta un envío fallido y lo marca como enviado', async () => {
    let shouldFail = true;
    const { service, repo, getAttempts } = setup(async () => {
      if (shouldFail) throw new Error('SMTP temporalmente caído');
    });
    const event = paymentSucceeded();
    await expect(service.handleEvent(event)).rejects.toThrow();
    shouldFail = false;
    await service.handleEvent(event);
    expect(getAttempts()).toBe(2);
    const record = [...repo.records.values()][0]!;
    expect(record.status).toBe('sent');
    expect(record.sentAt).toBeTruthy();
  });
});
