import type { Action } from "../../../engine/src";
import type {
  DemoCreated,
  DemoScenario,
  DemoSnapshot,
} from "../../../shared/src/demo-protocol";
export class DemoError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
async function request<T>(
  path: string,
  token: string | null,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(`/api/demo${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 204) return undefined as T;
  let data: any;
  try {
    data = await response.json();
  } catch {
    throw new DemoError(
      "UNAVAILABLE",
      "试玩暂未开放或服务正在启动，请稍后重试。",
    );
  }
  if (!response.ok)
    throw new DemoError(
      data.code ?? "UNAVAILABLE",
      data.message ?? "暂时无法连接，请重试。",
    );
  return data as T;
}
export const demoClient = {
  create: (scenario: DemoScenario, mode: "normal" | "beginner") =>
    request<DemoCreated>("/sessions", null, {
      method: "POST",
      body: JSON.stringify({ scenario, mode }),
    }),
  state: (token: string) => request<DemoSnapshot>("/state", token),
  action: (token: string, expectedRevision: number, action: Action) =>
    request<DemoSnapshot>("/action", token, {
      method: "POST",
      body: JSON.stringify({
        requestId: crypto.randomUUID(),
        expectedRevision,
        action,
      }),
    }),
  remove: (token: string) =>
    request<void>("/session", token, { method: "DELETE" }),
};
