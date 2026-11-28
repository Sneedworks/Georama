export function probeMediaPermission(
  mediaDevices: {getUserMedia(constraints: {video?: boolean; audio?: boolean}): Promise<{getTracks(): {stop(): void}[]}>},
  constraints: {video?: boolean; audio?: boolean},
  timeoutMs?: number,
): Promise<'ALLOWED' | {error: string} | {timeout: true}>;
