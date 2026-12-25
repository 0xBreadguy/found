/**
 * Shared Cloudflare Pages Worker request router used by `apps/web/worker.ts`
 * (compiled into `apps/web/build/_worker.js`) and unit tests.
 */

import { onRequest as middleware } from "../_middleware";
import { onRequest as authLogout } from "../api/auth/logout";
import { onRequest as authStatus } from "../api/auth/status";
import { onRequest as authUnlock } from "../api/auth/unlock";
import { onRequest as intakeDispute } from "../api/intake/dispute";
import { onRequest as intakePull } from "../api/intake/pull";
import { onRequest as intakeStatus } from "../api/intake/status";
import { onRequest as intakeSuggest } from "../api/intake/suggest";
import { onRequest as intakeUpload } from "../api/intake/upload";
import type { Env, PagesContext, PagesHandler } from "../types";

export const API_ROUTES: Record<string, PagesHandler> = {
  "/api/auth/logout": authLogout,
  "/api/auth/status": authStatus,
  "/api/auth/unlock": authUnlock,
  "/api/intake/dispute": intakeDispute,
  "/api/intake/pull": intakePull,
  "/api/intake/status": intakeStatus,
  "/api/intake/suggest": intakeSuggest,
  "/api/intake/upload": intakeUpload,
};

export interface ExecutionContextLike {
  waitUntil(promise: Promise<unknown>): void;
}

export function createWorkerHandler(requiresGate: boolean) {
  return {
    async fetch(
      request: Request,
      rawEnv: Env,
      execCtx?: ExecutionContextLike,
    ): Promise<Response> {
      const env: Env = requiresGate
        ? { ...rawEnv, ARCHIVE_MODE: "family-passcode" }
        : rawEnv;
      const waitUntil = (promise: Promise<unknown>) => {
        execCtx?.waitUntil(promise);
      };

      const fetchAsset = (input?: Request | string, init?: RequestInit): Promise<Response> => {
        if (!env.ASSETS) {
          return Promise.resolve(new Response("Static ASSETS binding unavailable.", { status: 500 }));
        }
        return env.ASSETS.fetch(input ?? request, init);
      };

      const pathname = new URL(request.url).pathname;
      const apiHandler = API_ROUTES[pathname];

      const ctx: PagesContext = {
        request,
        env,
        params: {},
        data: {},
        waitUntil,
        next: (input?: Request | string, init?: RequestInit) => {
          if (input === undefined && apiHandler !== undefined) {
            return Promise.resolve(
              apiHandler({
                request,
                env,
                params: {},
                data: {},
                waitUntil,
                next: fetchAsset,
              }),
            );
          }
          return fetchAsset(input, init);
        },
      };

      return middleware(ctx);
    },
  };
}
