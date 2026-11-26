export type ScoreLifecycleStage =
  | "idle"
  | "fetching"
  | "validating"
  | "converting"
  | "parsing"
  | "preparing"
  | "renderer-loading"
  | "rendering"
  | "ready"
  | "error";

type DiagnosticContext = Readonly<Record<string, unknown>>;

export const SCORE_SOURCE_TIMEOUT_MS = 15_000;
export const SCORE_PREFERENCES_TIMEOUT_MS = 3_000;
export const SCORE_RENDERER_FACTORY_TIMEOUT_MS = 15_000;
export const SCORE_RENDERER_LOAD_TIMEOUT_MS = 30_000;

export class ScoreOperationTimeoutError extends Error {
  readonly code = "SCORE_OPERATION_TIMEOUT";
  readonly userMessage: string;

  constructor(
    readonly stage: ScoreLifecycleStage,
    readonly timeoutMs: number,
  ) {
    super(
      `Score operation ${stage} did not finish within ${String(timeoutMs)} ms`,
    );
    this.name = "ScoreOperationTimeoutError";
    this.userMessage =
      stage === "renderer-loading" || stage === "rendering"
        ? "No pudimos mostrar esta partitura."
        : "No pudimos preparar esta partitura.";
  }
}

export function scoreLifecycleTrace(
  stage: ScoreLifecycleStage,
  event: string,
  context: DiagnosticContext = {},
): void {
  if (process.env.NODE_ENV === "development") {
    console.debug(`[Piano Trainer][Score] ${stage} · ${event}`, context);
  }
}

export function scoreLifecycleError(
  stage: ScoreLifecycleStage,
  event: string,
  error: unknown,
  context: DiagnosticContext = {},
): void {
  if (process.env.NODE_ENV === "development") {
    console.error(`[Piano Trainer][Score] ${stage} · ${event}`, {
      ...context,
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    });
  }
}

export function isScoreAbortError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    error.name === "AbortError"
  );
}

function abortError(stage: ScoreLifecycleStage): DOMException {
  return new DOMException(`Score operation ${stage} was cancelled`, "AbortError");
}

export interface ScoreOperationOptions<T> {
  readonly stage: ScoreLifecycleStage;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  readonly onTimeout?: () => void;
  readonly onLateResolve?: (value: T) => void;
}

/**
 * Gives asynchronous score boundaries a terminal outcome. The underlying API
 * may not support hard cancellation, so late values are explicitly handed to
 * the caller for disposal instead of being allowed to mutate current state.
 */
export function runScoreOperation<T>(
  operation: Promise<T>,
  options: ScoreOperationOptions<T>,
): Promise<T> {
  const timeoutMs = Math.max(1, options.timeoutMs);

  return new Promise<T>((resolve, reject) => {
    let settled = false;

    const cleanup = (): void => {
      clearTimeout(timeout);
      options.signal?.removeEventListener("abort", handleAbort);
    };
    const finish = (callback: () => void): void => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      callback();
    };
    const handleAbort = (): void => {
      finish(() => reject(abortError(options.stage)));
    };
    const timeout = setTimeout(() => {
      finish(() => {
        try {
          options.onTimeout?.();
        } finally {
          reject(new ScoreOperationTimeoutError(options.stage, timeoutMs));
        }
      });
    }, timeoutMs);

    if (options.signal?.aborted === true) {
      handleAbort();
    } else {
      options.signal?.addEventListener("abort", handleAbort, { once: true });
    }

    void operation.then(
      (value) => {
        if (settled) {
          try {
            options.onLateResolve?.(value);
          } catch {
            // A cleanup adapter must never create an unhandled late rejection.
          }
          return;
        }
        finish(() => resolve(value));
      },
      (error: unknown) => {
        if (!settled) {
          finish(() => reject(error));
        }
      },
    );
  });
}
