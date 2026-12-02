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
    busy = useRef(false);
  const [room, setRoom] = useState<RoomView | null>(null),
    [online, setOnline] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [nickname, setNickname] = useState(""),
    [code, setCode] = useState(
      location.pathname.match(/^\/room\/([A-Z2-9]{6})$/)?.[1] || "",
    ),
    [mode, setMode] = useState<"create" | "join">(
      location.pathname.startsWith("/room/") ? "join" : "create",
    );
  function remember(s: Session | null) {
    identity.current = s;
    try {
      s
        ? localStorage.setItem(KEY, JSON.stringify(s))
        : localStorage.removeItem(KEY);
    } catch {
      setNotice("浏览器未允许保存身份，关闭页面后可能无法恢复。");
    }
  }
  async function send(command: Record<string, unknown>) {
    if (busy.current || !socket.current?.connected) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const reply = (await socket.current
        .timeout(10000)
        .emitWithAck("room.command", {
          ...command,
          requestId: crypto.randomUUID(),
        })) as Reply;
      if (!reply.ok) {
        setError(reply.message);
        return;
      }
      if (reply.session) remember(reply.session);
      if (command.type === "leave") remember(null);
      setRoom(reply.room);
      if (reply.room)
        history.replaceState(null, "", `/room/${reply.room.code}`);
      else history.replaceState(null, "", "/");
    } catch {
      setError("连接暂时没有响应。请重连后再试；已保存的身份会保留。");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  useEffect(() => {
    const s = io({ autoConnect: false });
    socket.current = s;
    s.on("connect", () => {
      setOnline(true);
      if (identity.current)
        void send({ type: "resume", session: identity.current });
    });
    s.on("disconnect", () => setOnline(false));
    s.on("connect_error", () => setError("正在连接房间服务，请稍候。"));
    s.on("room.state", (r: RoomView) => {
      if (r?.code === identity.current?.roomCode) setRoom(r);
    });
    s.on("session.replaced", () => {
      s.disconnect();
      setError(
        "此身份已在另一个窗口恢复。请在那个窗口继续，或清除本机身份后重新加入。",
      );
    });
    s.connect();
    return () => {
      s.disconnect();
    };
  }, []);
  const me = room?.players.find((p) => p.id === identity.current?.playerId);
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
      <div className="eyebrow">双人策略桌游 · 房间预览版</div>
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
            <small>高清原版地图 · 对战功能将在下一步开放</small>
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
                复制邀请链接 <span>↗</span>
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
              <p className="room-status" role="status">
                {room.allReady
                  ? "双方准备就绪！远程对局将在下一步接通。"
                  : "等待双方在线并准备。"}
              </p>
              <button
                className="text-button"
                disabled={pending || !online}
                onClick={() =>
                  send({ type: "leave", expectedVersion: room.version })
                }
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
                      ? { type: "create", nickname }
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
                      ? "创建我的房间 →"
                      : "加入朋友的房间 →"}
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
            <strong>当前开放：房间邀请与准备</strong>
            <p>
              此为联机技术预览，暂不可进行对战。预览房间在服务重启后清空，请重新创建。
            </p>
          </div>
        </aside>
      </section>
      <footer>
        TOY BATTLE <span>把朋友叫到同一张桌子前。</span>
        <span>STEP 03 / ROOM PREVIEW</span>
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
