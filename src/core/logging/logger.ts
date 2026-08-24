type LogContext = Readonly<Record<string, unknown>>;

function shouldLog(): boolean {
  return process.env.NODE_ENV !== "test";
}

export const logger = {
  info(message: string, context?: LogContext): void {
    if (shouldLog()) {
      console.info(`[Piano Trainer] ${message}`, context ?? "");
    }
  },
  warn(message: string, context?: LogContext): void {
    if (shouldLog()) {
      console.warn(`[Piano Trainer] ${message}`, context ?? "");
    }
  },
  error(message: string, error?: unknown, context?: LogContext): void {
    if (shouldLog()) {
      console.error(`[Piano Trainer] ${message}`, error, context ?? "");
    }
  },
} as const;
