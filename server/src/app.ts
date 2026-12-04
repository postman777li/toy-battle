import express from "express";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { Server } from "socket.io";
import { commandSchema, type Reply } from "../../shared/src/index.js";
import { RoomError, RoomService, type RoomServiceOptions } from "./rooms.js";
import { MemoryRoomStore, type RoomStore } from "./store.js";
import { createDemoRouter } from "./table-demo.js";
export interface AppOptions {
  store?: RoomStore;
  origins?: string[];
  production?: boolean;
  uiPreview?: boolean;
  roomOptions?: RoomServiceOptions;
  commandLimit?: number;
}
export async function createApplication(options: AppOptions = {}) {
  const uiPreview = options.uiPreview ?? !options.production;
  const store = options.store ?? new MemoryRoomStore();
  const rooms = new RoomService(store, options.roomOptions);
  await rooms.initialize();
  const app = express();
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    res.setHeader("X-Frame-Options", "DENY");
    if (options.production)
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data:; connect-src 'self' wss:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-ancestors 'none'",
      );
    next();
  });
  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "toy-battle", version: "0.8.0" });
  });
  app.get("/ready", async (_req, res) => {
    const ready = await store.check();
    res.status(ready ? 200 : 503).json({
      status: ready ? "ready" : "unavailable",
      storage: store.durable ? "postgres" : "memory-preview",
      durable: store.durable,
      stage: store.durable ? "castle-online" : "multiplayer-preview",
    });
  });
  app.get("/api/info", (_req, res) => {
    res.json({
      stage: store.durable ? "castle-online" : "multiplayer-preview",
      durable: store.durable,
      version: "0.8.0",
      offlineExpiryHours: (options.roomOptions?.idleTtlMs ?? 5 * 60000) / 3600000,
      offlineExpiryMinutes: (options.roomOptions?.idleTtlMs ?? 5 * 60000) / 60000,
      uiPreview,
    });
  });
  if (uiPreview) app.use("/api/demo", createDemoRouter(options));
  const staticRoot = resolve(
    fileURLToPath(new URL("../../", import.meta.url)),
    "web/dist",
  );
  if (existsSync(resolve(staticRoot, "index.html"))) {
    app.use(
      express.static(staticRoot, {
        maxAge: "1h",
        setHeaders(res, p) {
          if (p.endsWith("index.html"))
            res.setHeader("Cache-Control", "no-cache");
        },
      }),
    );
    app.get(["/", "/room/:code", "/demo"], (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(resolve(staticRoot, "index.html"));
    });
  }
  const server = createServer(app);
  const io = new Server(server, {
    maxHttpBufferSize: 16384,
    pingInterval: 20000,
    pingTimeout: 15000,
    serveClient: false,
    allowRequest(req, done) {
      const origin = req.headers.origin;
      const allowed = !origin
        ? !options.production || req.headers["sec-fetch-site"] === "same-origin"
        : options.origins?.length
          ? options.origins.includes(origin)
          : (() => {
              try {
                const u = new URL(origin);
                return options.production
                  ? u.protocol === "https:" && u.host === req.headers.host
                  : ["localhost", "127.0.0.1"].includes(u.hostname);
              } catch {
                return false;
              }
            })();
      done(null, allowed);
    },
  });
  rooms.onChange = (code) => {
    const view = rooms.publicRoom(code);
    if (!view) {
      io.to(code).emit("room.closed", {
        code,
        message: "房间已结束，请重新创建或接受邀请。",
      });
      io.in(code).socketsLeave(code);
      return;
    }
    io.to(code).emit("room.state", view);
    // A room broadcast must never contain a player's private match view.
    for (const socket of io.sockets.sockets.values())
      if (rooms.roomCode(socket.id) === code)
        socket.emit("game.state", rooms.gameForSocket(socket.id));
  };
  rooms.onReplace = (id) => {
    const socket = io.sockets.sockets.get(id);
    if (socket) {
      socket.emit("session.replaced");
      socket.disconnect(true);
    }
  };
  io.on("connection", (socket) => {
    const cache = new Map<string, { fingerprint: string; reply: Reply }>();
    let tail: Promise<unknown> = Promise.resolve();
    let windowStart = Date.now(),
      messages = 0;
    socket.on(
      "room.command",
      (raw: unknown, callback?: (reply: Reply) => void) => {
        if (typeof callback !== "function") return;
        if (Date.now() - windowStart > 10000) {
          windowStart = Date.now();
          messages = 0;
        }
        if (++messages > (options.commandLimit ?? 60)) {
          callback({
            ok: false,
            code: "RATE_LIMIT",
            message: "操作太快，请稍后再试。",
          });
          return;
        }
        tail = tail
          .then(async () => {
            const parsed = commandSchema.safeParse(raw);
            if (!parsed.success) {
              callback({
                ok: false,
                code: "INVALID_REQUEST",
                message: "请求格式不正确，请刷新后重试。",
              });
              return;
            }
            const cmd = parsed.data,
              fingerprint = JSON.stringify(cmd),
              previous = cache.get(cmd.requestId);
            if (previous) {
              callback(
                previous.fingerprint === fingerprint
                  ? previous.reply
                  : {
                      ok: false,
                      code: "REQUEST_ID_REUSED",
                      message: "请求编号冲突，请重试。",
                    },
              );
              return;
            }
            let reply: Reply;
            try {
              if (!socket.connected) return;
              reply = await rooms.execute(socket.id, cmd);
              if (reply.ok) {
                if (reply.session) await socket.join(reply.session.roomCode);
                if (cmd.type === "leave") {
                  for (const code of [...socket.rooms])
                    if (code !== socket.id) await socket.leave(code);
                }
              }
            } catch (error) {
              if (!(error instanceof RoomError)) console.error(JSON.stringify({event:"room_storage_failed", command:cmd.type}));
              reply =
                error instanceof RoomError
                  ? { ok: false, code: error.code, message: error.message }
                  : {
                      ok: false,
                      code: "STORE_UNAVAILABLE",
                      message: "房间暂时无法保存，请稍后重试。",
                    };
            }
            if (reply.ok) cache.set(cmd.requestId, { fingerprint, reply });
            if (cache.size > 64) cache.delete(cache.keys().next().value!);
            callback(reply);
            if (!reply.ok) {
              const code = rooms.roomCode(socket.id);
              if (code) {
                socket.emit("room.state", rooms.publicRoom(code));
                socket.emit("game.state", rooms.gameForSocket(socket.id));
              }
            }
          })
          .catch(() => {
            console.error(
              JSON.stringify({ event: "command_processing_failed" }),
            );
          });
      },
    );
    socket.on("disconnect", () => {
      // Run after all accepted commands on this socket to avoid ghost online members.
      tail = tail
        .then(() => rooms.disconnect(socket.id))
        .catch(() => {
          console.error(
            JSON.stringify({ event: "disconnect_processing_failed" }),
          );
        });
    });
  });
  const cleanupTimer = setInterval(() => {
    void rooms.pruneExpired().catch(() => console.error(JSON.stringify({event:"room_cleanup_failed"})));
  }, 15000);
  cleanupTimer.unref();
  const close = async () => {
    clearInterval(cleanupTimer);
    await new Promise<void>((resolve) => io.close(() => resolve()));
    await rooms.idle();
    await store.close();
  };
  return { app, server, io, rooms, store, close };
}
