import { useEffect, useRef, useState } from "react";
import type { Action, Color, Tile } from "../../../engine/src";
import type {
  DemoScenario,
  DemoSnapshot,
} from "../../../shared/src/demo-protocol";
import {
  COLOR_NAME,
  EFFECT_INFO,
  NODE_NAME,
  REGION_NAME,
  RESULT_NAME,
  UNIT_INFO,
} from "../../../shared/src/game-copy";
import board from "../../../maps/castle-field.json";
import { Board, Piece } from "./Board";
import { Dialog } from "./Dialog";
import { DemoError, demoClient } from "./demo-client";
import type { RemoteTable } from "../../../shared/src/game-protocol";
import "./game.css";

const KEY = "toy-battle.table-demo.v1";
type Modal = "rules" | "units" | "discard" | "regions" | null;
function stored() {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}
function save(token: string | null) {
  try {
    if (token) sessionStorage.setItem(KEY, token);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* Trial can continue without refresh recovery. */
  }
}
export default function TableGame({ remote }: { remote?: RemoteTable } = {}) {
  const [snapshot, setSnapshot] = useState<DemoSnapshot | null>(null),
    [loading, setLoading] = useState(true),
    [pending, setPending] = useState(false),
    [setup, setSetup] = useState(false),
    [handoff, setHandoff] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [scenario, setScenario] = useState<DemoScenario>("battle"),
    [mode, setMode] = useState<"normal" | "beginner">("normal"),
    [selected, setSelected] = useState<string | null>(null),
    [draft, setDraft] = useState<Action | null>(null),
    [inspect, setInspect] = useState(false),
    [inspectNode, setInspectNode] = useState<string | null>(null),
    [modal, setModal] = useState<Modal>(null),
    [flipped, setFlipped] = useState(remote?.snapshot.viewer === "red"),
    [zoomed, setZoomed] = useState(false);
  const [resultOpen, setResultOpen] = useState(false);
  const token = useRef<string | null>(null),
    busy = useRef(false),
    current = useRef<DemoSnapshot | null>(null);
  const accept = (next: DemoSnapshot, curtain = false) => {
    if (current.current && next.view.revision < current.current.view.revision)
      return;
    if (next.view.result && current.current?.view.phase !== "finished")
      setResultOpen(true);
    current.current = next;
    setSnapshot(next);
    setMode(next.view.mode);
    setSelected(null);
    setDraft(null);
    setInspectNode(null);
    if (curtain && next.view.phase !== "finished") setHandoff(true);
  };
  useEffect(() => {
    if (remote) {
      setLoading(false);
      return;
    }
    let active = true;
    const previous = stored();
    if (!previous) {
      setSetup(true);
      setLoading(false);
      return;
    }
    token.current = previous;
    demoClient
      .state(previous)
      .then((next) => {
        if (active) accept(next, true);
      })
      .catch((error) => {
        if (active) {
          setSetup(true);
          if (error instanceof DemoError && error.code === "DEMO_EXPIRED") {
            save(null);
            token.current = null;
            setNotice("上次试玩已结束，可以重新摆一局。");
          } else {
            setError(
              "暂时无法恢复试玩。身份已保留，可以重试恢复，或重新摆一局。",
            );
          }
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (remote) accept(remote.snapshot);
  }, [remote?.snapshot]);
  const remoteBlocked = Boolean(
    remote && (!remote.connected || remote.busy || remote.snapshot.paused || remote.snapshot.proposal),
  );
  const [exitOpen, setExitOpen] = useState(false);
  const [resignOpen,setResignOpen]=useState(false);
  async function matchControl(operation:'request-undo'|'offer-draw'|'resign'|'cancel-proposal'|boolean) {
    if (!remote || busy.current) return;
    busy.current=true;setPending(true);setError('');
    try { if(typeof operation==='boolean')await remote.answer(operation);else await remote.control(operation);setResignOpen(false); }
    catch(e){setError(e instanceof Error?e.message:'操作失败，请重试。');}
    finally{busy.current=false;setPending(false);}
  }
  const rematchRequested = Boolean(
    remote?.snapshot.players.find((p) => p.color === remote.snapshot.viewer)
      ?.ready,
  );
  async function nextRound() {
    if (!remote) {
      setSetup(true);
      return;
    }
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setResultOpen(false);
    try {
      await remote.rematch();
    } catch (e) {
      setError(e instanceof Error ? e.message : "暂时无法重开，请重试。");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function leaveRoom() {
    if (!remote) return;
    busy.current = true;
    setPending(true);
    try {
      await remote.leave();
    } catch (e) {
      setError(e instanceof Error ? e.message : "暂时无法退出，请重试。");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function recover() {
    if (busy.current || (!remote && !token.current)) return;
    busy.current = true;
    setPending(true);
    try {
      accept(
        remote
          ? await remote.refresh()
          : await demoClient.state(token.current!),
        !remote,
      );
      setSetup(false);
      setError("");
    } catch (error) {
      setError(
        error instanceof DemoError ? error.message : "连接没有响应，请重试。",
      );
      if (error instanceof DemoError && error.code === "DEMO_EXPIRED") {
        save(null);
        token.current = null;
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function start() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError("");
    try {
      const next = await demoClient.create(scenario, mode),
        old = token.current;
      token.current = next.token;
      save(next.token);
      current.current = null;
      accept(next);
      setSetup(false);
      setHandoff(false);
      setResultOpen(false);
      setInspect(false);
      setNotice("");
      if (old) void demoClient.remove(old).catch(() => {});
    } catch (e) {
      setError(e instanceof DemoError ? e.message : "暂时无法开始，请重试。");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function perform(action: Action) {
    if (
      busy.current ||
      remoteBlocked ||
      !current.current ||
      (!remote && !token.current)
    )
      return;
    const before = current.current;
    if (before.viewer !== before.view.turn) return;
    busy.current = true;
    setPending(true);
    setError("");
    setNotice("");
    try {
      const next = remote
        ? await remote.action(action, before.view.revision)
        : await demoClient.action(token.current!, before.view.revision, action);
      accept(next, !remote && next.viewer !== before.viewer);
    } catch (e) {
      setError(e instanceof DemoError ? e.message : "连接没有响应，请重试。");
      if (!(e instanceof DemoError) || e.code === "STALE_STATE") {
        try {
          const next = remote
            ? await remote.refresh()
            : await demoClient.state(token.current!);
          accept(next, !remote && next.viewer !== before.viewer);
          setNotice("已同步最新棋局，请继续操作。");
        } catch {
          /* Keep the last confirmed board. */
        }
      }
      if (e instanceof DemoError && e.code === "DEMO_EXPIRED") {
        save(null);
        token.current = null;
        setSetup(true);
      }
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  const view = snapshot?.view,
    viewer = snapshot?.viewer ?? "red",
    enemy: Color = viewer === "red" ? "blue" : "red",
    me = view?.players[viewer],
    opponent = view?.players[enemy],
    hand = me?.hand ?? [],
    chosen = hand.find((t) => t.id === selected),
    effect = view?.legal.effect,
    targets = effect?.targets.length
      ? effect.targets
      : selected
        ? (view?.legal.placements.find((p) => p.tileId === selected)?.targets ??
          [])
        : [];
  const myTurn = Boolean(view && view.turn === viewer);
  const stageTitle = view?.result
    ? (view.result.winner ? `${COLOR_NAME[view.result.winner]}获胜` : '双方和棋')
    : view && !myTurn
      ? `等待${COLOR_NAME[view.turn]}行动`
      : effect
        ? EFFECT_INFO[effect.kind].title
        : `${COLOR_NAME[viewer]}行动`;
  const stageDescription = view?.result
    ? RESULT_NAME[view.result.reason]
    : view && !myTurn
      ? "对方正在行动。你可以查看棋盘叠层、地区与士兵图鉴。"
      : effect
        ? EFFECT_INFO[effect.kind].description
        : chosen
          ? UNIT_INFO[chosen.type].description
          : "选择一枚手牌，点击高亮位置；也可以从供应堆抽取士兵。";
  function chooseTile(tile: Tile) {
    if (!myTurn || remoteBlocked) return;
    setSelected(selected === tile.id ? null : tile.id);
    setDraft(null);
    setInspect(false);
    setError("");
    setNotice("");
  }
  function chooseNode(id: string) {
    if (pending) return;
    if (
      remoteBlocked ||
      !myTurn ||
      inspect ||
      (!chosen && !effect?.targets.length)
    ) {
      setInspectNode(id);
      return;
    }
    if (!targets.includes(id)) {
      setNotice(
        "这个位置当前不可选，请点击金色高亮位置；查看叠层可使用“查看棋盘”。",
      );
      return;
    }
    setDraft(
      effect?.targets.length
        ? { type: "resolve", target: id }
        : { type: "place", tileId: selected!, target: id },
    );
    setNotice("");
  }
  const draftText =
    draft && "target" in draft
      ? draft.type === "place"
        ? `将${chosen ? UNIT_INFO[chosen.type].name : "士兵"}放到${NODE_NAME[draft.target!]}`
        : `${effect?.kind === "return-own" ? "拿回" : "弃置"}${NODE_NAME[draft.target!]}的顶层士兵`
      : "";
  function actions(mobile = false) {
    return (
      <div
        className={`action-buttons ${mobile ? "mobile-actions" : "desktop-actions"}`}
      >
        {view && !myTurn && view.phase !== "finished" ? (
          <button className="quiet-button" disabled>
            等待对方行动
          </button>
        ) : draft ? (
          <>
            <button
              className="gold-button"
              disabled={pending || remoteBlocked}
              onClick={() => perform(draft)}
            >
              {pending
                ? "正在确认…"
                : draft.type === "place"
                  ? "确认放置"
                  : "确认效果"}
            </button>
            <button
              className="quiet-button"
              disabled={pending || remoteBlocked}
              onClick={() => setDraft(null)}
            >
              取消选择
            </button>
          </>
        ) : effect ? (
          <>
            {effect.canResolve && !effect.targets.length && (
              <button
                className="gold-button"
                disabled={pending || remoteBlocked}
                onClick={() => perform({ type: "resolve" })}
              >
                发动效果
              </button>
            )}
            <button
              className="quiet-button"
              disabled={pending || remoteBlocked}
              onClick={() => perform({ type: "skip" })}
            >
              放弃本次效果
            </button>
          </>
        ) : view?.phase !== "finished" ? (
          <button
            className="gold-button"
            disabled={pending || remoteBlocked || !view?.legal.draw}
            onClick={() => perform({ type: "draw" })}
          >
            抽取士兵{" "}
            <span>
              +{Math.min(2, me?.supplyCount ?? 0, 8 - (me?.handCount ?? 0))}
            </span>
          </button>
        ) : (
          <button
            className="gold-button"
            disabled={pending || remoteBlocked || rematchRequested}
            onClick={nextRound}
          >
            {rematchRequested ? "已申请，等待对方" : "再来一局"}
          </button>
        )}
      </div>
    );
  }
  const header = (
    <header className="table-header">
      <a className="table-brand" href="/">
        TOY <span>BATTLE</span>
        <small>玩具大乱斗</small>
      </a>
      <span className="trial-label">
        {remote ? "远程双人对局" : "同机试玩"}
        <span>{remote ? `房间 ${remote.snapshot.roomCode}` : "独立试玩"}</span>
      </span>
      <nav aria-label="对局工具">
        <button className="quiet-button" onClick={() => setModal("rules")}>
          规则
        </button>
        {!remote && view && !handoff && (
          <button
            className="quiet-button"
            disabled={pending || remoteBlocked}
            onClick={() => setSetup(true)}
          >
            新的一局
          </button>
        )}
        {remote ? (
          <button
            className="quiet-button"
            onClick={() => setExitOpen(true)}
          >
            离开房间
          </button>
        ) : (
          <a className="exit-link" href="/">
            返回大厅
          </a>
        )}
      </nav>
    </header>
  );
  const setupContent = (
    <>
      <p className="dialog-intro">
        这次由同一台设备轮流操作红蓝双方，体验真实规则与对局界面。邀请朋友远程对战将在下一步接通。
      </p>
      <fieldset className="scenario-options">
        <legend>从哪里开始</legend>
        {(
          [
            {
              id: "battle",
              name: "连锁示范",
              desc: "已摆好士兵，体验覆盖、技能和城堡返还。",
            },
            {
              id: "opening",
              name: "随机新局",
              desc: "随机洗牌，从空棋盘开始一整局。",
            },
            {
              id: "endgame",
              name: "收官示范",
              desc: "体验进攻总部与结果页面。",
            },
          ] as const
        ).map((s) => (
          <label key={s.id} className={scenario === s.id ? "checked" : ""}>
            <input
              type="radio"
              name="scenario"
              value={s.id}
              checked={scenario === s.id}
              onChange={() => setScenario(s.id)}
            />
            <span>
              <strong>{s.name}</strong>
              <small>{s.desc}</small>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="mode-options">
        <legend>城堡效果</legend>
        <label>
          <input
            type="radio"
            name="mode"
            checked={mode === "normal"}
            onChange={() => setMode("normal")}
          />
          正常模式
        </label>
        <label>
          <input
            type="radio"
            name="mode"
            checked={mode === "beginner"}
            onChange={() => setMode("beginner")}
          />
          新手模式（关闭城堡效果）
        </label>
      </fieldset>
      {error && (
        <p className="game-error" role="alert">
          {error}
        </p>
      )}
      {token.current && !view && (
        <button
          className="gold-button setup-start"
          disabled={pending || remoteBlocked}
          onClick={recover}
        >
          重试恢复上次试玩
        </button>
      )}
      <button
        className="gold-button setup-start"
        disabled={pending || remoteBlocked}
        onClick={start}
      >
        {pending ? "正在摆好棋盘…" : "摆好棋盘"}
      </button>
    </>
  );
  return (
    <main className={`table-app ${remote ? "remote-table" : ""}`}>
      {header}
      {remote && (
        <section className="match-controls" aria-label="房间计分与对局操作">
          <strong>房间比分：红方 {remote.snapshot.score.red} : {remote.snapshot.score.blue} 蓝方</strong>
          <small>已完成 {remote.snapshot.score.games} 局 · 和棋 {remote.snapshot.score.draws} 局 · 胜1分 / 和0.5分</small>
          {!view?.result && <div>
            <button disabled={pending || remoteBlocked || !remote.snapshot.canUndo} onClick={()=>void matchControl('request-undo')}>申请悔棋</button>
            <button disabled={pending || remoteBlocked} onClick={()=>void matchControl('offer-draw')}>申请和棋</button>
            <button disabled={pending || remote.busy || !remote.connected} onClick={()=>setResignOpen(true)}>认输</button>
          </div>}
          <small>悔棋撤回最近一整回合（含技能），需对方同意；对方行动后不可撤回。</small>
          {remote.snapshot.proposal && <div className="match-proposal" role="alert">
            <strong>{remote.snapshot.proposal.from===remote.snapshot.viewer?'你已申请':'对方申请'}{remote.snapshot.proposal.kind==='undo'?'悔棋':'和棋'}，等待处理。</strong>
            {remote.snapshot.proposal.from===remote.snapshot.viewer
              ? <button disabled={pending || remote.busy || !remote.connected} onClick={()=>void matchControl('cancel-proposal')}>取消申请</button>
              : <><button disabled={pending || remote.busy || !remote.connected || remote.snapshot.paused} onClick={()=>void matchControl(true)}>同意</button><button disabled={pending || remote.busy || !remote.connected || remote.snapshot.paused} onClick={()=>void matchControl(false)}>拒绝</button></>}
          </div>}
        </section>
      )}
      {remote && (
        <div className="remote-status" role="status">
          <span>
            {!remote.connected
              ? "连接断开，正在重连…"
              : remote.snapshot.paused
                ? "对方离线，棋局暂停，等待重连。"
                : view?.phase === "finished" && rematchRequested
                  ? "已申请再来一局，等待朋友同意。"
                  : `你是${COLOR_NAME[remote.snapshot.viewer]} · 双方实时同步`}
          </span>
          {!remote.snapshot.durable && (
            <small>临时测试：服务重启会清空对局</small>
          )}
        </div>
      )}
      {loading ? (
        <div className="table-loading" role="status">
          正在准备棋桌…
        </div>
      ) : !view ? (
        <section className="table-welcome">
          <div>
            <p className="table-kicker">城堡场地 · 双人策略桌游</p>
            <h1>
              让玩具，
              <br />
              <em>走上战场。</em>
            </h1>
            <p>连成道路，夺下领地。率先拿到 7 枚奖章，或攻入对方总部。</p>
            <img src="/assets/robot.webp" alt="发条机器人玩具" />
          </div>
          <div className="setup-card">
            <h2>来一局城堡试玩</h2>
            {notice && <p role="status">{notice}</p>}
            {setupContent}
          </div>
        </section>
      ) : handoff ? (
        <section className="handoff-screen">
          <div className={`hand-card-back ${viewer}`} aria-hidden="true">
            ★
          </div>
          <h1>请交给{COLOR_NAME[viewer]}</h1>
          <p>下一方确认后才展示手牌。</p>
          <button
            className="gold-button"
            autoFocus
            onClick={() => setHandoff(false)}
          >
            查看{COLOR_NAME[viewer]}手牌
          </button>
          <a href="/">返回大厅</a>
        </section>
      ) : (
        <>
          <div className="game-stage">
            <aside className="score-sidebar">
              <div className="battle-title">
                <span className="table-kicker">CASTLE FIELD</span>
                <h1>城堡场地</h1>
                <p>
                  {view.mode === "normal"
                    ? "城堡效果开启"
                    : "新手模式 · 城堡效果关闭"}
                </p>
              </div>
              <div className="score-cards">
                {(["red", "blue"] as const).map((color) => (
                  <section
                    className={`score-card ${color} ${view.turn === color && view.phase !== "finished" ? "active" : ""}`}
                    key={color}
                  >
                    <div className="score-heading">
                      <span className="color-flag" />
                      <h2>
                        {COLOR_NAME[color]}
                        <small>
                          {remote
                            ? `${remote.snapshot.players.find((p) => p.color === color)?.nickname ?? COLOR_NAME[color]}${viewer === color ? " · 你" : ""}`
                            : viewer === color
                              ? "当前操作方"
                              : "另一方"}
                        </small>
                      </h2>
                      <strong className="medal-total">
                        {view.players[color].medals}
                        <small>/ 7</small>
                      </strong>
                    </div>
                    <div
                      className="medal-track"
                      aria-label={`${COLOR_NAME[color]} ${view.players[color].medals}枚奖章`}
                    >
                      {Array.from({ length: 7 }, (_, i) => (
                        <span
                          key={i}
                          className={
                            i < view.players[color].medals ? "earned" : ""
                          }
                          aria-hidden="true"
                        >
                          ★
                        </span>
                      ))}
                    </div>
                    <div className="count-row">
                      <span>
                        手牌 <b>{view.players[color].handCount}</b>
                      </span>
                      <span>
                        供应 <b>{view.players[color].supplyCount}</b>
                      </span>
                    </div>
                  </section>
                ))}
              </div>
              <div className="opponent-rack">
                <span>{COLOR_NAME[enemy]}手牌</span>
                <div>
                  {Array.from({ length: opponent?.handCount ?? 0 }, (_, i) => (
                    <span
                      className={`mini-back ${enemy}`}
                      key={i}
                      aria-label="背面士兵"
                    >
                      ★
                    </span>
                  ))}
                </div>
                <small>只显示数量，不展示正面</small>
              </div>
              <button
                className="sidebar-link"
                onClick={() => setModal("regions")}
              >
                查看地区与奖章
              </button>
              <button
                className="sidebar-link"
                onClick={() => setModal("units")}
              >
                士兵图鉴
              </button>
            </aside>
            <section className="board-column" aria-label="棋盘区域">
              <div className="board-toolbar">
                <span>第 {view.turnNumber} 回合</span>
                <div>
                  <button
                    aria-pressed={flipped}
                    onClick={() => setFlipped(!flipped)}
                  >
                    翻转棋盘
                  </button>
                  <button
                    aria-pressed={zoomed}
                    onClick={() => setZoomed(!zoomed)}
                  >
                    {zoomed ? "还原大小" : "放大棋盘"}
                  </button>
                  <button
                    aria-pressed={inspect}
                    onClick={() => {
                      setInspect(!inspect);
                      setDraft(null);
                      setSelected(null);
                    }}
                  >
                    查看棋盘
                  </button>
                </div>
              </div>
              <Board
                view={view}
                targets={inspect ? [] : targets}
                draftTarget={
                  draft && "target" in draft ? draft.target : undefined
                }
                flipped={flipped}
                zoomed={zoomed}
                inspect={inspect}
                onNode={chooseNode}
              />
            </section>
            <aside className="turn-sidebar">
              <section className={`turn-panel ${viewer}`} aria-label="当前行动">
                <div className="turn-heading">
                  <span className="turn-sigil">
                    {view.result ? "★" : effect ? "♜" : "⚑"}
                  </span>
                  <span>
                    {view.phase === "finished"
                      ? "对局结束"
                      : view.phase === "base"
                        ? `城堡效果 · 还剩 ${view.baseQueue.length} 次`
                        : view.phase === "troop"
                          ? "士兵效果"
                          : "正常回合"}
                  </span>
                </div>
                <h2 aria-live="polite">{stageTitle}</h2>
                <p className="stage-description">{stageDescription}</p>
                {chosen && (
                  <div className="selection-summary">
                    <Piece tile={chosen} />
                    <div>
                      <small>已选士兵</small>
                      <strong>
                        {UNIT_INFO[chosen.type].name}{" "}
                        <span>{UNIT_INFO[chosen.type].power}</span>
                      </strong>
                      <p>
                        {targets.length
                          ? `${targets.length} 个可选位置已高亮`
                          : "当前没有可放位置"}
                      </p>
                    </div>
                  </div>
                )}
                {draft && <p className="draft-summary">{draftText}</p>}
                {actions()}
                {!effect && view.phase !== "finished" && (
                  <small className="action-hint">
                    每回合抽取或放置，二选一。
                  </small>
                )}
              </section>
              <section className="battle-log">
                <h2>
                  战场记录 <span>{snapshot?.log.length}</span>
                </h2>
                <ol aria-label="公开操作记录">
                  {snapshot?.log
                    .slice(-8)
                    .reverse()
                    .map((item) => (
                      <li key={item.id}>
                        <span className={`log-mark ${item.actor}`} />
                        {item.message}
                      </li>
                    ))}
                </ol>
              </section>
              <button
                className="discard-summary"
                onClick={() => setModal("discard")}
              >
                <span>
                  弃置区 <b>{view.discard.length}</b>
                </span>
                <span className="discard-fan">
                  {view.discard.slice(-3).map((tile) => (
                    <Piece tile={tile} key={tile.id} />
                  ))}
                </span>
                <small>点击查看全部正面士兵</small>
              </button>
            </aside>
            <section className={`hand-rack ${viewer}`} aria-label="自己的手牌">
              <div className="rack-topline">
                <strong>
                  {COLOR_NAME[viewer]}的木架 <span>{me?.handCount} / 8</span>
                </strong>
                <span>
                  {draft
                    ? draftText
                    : chosen
                      ? `${UNIT_INFO[chosen.type].name}：点击金色位置，再确认`
                      : "选择士兵查看技能与合法位置"}
                </span>
              </div>
              <div className="hand-scroll">
                {hand.map((tile, i) => {
                  const canSelect = view.legal.placements.some(
                    (p) => p.tileId === tile.id,
                  );
                  return (
                    <button
                      key={tile.id}
                      className={`hand-tile ${selected === tile.id ? "selected" : ""}`}
                      aria-label={`${UNIT_INFO[tile.type].name}，力量${UNIT_INFO[tile.type].power}，第${i + 1}枚`}
                      aria-pressed={selected === tile.id}
                      disabled={
                        pending ||
                        remoteBlocked ||
                        !myTurn ||
                        view.phase === "finished" ||
                        (view.phase !== "turn" && effect?.kind !== "captain")
                      }
                      onClick={() => chooseTile(tile)}
                    >
                      <Piece tile={tile} />
                      <span>{UNIT_INFO[tile.type].name}</span>
                      {!canSelect && <small>暂不可放</small>}
                    </button>
                  );
                })}
                {hand.length === 0 && (
                  <p className="empty-hand">
                    木架上没有士兵，可以抽取；若正在处理效果，请继续选择或放弃。
                  </p>
                )}
              </div>
              <div className="rack-mobile-controls">{actions(true)}</div>
            </section>
          </div>
          {(error || notice) && (
            <div
              className={`game-toast ${error ? "error" : ""}`}
              role={error ? "alert" : "status"}
            >
              {error || notice}
              <button
                aria-label="关闭提示"
                onClick={() => {
                  setError("");
                  setNotice("");
                }}
              >
                ×
              </button>
            </div>
          )}
        </>
      )}
      {view && setup && (
        <Dialog
          title="摆一局新的棋盘"
          onClose={() => {
            if (!pending) setSetup(false);
          }}
        >
          {setupContent}
        </Dialog>
      )}
      {modal && (
        <Dialog
          title={
            modal === "rules"
              ? "城堡场地 · 规则速览"
              : modal === "units"
                ? "八种玩具士兵"
                : modal === "regions"
                  ? "领地与奖章"
                  : "公开弃置区"
          }
          onClose={() => setModal(null)}
        >
          {modal === "rules" ? (
            <div className="quick-rules">
              <section>
                <h3>每回合，二选一</h3>
                <p>抽取最多 2 枚士兵（木架最多 8 枚），或放置手中的 1 枚。</p>
              </section>
              <section>
                <h3>连接与覆盖</h3>
                <p>
                  目标要与己方总部连通，中间的基地须由己方顶层士兵控制。可以盖自己的士兵；盖敌兵时力量必须更大，嘎嘎除外。
                </p>
              </section>
              <section>
                <h3>先士兵，后城堡</h3>
                <p>
                  所有士兵效果和队长追加放置结束后，再依放置先后处理城堡返还。技能与城堡效果可以放弃，正常回合不能跳过。
                </p>
              </section>
              <section>
                <h3>三种终局</h3>
                <p>
                  拿到 7
                  枚奖章或攻入敌方总部立即胜。轮到一方既不能抽也不能放时比较奖章，同分则该方输。
                </p>
              </section>
              <p className="rule-footnote">
                地区奖章领取后不退回。断线不直接判负。同一回合多次触发城堡时，按放置先后依次处理。
              </p>
            </div>
          ) : modal === "units" ? (
            <div className="unit-guide">
              {Object.entries(UNIT_INFO).map(([type, info]) => (
                <article key={type}>
                  <img src={`/assets/pieces/red-${type}.webp`} alt="" />
                  <div>
                    <h3>
                      {info.power} · {info.name}
                    </h3>
                    <p>{info.description}</p>
                  </div>
                </article>
              ))}
            </div>
          ) : modal === "regions" ? (
            <div className="region-guide">
              {board.regions.map((r) => (
                <article key={r.id}>
                  <strong>★ {r.medals}</strong>
                  <div>
                    <h3>
                      {REGION_NAME[r.id]}
                      <small>
                        {view?.claims[r.id]
                          ? `${COLOR_NAME[view.claims[r.id]!]}已领取`
                          : "尚未领取"}
                      </small>
                    </h3>
                    <p>
                      {r.requiredBases.map((id) => NODE_NAME[id]).join("、")}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="discard-grid">
              {view?.discard.length ? (
                view.discard.map((t) => (
                  <div key={t.id}>
                    <Piece tile={t} />
                    <span>
                      {COLOR_NAME[t.color]} · {UNIT_INFO[t.type].name}
                    </span>
                  </div>
                ))
              ) : (
                <p>目前没有弃置的士兵。</p>
              )}
            </div>
          )}
        </Dialog>
      )}
      {view?.result && resultOpen && (
        <Dialog
          title={view.result.winner?`${COLOR_NAME[view.result.winner]}获胜`:'双方和棋'}
          onClose={() => setResultOpen(false)}
        >
          <div className="result-card">
            <span className="victory-medal" aria-hidden="true">
              ★
            </span>
            <h3>{RESULT_NAME[view.result.reason]}</h3>
            <div className="result-score">
              <span>
                红方<strong>{view.players.red.medals}</strong>
              </span>
              <b>:</b>
              <span>
                蓝方<strong>{view.players.blue.medals}</strong>
              </span>
            </div>
            <p>奖章与棋盘已按规则结算。可以查看终局叠层，或重新摆一局。</p>
            <div>
              <button
                className="gold-button"
                disabled={pending || remoteBlocked || rematchRequested}
                onClick={() => {
                  setResultOpen(false);
                  void nextRound();
                }}
              >
                {rematchRequested ? "已申请，等待对方" : "再来一局"}
              </button>
              <button
                className="review-button"
                onClick={() => setResultOpen(false)}
              >
                查看终局棋盘
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {remote && resignOpen && (
        <Dialog title="确认认输？" onClose={()=>{if(!pending)setResignOpen(false);}}>
          <p>认输后本局立即结束，对方得 1 分，无需对方同意。</p>
          <button className="gold-button" disabled={pending || remote.busy || !remote.connected} onClick={()=>void matchControl('resign')}>确认认输</button>
          <button className="review-button" disabled={pending} onClick={()=>setResignOpen(false)}>继续对局</button>
        </Dialog>
      )}
      {remote && exitOpen && (
        <Dialog
          title="离开房间？"
          onClose={() => {
            if (!pending) setExitOpen(false);
          }}
        >
          <p className="dialog-intro">
            离开后返回大厅，当前对局取消，不计输赢。短暂断线可以恢复；双方离线5分钟后房间过期。
          </p>
          <button
            className="gold-button"
            onClick={leaveRoom}
          >
            确认离开房间
          </button>
        </Dialog>
      )}
      {view && inspectNode && (
        <Dialog
          title={NODE_NAME[inspectNode]}
          onClose={() => setInspectNode(null)}
        >
          <p className="dialog-intro">
            {board.nodes.find((n) => n.id === inspectNode)?.kind === "special"
              ? "特殊基地：放置后可将另一个己方可见顶层士兵拿回手牌。"
              : "只有顶层士兵决定控制。"}
            从顶层往下排列，查看不会改变顺序。
          </p>
          <div className="stack-list">
            {[...view.board[inspectNode]].reverse().map((tile, i) => (
              <div key={tile.id}>
                <Piece tile={tile} />
                <div>
                  <strong>
                    {COLOR_NAME[tile.color]} · {UNIT_INFO[tile.type].name}
                  </strong>
                  <span>
                    {i === 0 ? "当前顶层，控制此位置" : `下层 ${i}`} · 力量{" "}
                    {UNIT_INFO[tile.type].power}
                  </span>
                </div>
              </div>
            ))}
            {!view.board[inspectNode].length && <p>这里目前没有士兵。</p>}
          </div>
        </Dialog>
      )}
    </main>
  );
}
