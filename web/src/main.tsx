import React, { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { io, type Socket } from "socket.io-client";
import {
  sessionSchema,
  ROOM_CODE,
  type Session,
  type Reply,
  type RoomView,
} from "../../shared/src/index";
import type { MatchSnapshot } from "../../shared/src/game-protocol";
import { DemoError } from "./game/demo-client";
import "./style.css";
import "./lobby-extra.css";
const TableGame = lazy(() => import("./game/TableGame"));
const KEY = "toy-battle.session.v1";
function saved(): Session | null {
  try {
    const p = sessionSchema.safeParse(
      JSON.parse(localStorage.getItem(KEY) || "null"),
    );
    return p.success ? p.data : null;
  } catch {
    return null;
  }
}
function App() {
  const identity = useRef<Session | null>(saved()),
    socket = useRef<Socket | null>(null),
    busy = useRef(false),
    roomRef = useRef<RoomView | null>(null),
    gameRef = useRef<MatchSnapshot | null>(null);
  const epoch=useRef(0), leaving=useRef(false);
  const [room, setRoom] = useState<RoomView | null>(null),
    [game, setGame] = useState<MatchSnapshot | null>(null),
    [online, setOnline] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const invite = location.pathname.match(/^\/room\/([A-Z2-9]{6})$/)?.[1] ?? "";
  const [nickname, setNickname] = useState(""),
    [code, setCode] = useState(invite),
    [mode, setMode] = useState<"create" | "join">(invite ? "join" : "create"),
    [rulesMode, setRulesMode] = useState<"normal" | "beginner">("normal");
  const [service, setService] = useState<{durable: boolean; offlineExpiryMinutes: number; uiPreview: boolean} | null>(null);
  useEffect(() => { void fetch('/api/info').then(r => r.ok ? r.json() : null).then(setService).catch(() => {}); }, []);
  function remember(value: Session | null) {
    identity.current = value;
    try {
      value
        ? localStorage.setItem(KEY, JSON.stringify(value))
        : localStorage.removeItem(KEY);
    } catch {
      setNotice("浏览器未允许保存身份，关闭页面后可能无法恢复。");
    }
  }
  function acceptRoom(value: RoomView | null) {
    if (
      value &&
      roomRef.current?.code === value.code &&
      value.version < roomRef.current.version
    )
      return;
    roomRef.current = value;
    setRoom(value);
  }
  function acceptGame(value: MatchSnapshot | null) {
    if (value && value.roomCode !== identity.current?.roomCode) return;
    if (
      value &&
      roomRef.current?.code === value.roomCode &&
      value.roomVersion < roomRef.current.version
    )
      return;
    const old = gameRef.current;
    if (
      value &&
      old?.roomCode === value.roomCode &&
      (value.roomVersion < old.roomVersion ||
        (value.matchId === old.matchId &&
          value.view.revision < old.view.revision))
    )
      return;
    gameRef.current = value;
    setGame(value);
  }
  async function command(value: Record<string, unknown>): Promise<Reply> {
    const generation=epoch.current;
    if (busy.current)
      throw new DemoError("BUSY", "正在处理上一个操作，请稍候。");
    if (!socket.current?.connected)
      throw new DemoError("DISCONNECTED", "连接已断开，正在重连。");
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const reply = (await socket.current
        .timeout(15000)
        .emitWithAck("room.command", {
          ...value,
          requestId: crypto.randomUUID(),
        })) as Reply;
      if (generation!==epoch.current) throw new DemoError('CANCELLED','已离开原房间。');
      if (!reply.ok) {
        if (value.type==='resume' && ['ROOM_NOT_FOUND','SESSION_EXPIRED'].includes(reply.code)) {
          remember(null);acceptRoom(null);acceptGame(null);history.replaceState(null,'','/');setMode('create');setCode('');
        }
        throw new DemoError(reply.code, reply.message);
      }
      if (reply.session) remember(reply.session);
      if (value.type === "leave") remember(null);
      acceptRoom(reply.room);
      if (reply.game !== undefined) acceptGame(reply.game);
      if (reply.room)
        history.replaceState(null, "", `/room/${reply.room.code}`);
      else history.replaceState(null, "", "/");
      return reply;
    } catch (e) {
      if (e instanceof DemoError) throw e;
      throw new DemoError(
        "TIMEOUT",
        "连接没有响应，请同步棋局后重试；身份已保留。",
      );
    } finally {
      if (generation===epoch.current) { busy.current = false;setPending(false); }
    }
  }
  async function leaveToHome() {
    if (leaving.current) return;
    leaving.current=true;epoch.current++;busy.current=true;
    const s=socket.current;
    remember(null);acceptGame(null);acceptRoom(null);
    history.replaceState(null,'','/');setMode('create');setCode('');setError('');setNotice('已离开房间，可以创建新对局。');setPending(true);
    try {
      if(s?.connected) await s.timeout(5000).emitWithAck('room.command',{type:'leave',requestId:crypto.randomUUID()});
    } catch { /* Local exit must work even if the server or peer is offline. */ }
    finally {
      s?.disconnect();leaving.current=false;busy.current=false;setPending(false);s?.connect();
    }
  }
  async function send(value: Record<string, unknown>) {
    try {
      await command(value);
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作暂时无法完成，请重试。");
    }
  }
  useEffect(() => {
    const s = io({ autoConnect: false });
    socket.current = s;
    s.on("connect", async () => {
      setOnline(true);
      setError("");
      // An interrupted command may still be waiting for its acknowledgement.
      while (busy.current && s.connected) await new Promise(r => setTimeout(r, 50));
      if (!s.connected || leaving.current) return;
      if (identity.current) {
        if ((roomRef.current || invite) && (!invite || identity.current.roomCode === invite))
          void send({ type: "resume", session: identity.current });
        else
          setNotice(
            "你可以创建新房间，也可以手动恢复尚未过期的上次房间。",
          );
      }
    });
    s.on("disconnect", () => setOnline(false));
    s.on("connect_error", () => setError("正在连接房间服务，请稍候。"));
    s.on("room.state", (r: RoomView) => {
      if (r?.code === identity.current?.roomCode) acceptRoom(r);
    });
    s.on("game.state", (g: MatchSnapshot | null) => acceptGame(g));
    s.on(
      "room.closed",
      ({ code, message }: { code: string; message: string }) => {
        if (code !== identity.current?.roomCode) return;
        remember(null);
        acceptRoom(null);
        acceptGame(null);
        history.replaceState(null, "", "/");
        setNotice(message);
      },
    );
    s.on("session.replaced", () => {
      s.disconnect();
      identity.current = null;
      acceptRoom(null);
      acceptGame(null);
      setError(
        "此座位已在另一个窗口恢复，请在那个窗口继续。若要在此恢复，请刷新页面。",
      );
    });
    s.connect();
    return () => {
      s.disconnect();
    };
  }, []);
  const me = room?.players.find((p) => p.id === identity.current?.playerId);
  const matched = (reply: Reply) => {
    if (!reply.ok || !reply.game)
      throw new DemoError("NO_MATCH", "尚未进入对局，请同步房间。");
    return reply.game;
  };
  if (game && room)
    return (
      <Suspense fallback={<main role="status">正在进入棋局…</main>}>
        <TableGame
          key={game.matchId}
          remote={{
            snapshot: game,
            connected: online,
            busy: pending,
            control:async(operation)=>{await command({type:'match-control',operation,matchId:gameRef.current!.matchId,expectedRevision:gameRef.current!.view.revision});},
            answer:async(accept)=>{const g=gameRef.current!;await command({type:'proposal-answer',matchId:g.matchId,expectedRevision:g.view.revision,proposalId:g.proposal?.id,accept});},
            action: async (action, revision) =>
              matched(
                await command({
                  type: "game-action",
                  matchId: game.matchId,
                  expectedRevision: revision,
                  action,
                }),
              ),
            refresh: async () => matched(await command({ type: "sync" })),
            rematch: async () => {
              await command({
                type: "rematch",
                expectedVersion: roomRef.current!.version,
              });
            },
            leave: leaveToHome,
          }}
        />
      </Suspense>
    );
  async function share() {
    try {
      await navigator.clipboard.writeText(
        `${location.origin}/room/${room!.code}`,
      );
      setNotice("邀请链接已复制，发给朋友即可。");
    } catch {
      setNotice(`邀请链接：${location.origin}/room/${room!.code}`);
    }
  }
  return (
    <main>
      <header>
        <a className="brand" href="/">
          TOY <span>BATTLE</span>
          <small>玩具大乱斗</small>
        </a>
        <span className={"connection " + (online ? "connected" : "")}>
          {online ? "服务已连接" : "正在连接…"}
        </span>
      </header>
      <div className="eyebrow">双人策略桌游 · 城堡远程联机</div>
      <a className="demo-entry" href="/demo">
        <span>城堡场地 · 可体验选兵、放置与技能</span>
        <strong>进入同机试玩</strong>
      </a>
      <section className="layout">
        <div className="scene">
          <div className="scene-copy">
            <p className="edition">THE LITTLE BATTLE, BIG ADVENTURE</p>
            <h1>
              小小玩具，
              <br />
              <em>大大较量。</em>
            </h1>
            <p>叫上你的朋友，在玩具世界里碰个面。</p>
          </div>
          <img
            className="board"
            src="/assets/castle.webp"
            alt="城堡战场地图预览"
          />
          <img
            className="hero robot"
            src="/assets/robot.webp"
            alt="蓝色机器人玩具"
          />
          <img
            className="hero bones"
            src="/assets/bones.webp"
            alt="红色骷髅玩具"
          />
          <div className="map-label">
            <span>01 / CASTLE FIELD</span>
            <strong>城堡战场</strong>
            <small>城堡场地 · 邀请朋友实时对战</small>
          </div>
        </div>
        <aside className="panel">
          <div className="panel-top">
            <span className="tag">FRIENDS AT THE TABLE</span>
            <h2>{room ? "你的玩具小队" : "朋友就位，好戏开场"}</h2>
            <p>
              {room
                ? `房间 ${room.code} · 城堡战场`
                : "创建私人房间，或输入朋友的房间码。"}
            </p>
          </div>
          {error && (
            <div role="alert" className="alert">
              {error}
            </div>
          )}
          {notice && (
            <div role="status" className="notice">
              {notice}
            </div>
          )}
          {room ? (
            <>
              <div className="seats">
                {(["red", "blue"] as const).map((color) => {
                  const p = room.players.find((p) => p.color === color);
                  return (
                    <div className={"seat " + color} key={color}>
                      <img src={`/assets/${color}.webp`} alt="" />
                      <div>
                        <strong>{p?.nickname || "等待朋友入座"}</strong>
                        <small>
                          {p
                            ? `${p.id === room.hostId ? "房主 · " : ""}${p.id === me?.id ? "你 · " : ""}${p.online ? "在线" : "离线"}`
                            : "分享链接邀请第二位玩家"}
                        </small>
                      </div>
                      <span>
                        {p ? (p.ready ? "已准备" : "未准备") : "空位"}
                      </span>
                    </div>
                  );
                })}
              </div>
              <button className="secondary" onClick={share}>
                复制邀请链接
              </button>
              <button
                disabled={!online || pending || !me}
                onClick={() =>
                  send({
                    type: "ready",
                    ready: !me?.ready,
                    expectedVersion: room.version,
                  })
                }
              >
                {pending ? "正在同步…" : me?.ready ? "取消准备" : "我准备好了"}
              </button>
              {me?.id === room.hostId && (
                <button
                  className="start-room"
                  disabled={
                    !online ||
                    pending ||
                    !room.allReady ||
                    room.phase !== "waiting"
                  }
                  onClick={() =>
                    send({ type: "start", expectedVersion: room.version })
                  }
                >
                  开始对局
                </button>
              )}
              <p className="room-status">
                {room.mode === "normal"
                  ? "正常模式 · 开启城堡效果"
                  : "新手模式 · 关闭城堡效果"}
              </p>
              <p className="room-status" role="status">
                {room.allReady
                  ? "双方准备就绪，等待房主开始对局。"
                  : "等待双方在线并准备。"}
              </p>
              <button
                className="text-button"
                disabled={leaving.current}
                onClick={leaveToHome}
              >
                离开房间
              </button>
            </>
          ) : (
            <>
              <div className="tabs">
                <button
                  className={mode === "create" ? "active" : ""}
                  onClick={() => setMode("create")}
                >
                  创建房间
                </button>
                <button
                  className={mode === "join" ? "active" : ""}
                  onClick={() => setMode("join")}
                >
                  加入房间
                </button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  send(
                    mode === "create"
                      ? { type: "create", nickname, mode: rulesMode }
                      : { type: "join", nickname, code },
                  );
                }}
              >
                <label htmlFor="nickname">你的昵称</label>
                <input
                  id="nickname"
                  autoComplete="nickname"
                  maxLength={16}
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  placeholder="大家怎么称呼你？"
                  required
                />
                {mode === "join" && (
                  <>
                    <label htmlFor="room-code">6 位房间码</label>
                    <input
                      id="room-code"
                      className="code-input"
                      value={code}
                      maxLength={6}
                      onChange={(e) => setCode(e.target.value.toUpperCase())}
                      placeholder="例如 AB3D7K"
                      required
                      pattern="[A-HJ-NP-Z2-9]{6}"
                    />
                  </>
                )}
                {mode === "create" && (
                  <>
                    <label htmlFor="rules-mode">对局模式</label>
                    <select
                      id="rules-mode"
                      className="room-mode-select"
                      value={rulesMode}
                      onChange={(e) =>
                        setRulesMode(e.target.value as "normal" | "beginner")
                      }
                    >
                      <option value="normal">正常模式 · 开启城堡效果</option>
                      <option value="beginner">新手模式 · 关闭城堡效果</option>
                    </select>
                  </>
                )}
                <button
                  disabled={
                    pending ||
                    !online ||
                    !nickname.trim() ||
                    (mode === "join" && !ROOM_CODE.test(code))
                  }
                >
                  {pending
                    ? "正在同步…"
                    : mode === "create"
                      ? "创建我的房间"
                      : "加入朋友的房间"}
                </button>
              </form>
              {identity.current && (
                <div className="recovery">
                  <button
                    className="text-button"
                    disabled={pending || !online}
                    onClick={() =>
                      send({ type: "resume", session: identity.current })
                    }
                  >
                    恢复上次房间
                  </button>
                  <button
                    className="text-button"
                    onClick={() => {
                      remember(null);
                      setNotice("本机保存的身份已清除，可以重新加入。");
                    }}
                  >
                    清除本机身份
                  </button>
                </div>
              )}
              <div className="features">
                <span>♟ 两位玩家</span>
                <span>↗ 链接邀请</span>
                <span>↻ 断线重连</span>
              </div>
            </>
          )}
          <div className="preview-note">
            <strong>邀请 → 加入 → 双方准备 → 房主开始</strong>
            <p>
              {service?.durable
                ? `短暂断线可恢复。双方离线${service.offlineExpiryMinutes}分钟后房间过期；返回大厅可直接开新房间，也可手动恢复旧房间。`
                : '当前暂用临时存储，服务重启会清空房间与对局；断线重连可继续当前棋局。'}
            </p>
          </div>
        </aside>
      </section>
      <footer>
        TOY BATTLE <span>把朋友叫到同一张桌子前。</span>
        <span>CASTLE FIELD / ONLINE</span>
      </footer>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(
  /^\/demo\/?$/.test(location.pathname) ? (
    <Suspense fallback={<main role="status">正在准备棋桌…</main>}>
      <TableGame />
    </Suspense>
  ) : (
    <App />
  ),
);
