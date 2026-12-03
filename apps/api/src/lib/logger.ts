// Structured logging. PHI-bearing fields and secrets are redacted before anything is written.
import pino from 'pino';
import { config } from '../config.js';

export const logger = pino({
  level: config.NODE_ENV === 'test' ? 'silent' : config.LOG_LEVEL,
  redact: {
    paths: ['req.headers.cookie', 'req.headers["x-csrf-token"]', 'res.headers["set-cookie"]', '*.password', '*.phi', '*.body', '*.notes', '*.text', '*.email', '*.code'],
    censor: '[redacted]',
  },
  ...(config.IS_PROD ? {} : { transport: { target: 'pino-pretty', options: { colorize: true, translateTime: 'SYS:HH:MM:ss' } } }),
});
