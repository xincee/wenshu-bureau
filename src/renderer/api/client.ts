import type { IpcMethodName } from '../../shared/ipc/contract';

declare global {
  interface Window {
    suku: {
      call: (method: string, ...args: unknown[]) => Promise<any>;
      on: (cb: (evt: any) => void) => () => void;
      startDrag: (ids: number[]) => void;
      pathForFile: (f: File) => string;
      platform: string;
    };
  }
}

/**
 * Strongly typed renderer-to-main IPC client.
 * Every method name is statically checked against `IPC_CONTRACT`.
 */
export async function call<T = any>(method: IpcMethodName, ...args: unknown[]): Promise<T> {
  try {
    return await window.suku.call(method, ...args);
  } catch (e: any) {
    // Electron prefixes remote errors; keep only the human message.
    const msg = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    throw new Error(msg);
  }
}
