export interface NotificationRecord {
  id: string;
  eventId: string;
  type: string;
  orderId: string | null;
  recipient: string;
  subject: string;
  status: 'sent' | 'failed';
  error: string | null;
  createdAt: string;
  sentAt: string | null;
}

export interface NotificationRepo {
  findByEvent(eventId: string, type: string): Promise<NotificationRecord | null>;
  upsert(record: NotificationRecord): Promise<NotificationRecord>;
}

export interface Mailer {
  send(input: { to: string; subject: string; html: string; text: string }): Promise<void>;
}
