import pino from 'pino';

export function createLogger(service: string) {
  const options: pino.LoggerOptions = {
    name: service,
    level: process.env.LOG_LEVEL ?? 'info',
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'password',
        'cardNumber',
        'cvc',
        '*.password',
        '*.cardNumber',
      ],
      censor: '[redacted]',
    },
  };

  const logFile = process.env.LOG_FILE;
  if (!logFile) return pino(options);

  // Además de stdout, escribe a un archivo compartido para que Alloy lo envíe a Loki
  // (funciona igual en Linux y Docker Desktop, donde los logs de contenedores no son accesibles).
  const stream = pino.multistream([
    { stream: process.stdout },
    { stream: pino.destination({ dest: logFile, sync: false, mkdir: true }) },
  ]);
  return pino(options, stream);
}

export type Logger = ReturnType<typeof createLogger>;
