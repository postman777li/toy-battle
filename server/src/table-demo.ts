import {
  Router,
  json,
  type Request,
  type Response,
  type NextFunction,
} from "express";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import {
  BOARD,
  RuleError,
  actionSchema,
  makeDeck,
  playerView,
  restoreGame,
  top,
  type GameState,
  type Color,
  type UnitType,
} from "../../engine/src";
import {
  createAuthoritativeGame,
  applyAuthoritativeAction,
} from "./game-engine";
import {
  COLOR_NAME,
  NODE_NAME,
  REGION_NAME,
  UNIT_INFO,
} from "../../shared/src/game-copy";
import type {
  DemoLog,
  DemoScenario,
  DemoSnapshot,
} from "../../shared/src/demo-protocol";

/** Isolated same-device UI trial. Its bearer authorizes both seats; never reused for remote rooms. */
export function demoPosition(
  scenario: DemoScenario,
  mode: "normal" | "beginner",
): GameState {
  const s = createAuthoritativeGame(mode);
  if (scenario === "opening") return s;
  s.turn = "red";
  s.turnNumber = scenario === "endgame" ? 12 : 7;
  const pools = { red: makeDeck("red"), blue: makeDeck("blue") };
  const take = (c: Color, type: UnitType) => {
    const i = pools[c].findIndex((t) => t.type === type);
    if (i < 0) throw new Error("Demo deck exhausted");
    return pools[c].splice(i, 1)[0];
  };
  const place = (id: string, c: Color, type: UnitType) =>
    s.board[id].push(take(c, type));
  if (scenario === "battle") {
    place("T1", "red", 1);
    place("U1", "red", 7);
    place("S1", "red", 4);
    place("L1", "red", 4);
    place("B1", "blue", 1);
    place("L1", "blue", 7);
    place("B2", "blue", 6);
    place("L2", "blue", 2);
    place("M3", "blue", 5);
    place("M1", "blue", 1);
    s.players.red.hand = [2, 2, 3, 5, 6, "wild"].map((t) =>
      take("red", t as UnitType),
    );
    s.players.blue.hand = [2, 3, 4, 7].map((t) => take("blue", t as UnitType));
  } else {
    for (const [i, id] of ["T1", "U1", "M1", "L1", "B1"].entries())
      place(id, "red", ([1, 2, 3, 4, 6] as UnitType[])[i]);
    s.players.red.hand = [take("red", 7), take("red", 5)];
    s.players.blue.hand = [take("blue", 7), take("blue", 4)];
  }
  for (const c of ["red", "blue"] as const) {
    s.players[c].removed = pools[c].splice(-4);
    s.players[c].supply = pools[c];
  }
  return restoreGame(s);
}
const createSchema = z
  .object({
    scenario: z.enum(["battle", "opening", "endgame"]),
    mode: z.enum(["normal", "beginner"]),
  })
  .strict();
const moveSchema = z
  .object({
    requestId: z.string().uuid(),
    expectedRevision: z.number().int().nonnegative(),
    action: actionSchema,
  })
  .strict();
