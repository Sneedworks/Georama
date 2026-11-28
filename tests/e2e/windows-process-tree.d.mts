export interface ProcessIdentity {
  pid: number;
  parent: number;
  created: number;
  profile: boolean;
  renderer?: boolean;
}
export function observeOwnedProcesses(rows: ProcessIdentity[], root: ProcessIdentity | undefined, previous: ProcessIdentity[]): ProcessIdentity[];
export function remainingOwnedProcesses(rows: ProcessIdentity[], owned: ProcessIdentity[]): ProcessIdentity[];
export function snapshotWindowsProcesses(profile: string): Promise<ProcessIdentity[]>;
export function stopObservedProcesses(owned: ProcessIdentity[]): Promise<void>;

export function powershell(script: string, env?: Record<string, string>): Promise<string>;
