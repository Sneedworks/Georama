export interface Listener { pid: number; address: string; port: number; protocol: string; }
export function selectOwnedListeners(rows: Listener[], owned: {pid: number}[]): Listener[];
export function assertInspectorListeners(rows: Listener[], ports: number[]): void;
