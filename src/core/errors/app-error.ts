export type AppErrorCode =
  | "MIDI_NOT_SUPPORTED"
  | "MIDI_PERMISSION_DENIED"
  | "MIDI_ACCESS_FAILED"
  | "MIDI_INPUT_OPEN_FAILED"
  | "MIDI_INPUT_CLOSE_FAILED"
  | "STORAGE_READ_FAILED"
  | "STORAGE_WRITE_FAILED"
  | "UNKNOWN";

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly userMessage: string;
  override readonly cause: unknown;

  constructor(
    code: AppErrorCode,
    message: string,
    userMessage: string,
    options?: { cause?: unknown },
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.userMessage = userMessage;
    this.cause = options?.cause;
  }
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }

  return new AppError(
    "UNKNOWN",
    error instanceof Error ? error.message : "Unknown application error",
    "Ocurrió un error inesperado. Vuelve a intentarlo.",
    { cause: error },
  );
}