interface Trial {
  state: GameState;
  log: DemoLog[];
  updated: number;
  cache: Map<string, { fingerprint: string; snapshot: DemoSnapshot }>;
}
export function createDemoRouter(
  options: { production?: boolean; origins?: string[] } = {},
) {
  const router = Router(),
    sessions = new Map<string, Trial>(),
    buckets = new Map<string, { start: number; count: number }>();
  const TTL = 2 * 60 * 60 * 1000;
  const cleanup = () => {
    const now = Date.now();
    for (const [token, s] of sessions)
      if (now - s.updated > TTL) sessions.delete(token);
    for (const [ip, b] of buckets)
      if (now - b.start > 60000) buckets.delete(ip);
  };
  router.use(json({ limit: "16kb" }));
  router.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    cleanup();
    const origin = req.headers.origin;
    let allowed = !options.production;
    if (origin) {
      try {
        const u = new URL(origin);
        allowed = options.origins?.length
          ? options.origins.includes(origin)
          : options.production
            ? u.protocol === "https:" && u.host === req.headers.host
            : ["localhost", "127.0.0.1"].includes(u.hostname);
      } catch {
        allowed = false;
      }
    } else if (options.production)
      allowed = req.headers["sec-fetch-site"] === "same-origin";
    if (!allowed) {
      res
        .status(403)
        .json({ code: "ORIGIN_REJECTED", message: "请从本站打开试玩。" });
      return;
    }
    const ip = req.ip ?? "unknown",
      now = Date.now(),
      b = buckets.get(ip) ?? { start: now, count: 0 };
    if (now - b.start > 60000) {
      b.start = now;
      b.count = 0;
    }
    b.count++;
    buckets.set(ip, b);
    if (b.count > 180) {
      res
        .status(429)
        .json({ code: "RATE_LIMIT", message: "操作太快，请稍后再试。" });
      return;
    }
    next();
  });
  const snapshot = (s: Trial): DemoSnapshot => ({
    viewer: s.state.turn,
    view: playerView(s.state, s.state.turn),
    log: structuredClone(s.log),
  });
  const identify = (req: Request) => {
    const token = req.headers.authorization?.match(
        /^Bearer ([A-Za-z0-9_-]{43})$/,
      )?.[1],
      s = token ? sessions.get(token) : undefined;
    if (!s) return null;
    s.updated = Date.now();
    return { token: token!, s };
  };
  router.post("/sessions", (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ code: "INVALID_REQUEST", message: "请选择有效的试玩场景。" });
      return;
    }
    if (sessions.size >= 100) {
      res
        .status(503)
        .json({ code: "CAPACITY", message: "试玩较多，请稍后再试。" });
      return;
    }
    const token = randomBytes(32).toString("base64url"),
      state = demoPosition(parsed.data.scenario, parsed.data.mode),
      s: Trial = {
        state,
        log: [
          {
            id: 0,
            actor: state.turn,
            message:
              parsed.data.scenario === "opening"
                ? "新的一局已准备好。"
                : "示范棋局已摆好，可以从高亮位置开始。",
          },
        ],
        updated: Date.now(),
        cache: new Map(),
      };
    sessions.set(token, s);
    res.status(201).json({ token, ...snapshot(s) });
  });
  router.get("/state", (req, res) => {
    const found = identify(req);
    if (!found) {
      res
        .status(401)
        .json({
          code: "DEMO_EXPIRED",
          message: "试玩记录已失效，请重新开一局。",
        });
      return;
    }
    res.json(snapshot(found.s));
  });
  router.delete("/session", (req, res) => {
    const found = identify(req);
    if (!found) {
      res
        .status(401)
        .json({ code: "DEMO_EXPIRED", message: "试玩记录已失效。" });
      return;
    }
    sessions.delete(found.token);
    res.status(204).end();
  });
  router.post("/action", (req, res) => {
    const found = identify(req);
    if (!found) {
      res
        .status(401)
        .json({
          code: "DEMO_EXPIRED",
          message: "试玩记录已失效，请重新开一局。",
        });
      return;
    }
    const parsed = moveSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ code: "INVALID_REQUEST", message: "操作格式不正确。" });
      return;
    }
    const { s } = found,
      { requestId, expectedRevision, action } = parsed.data,
      fingerprint = JSON.stringify(parsed.data),
      cached = s.cache.get(requestId);
    if (cached) {
      if (cached.fingerprint !== fingerprint) {
        res
          .status(409)
          .json({
            code: "REQUEST_ID_REUSED",
            message: "操作编号冲突，请重试。",
          });
        return;
      }
      res.json(cached.snapshot);
      return;
    }
    if (expectedRevision !== s.state.revision) {
      res
        .status(409)
        .json({ code: "STALE_STATE", message: "棋局已更新，请重试。" });
      return;
    }
    try {
      const before = s.state,
        actor = before.turn,
        next = applyAuthoritativeAction(before, actor, action);
      let message = "";
      if (action.type === "place") {
        const tile = before.players[actor].hand.find(
          (t) => t.id === action.tileId,
        )!;
        message = `${COLOR_NAME[actor]}将${UNIT_INFO[tile.type].name}放到${NODE_NAME[action.target]}。`;
      } else if (action.type === "draw")
        message = `${COLOR_NAME[actor]}抽取了 ${next.players[actor].hand.length - before.players[actor].hand.length} 枚士兵。`;
      else if (action.type === "skip")
        message = `${COLOR_NAME[actor]}放弃了本次${before.phase === "base" ? "城堡" : "士兵"}效果。`;
      else if (before.phase === "base") {
        const tile = top(before, action.target!)!;
        message = `${COLOR_NAME[actor]}从${NODE_NAME[action.target!]}拿回${UNIT_INFO[tile.type].name}。`;
      } else if (before.troopEffect?.kind === "remove-enemy") {
        const tile = top(before, action.target!)!;
        message = `${COLOR_NAME[actor]}弃掉${NODE_NAME[action.target!]}的${UNIT_INFO[tile.type].name}。`;
      } else if (before.troopEffect?.kind === "discard-random") {
        const tile = next.discard.at(-1)!;
        message = `${COLOR_NAME[actor]}突袭成功，对方弃置${UNIT_INFO[tile.type].name}。`;
      } else
        message = `${COLOR_NAME[actor]}发动技能，抽取 ${next.players[actor].hand.length - before.players[actor].hand.length} 枚士兵。`;
      const logs = [...s.log, { id: next.revision * 10, actor, message }];
      let i = 1;
      for (const region of BOARD.regions)
        if (!before.claims[region.id] && next.claims[region.id])
          logs.push({
            id: next.revision * 10 + i++,
            actor: next.claims[region.id]!,
            message: `${COLOR_NAME[next.claims[region.id]!]}控制${REGION_NAME[region.id]}，获得 ${region.medals} 枚奖章。`,
          });
      s.state = next;
      s.log = logs.slice(-40);
      const result = snapshot(s);
      s.cache.set(requestId, { fingerprint, snapshot: result });
      if (s.cache.size > 32) s.cache.delete(s.cache.keys().next().value!);
      res.json(result);
    } catch (error) {
      if (error instanceof RuleError) {
        res.status(422).json({ code: error.code, message: error.message });
        return;
      }
      res
        .status(500)
        .json({
          code: "DEMO_UNAVAILABLE",
          message: "试玩暂时无法处理，请稍后重试。",
        });
    }
  });
  router.use(
    (error: unknown, _req: Request, res: Response, _next: NextFunction) => {
      const tooLarge =
        typeof error === "object" &&
        error !== null &&
        "type" in error &&
        error.type === "entity.too.large";
      res
        .status(tooLarge ? 413 : 400)
        .json({
          code: "INVALID_REQUEST",
          message: tooLarge ? "请求内容过大。" : "请求格式不正确。",
        });
    },
  );
  return router;
}
