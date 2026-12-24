import { formatCop, type DomainEvent } from '@ladera/shared';

export interface NotificationContent {
  type: 'payment_succeeded' | 'payment_failed' | 'order_shipped' | 'order_delivered' | 'order_cancelled';
  orderId: string;
  recipient: string;
  recipientName: string;
  subject: string;
  html: string;
  text: string;
}

function shortId(orderId: string): string {
  return orderId.slice(0, 8).toUpperCase();
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

interface LayoutInput {
  heading: string;
  intro: string;
  bodyLines: string[];
  ctaLabel?: string;
  ctaHref?: string;
  footerNote?: string;
}

function renderHtml(input: LayoutInput): string {
  const lines = input.bodyLines
    .map((line) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#3a2a20;">${escapeHtml(line)}</p>`)
    .join('');
  const cta =
    input.ctaLabel && input.ctaHref
      ? `<p style="margin:24px 0 8px;"><a href="${escapeHtml(input.ctaHref)}" style="display:inline-block;background:#B4432D;color:#F5EDE0;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:600;font-size:14px;">${escapeHtml(input.ctaLabel)}</a></p>`
      : '';
  const footer = input.footerNote
    ? `<p style="margin:20px 0 0;font-size:13px;color:#7a6a5e;">${escapeHtml(input.footerNote)}</p>`
    : '';
  return `<!doctype html>
<html lang="es">
  <body style="margin:0;padding:24px;background:#F5EDE0;font-family:'DM Sans',Helvetica,Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background:#FFFBF5;border-radius:16px;padding:32px;">
      <tr><td>
        <p style="margin:0 0 24px;font-size:13px;letter-spacing:3px;color:#2A1B12;font-weight:700;">LADERA</p>
        <h1 style="margin:0 0 16px;font-size:24px;line-height:1.25;color:#2A1B12;font-family:Georgia,'Times New Roman',serif;">${escapeHtml(input.heading)}</h1>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#3a2a20;">${escapeHtml(input.intro)}</p>
        ${lines}
        ${cta}
        ${footer}
        <p style="margin:28px 0 0;padding-top:16px;border-top:1px solid #E7D9C6;font-size:12px;color:#7a6a5e;">LADERA · Café de especialidad · Medellín, Colombia</p>
      </td></tr>
    </table>
  </body>
</html>`;
}

function renderText(input: LayoutInput): string {
  const parts = ['LADERA', '', input.heading, '', input.intro, '', ...input.bodyLines];
  if (input.ctaLabel && input.ctaHref) parts.push('', `${input.ctaLabel}: ${input.ctaHref}`);
  if (input.footerNote) parts.push('', input.footerNote);
  parts.push('', 'LADERA · Café de especialidad · Medellín, Colombia');
  return parts.join('\n');
}

export function buildNotification(event: DomainEvent, options: { appUrl: string }): NotificationContent | null {
  const appUrl = options.appUrl.replace(/\/$/, '');

  if (event.type === 'payment.succeeded') {
    const heading = 'Tu pago fue confirmado';
    const intro = `Hola ${event.customerName}, recibimos tu pago y ya estamos preparando tu pedido.`;
    const bodyLines = [
      `Pedido: #${shortId(event.orderId)}`,
      `Monto pagado: ${formatCop(event.amountCents)} COP`,
      `Método: ${event.methodBrand} •••• ${event.methodLast4}`,
    ];
    const layout: LayoutInput = {
      heading,
      intro,
      bodyLines,
      ctaLabel: 'Ver mi pedido',
      ctaHref: `${appUrl}/pedido/${event.orderId}`,
      footerNote: 'Te avisaremos por correo cuando tu pedido salga a despacho.',
    };
    return {
      type: 'payment_succeeded',
      orderId: event.orderId,
      recipient: event.customerEmail,
      recipientName: event.customerName,
      subject: `Pago confirmado · Pedido #${shortId(event.orderId)}`,
      html: renderHtml(layout),
      text: renderText(layout),
    };
  }

  if (event.type === 'payment.failed') {
    const heading = 'No pudimos procesar tu pago';
    const intro = `Hola ${event.customerName}, tu pago no se pudo completar y tu pedido quedó pendiente por resolver.`;
    const bodyLines = [
      `Pedido: #${shortId(event.orderId)}`,
      `Monto: ${formatCop(event.amountCents)} COP`,
      `Motivo: ${event.reason}`,
      'Tus productos siguen en el carrito: puedes intentarlo de nuevo con otra tarjeta.',
    ];
    const layout: LayoutInput = {
      heading,
      intro,
      bodyLines,
      ctaLabel: 'Volver al carrito',
      ctaHref: `${appUrl}/carrito`,
      footerNote: 'No se realizó ningún cobro.',
    };
    return {
      type: 'payment_failed',
      orderId: event.orderId,
      recipient: event.customerEmail,
      recipientName: event.customerName,
      subject: `No pudimos procesar tu pago · Pedido #${shortId(event.orderId)}`,
      html: renderHtml(layout),
      text: renderText(layout),
    };
  }

  if (event.type === 'order.status_changed') {
    if (event.newStatus === 'shipped') {
      const heading = 'Tu pedido va en camino';
      const intro = `Hola ${event.customerName}, tu café salió de nuestra tostadora y va camino a tu puerta.`;
      const bodyLines = [
        `Pedido: #${shortId(event.orderId)}`,
        `Total: ${formatCop(event.totalCents)} COP`,
        ...event.lines.map((line) => `${line.qty} × ${line.name}`),
      ];
      const layout: LayoutInput = {
        heading,
        intro,
        bodyLines,
        ctaLabel: 'Seguir mi pedido',
        ctaHref: `${appUrl}/pedido/${event.orderId}`,
      };
      return {
        type: 'order_shipped',
        orderId: event.orderId,
        recipient: event.customerEmail,
        recipientName: event.customerName,
        subject: `Tu pedido va en camino · Pedido #${shortId(event.orderId)}`,
        html: renderHtml(layout),
        text: renderText(layout),
      };
    }

    if (event.newStatus === 'delivered') {
      const heading = 'Tu pedido fue entregado';
      const intro = `Hola ${event.customerName}, tu pedido llegó a su destino. Esperamos que lo disfrutes.`;
      const bodyLines = [
        `Pedido: #${shortId(event.orderId)}`,
        `Total: ${formatCop(event.totalCents)} COP`,
        ...event.lines.map((line) => `${line.qty} × ${line.name}`),
      ];
      const layout: LayoutInput = {
        heading,
        intro,
        bodyLines,
        ctaLabel: 'Ver mi pedido',
        ctaHref: `${appUrl}/pedido/${event.orderId}`,
        footerNote: '¿Tienes dudas sobre tu preparación? Responde a este correo y te ayudamos.',
      };
      return {
        type: 'order_delivered',
        orderId: event.orderId,
        recipient: event.customerEmail,
        recipientName: event.customerName,
        subject: `Tu pedido fue entregado · Pedido #${shortId(event.orderId)}`,
        html: renderHtml(layout),
        text: renderText(layout),
      };
    }

    if (event.newStatus === 'cancelled') {
      const heading = 'Tu pedido fue cancelado';
      const intro = `Hola ${event.customerName}, cancelamos tu pedido y liberamos los productos reservados.`;
      const bodyLines = [
        `Pedido: #${shortId(event.orderId)}`,
        `Total: ${formatCop(event.totalCents)} COP`,
        'Si se realizó un cobro, se reflejará en tu medio de pago según los tiempos del banco.',
      ];
      const layout: LayoutInput = {
        heading,
        intro,
        bodyLines,
        ctaLabel: 'Visitar la tienda',
        ctaHref: appUrl,
      };
      return {
        type: 'order_cancelled',
        orderId: event.orderId,
        recipient: event.customerEmail,
        recipientName: event.customerName,
        subject: `Tu pedido fue cancelado · Pedido #${shortId(event.orderId)}`,
        html: renderHtml(layout),
        text: renderText(layout),
      };
    }

    // processing, paid, etc. no generan correo
    return null;
  }

  return null;
}
