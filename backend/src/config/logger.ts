import pino, { Logger } from 'pino';

export function createLogger(level: string = 'info', nodeEnv: string = 'development'): Logger {
  const usePretty = nodeEnv === 'development';

  return pino({
    level: nodeEnv === 'test' ? 'silent' : level,
    base: { service: 'yui-customer-import-api' },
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
