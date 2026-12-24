import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { NodeSDK } from '@opentelemetry/sdk-node';

/**
 * Inicializa trazas OTLP solo cuando OTEL_EXPORTER_OTLP_ENDPOINT está definido.
 * Debe importarse antes que http, pg, ioredis y amqplib para que las auto-instrumentaciones enganchen.
 */
export function initTracing(serviceName: string): NodeSDK | null {
  const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint) return null;
  try {
    const sdk = new NodeSDK({
      resource: resourceFromAttributes({ 'service.name': serviceName }),
      traceExporter: new OTLPTraceExporter({
        url: `${endpoint.replace(/\/$/, '')}/v1/traces`,
      }),
      instrumentations: [
        getNodeAutoInstrumentations({
          '@opentelemetry/instrumentation-fs': { enabled: false },
        }),
      ],
    });
    sdk.start();
    process.on('SIGTERM', () => {
      sdk.shutdown().catch(() => undefined);
    });
    return sdk;
  } catch (err) {
    console.error('No se pudo inicializar OpenTelemetry', err);
    return null;
  }
}
