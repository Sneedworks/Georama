export function waitForEditorReady(
  page: { evaluate(expression: string, timeoutMs: number): Promise<unknown> },
  child: { exitCode: number | null; signalCode: string | null },
  options?: { timeoutMs?: number; intervalMs?: number }
): Promise<void>;
