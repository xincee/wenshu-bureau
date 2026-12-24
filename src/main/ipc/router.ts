import { getIpcMethodSpec, IPC_CONTRACT, type IpcMethodName, type IpcMethodSpec } from '../../shared/ipc/contract';

export interface IpcCallContext {
  method: IpcMethodName;
  spec: IpcMethodSpec;
  args: unknown[];
  privacyMode: boolean;
}

export type IpcMiddleware = (ctx: IpcCallContext, next: () => Promise<unknown>) => Promise<unknown>;

export interface IpcHostTarget {
  isPrivacyMode(): boolean;
}

/**
 * Privacy Mode guard middleware: enforces declarative `IPC_CONTRACT[method].privacy`
 * before any sensitive ledger controller executes.
 */
export const privacyGuardMiddleware: IpcMiddleware = async (ctx, next) => {
  if (!ctx.privacyMode || ctx.spec.privacy === 'allow') {
    return next();
  }
  if (ctx.spec.privacy === 'empty-array') {
    return [];
  }
  if (ctx.spec.privacy === 'null') {
    return null;
  }
  const label = ctx.spec.privacyLabel ?? ctx.spec.domain;
  throw new Error(`隐私模式下不开放${label}`);
};

export interface IpcRouter {
  readonly allowedMethods: ReadonlySet<string>;
  dispatch(method: string, ...args: unknown[]): Promise<unknown>;
}

/**
 * Creates a whitelist-enforced, middleware-backed IPC router around the Main `Api` facade.
 * Prevents accidental leakage of internal/private prototype helpers over Electron IPC.
 */
export function createIpcRouter(target: IpcHostTarget, middlewares: IpcMiddleware[] = [privacyGuardMiddleware]): IpcRouter {
  const allowedMethods = new Set(Object.keys(IPC_CONTRACT));

  return {
    allowedMethods,
    async dispatch(method: string, ...args: unknown[]): Promise<unknown> {
      if (typeof method !== 'string' || !allowedMethods.has(method)) {
        throw new Error(`unknown method ${String(method)}`);
      }
      const spec = getIpcMethodSpec(method)!;
      const fn = (target as unknown as Record<string, unknown>)[method];
      if (typeof fn !== 'function') {
        throw new Error(`unimplemented IPC contract method ${method}`);
      }

      const ctx: IpcCallContext = {
        method: method as IpcMethodName,
        spec,
        args,
        privacyMode: target.isPrivacyMode(),
      };

      let idx = -1;
      const invokeChain = async (pos: number): Promise<unknown> => {
        if (pos <= idx) throw new Error('IPC middleware called next() multiple times');
        idx = pos;
        if (pos < middlewares.length) {
          return middlewares[pos](ctx, () => invokeChain(pos + 1));
        }
        return (fn as (...a: unknown[]) => unknown).apply(target, ctx.args);
      };

      return invokeChain(0);
    },
  };
}
