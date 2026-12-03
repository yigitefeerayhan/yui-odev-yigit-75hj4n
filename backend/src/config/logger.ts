import pino, { Logger } from 'pino';

function isPinoPrettyAvailable(): boolean {
  try {
    require.resolve('pino-pretty');
    return true;
  } catch {
    return false;
  }
}

export function createLogger(level: string = 'info', nodeEnv: string = 'development'): Logger {
  const usePretty = nodeEnv === 'development' && isPinoPrettyAvailable();

  return pino({
    level: nodeEnv === 'test' ? 'silent' : level,
    base: { service: 'yui-customer-import-api' },
    redact: {
      paths: ['req.headers["x-api-key"]', 'req.headers.authorization'],
      censor: '[Redacted]',
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    ...(usePretty
      ? {
          transport: {
            target: 'pino-pretty',
            options: {
              colorize: true,
              translateTime: 'SYS:standard',
              ignore: 'pid,hostname',
            },
          },
        }
      : {}),
  });
}
