import board from "../../../maps/castle-field.json";
import type { GameView, Tile } from "../../../engine/src";
import {
  COLOR_NAME,
  NODE_NAME,
  REGION_NAME,
  UNIT_INFO,
} from "../../../shared/src/game-copy";
export const piecePath = (tile: Pick<Tile, "color" | "type">) =>
  `/assets/pieces/${tile.color}-${tile.type}.webp`;
export function Piece({
  tile,
  className = "",
}: {
  tile: Tile;
  className?: string;
}) {
  return (
    <img
      className={`game-piece ${className}`}
      src={piecePath(tile)}
      alt={`${COLOR_NAME[tile.color]}${UNIT_INFO[tile.type].name}，力量${UNIT_INFO[tile.type].power}`}
      draggable={false}
    />
  );
}
export function Board({
  view,
  targets,
  draftTarget,
  flipped,
  zoomed,
  inspect,
  onNode,
}: {
  view: GameView;
  targets: string[];
  draftTarget?: string;
  flipped: boolean;
  zoomed: boolean;
  inspect: boolean;
  onNode: (id: string) => void;
}) {
  const at = (v: number) => `${(flipped ? 1 - v : v) * 100}%`;
  return (
    <div className={`board-field ${zoomed ? "zoomed" : ""}`}>
      <div className="board-world" aria-label="城堡场地棋盘">
        <img
          className={`battle-map ${flipped ? "flipped" : ""}`}
          src="/assets/castle-play.webp"
          alt="城堡场地：17个位置通过石路与桥梁连接"
          draggable={false}
        />
        {board.regions.map((region) => (
          <span
            key={region.id}
            className={`region-medal ${view.claims[region.id] ?? "unclaimed"}`}
            style={{
              left: at(region.labelPosition.x),
              top: at(region.labelPosition.y),
            }}
            aria-label={`${REGION_NAME[region.id]}，${region.medals}枚奖章，${view.claims[region.id] ? `${COLOR_NAME[view.claims[region.id]!]}已领取` : "尚未领取"}`}
          >
            <span aria-hidden="true">{view.claims[region.id] ? "✓" : "★"}</span>
            {region.medals}
          </span>
        ))}
        {board.nodes.map((node) => {
          const stack = view.board[node.id],
            top = stack.at(-1),
            valid = targets.includes(node.id);
          return (
            <button
              key={node.id}
              type="button"
              data-base={node.id}
              className={`board-node ${node.kind} ${valid ? "legal" : ""} ${draftTarget === node.id ? "draft" : ""} ${top ? `occupied ${top.color}` : "empty"} ${inspect ? "inspecting" : ""}`}
              style={{ left: at(node.position.x), top: at(node.position.y) }}
              aria-label={`${NODE_NAME[node.id]}${top ? `，${COLOR_NAME[top.color]}${UNIT_INFO[top.type].name}` : "，空位"}，${stack.length}层${valid ? "，可选" : ""}`}
              onClick={() => onNode(node.id)}
            >
              {stack.length > 1 && (
                <span
                  className={`stack-shadow ${stack.at(-2)!.color}`}
                  aria-hidden="true"
                />
              )}
              {top ? (
                <Piece tile={top} />
              ) : (
                <span className="base-marker" aria-hidden="true">
                  {node.kind === "headquarters"
                    ? "⚑"
                    : node.kind === "special"
                      ? "♜"
                      : "·"}
                </span>
              )}
              {stack.length > 1 && (
                <span className="stack-count" aria-hidden="true">
                  {stack.length}层
                </span>
              )}
              {valid && <span className="legal-dot" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
