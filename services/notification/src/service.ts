import type { DomainEvent, Logger } from '@ladera/shared';
import { buildNotification } from './templates.js';
import type { Mailer, NotificationRepo } from './types.js';

export interface NotificationServiceDeps {
  repo: NotificationRepo;
  mailer: Mailer;
  appUrl: string;
  logger: Logger;
}

export function createNotificationService(deps: NotificationServiceDeps) {
  async function handleEvent(event: DomainEvent): Promise<void> {
    const content = buildNotification(event, { appUrl: deps.appUrl });
    if (!content) return;

    const existing = await deps.repo.findByEvent(event.eventId, content.type);
    if (existing?.status === 'sent') {
      deps.logger.info({ eventId: event.eventId, type: content.type }, 'Notificación ya enviada; evento ignorado');
      return;
    }

    const base = {
      id: existing?.id ?? crypto.randomUUID(),
      eventId: event.eventId,
      type: content.type,
      orderId: content.orderId,
      recipient: content.recipient,
      subject: content.subject,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };

    try {
      await deps.mailer.send({
        to: content.recipient,
        subject: content.subject,
        html: content.html,
        text: content.text,
      });
      await deps.repo.upsert({ ...base, status: 'sent', error: null, sentAt: new Date().toISOString() });
      deps.logger.info({ eventId: event.eventId, type: content.type, recipient: content.recipient }, 'Correo enviado');
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error desconocido al enviar correo';
      await deps.repo.upsert({ ...base, status: 'failed', error: message, sentAt: null });
      deps.logger.error({ err, eventId: event.eventId, type: content.type }, 'Fallo al enviar correo; se reintentará');
      // Propagar para que el broker reintente y, agotados los intentos, envíe a la cola de muertos.
      throw err;
    }
  }

  return { handleEvent };
}

export type NotificationService = ReturnType<typeof createNotificationService>;
