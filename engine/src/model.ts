import { z } from "zod";
import castle from "../../maps/castle-field.json";
import rules from "../../maps/ruleset-video-v0.1.json";

export const ENGINE_STATUS = "implemented" as const;
export const RULESET_ID = "toy-battle-video-v0.1" as const;
export const MAP_ID = "castle-field-video-v1" as const;
export const COLORS = ["red", "blue"] as const;
export type Color = (typeof COLORS)[number];
export const UNIT_TYPES = [1, 2, 3, 4, 5, 6, 7, "wild"] as const;
export type UnitType = (typeof UNIT_TYPES)[number];
export const other = (color: Color): Color =>
  color === "red" ? "blue" : "red";
export const BOARD = castle;
export const RULES = rules;
export const NODE_IDS = castle.nodes.map((n) => n.id);
export const BASE_IDS = castle.nodes
  .filter((n) => n.kind !== "headquarters")
  .map((n) => n.id);
export const neighbors = (id: string): string[] =>
  castle.edges.flatMap(([a, b]) => (a === id ? [b] : b === id ? [a] : []));

const color = z.enum(COLORS);
const unitType = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
  z.literal(7),
  z.literal("wild"),
]);
export const tileSchema = z
  .object({ id: z.string(), color, type: unitType })
  .strict();
export type Tile = z.infer<typeof tileSchema>;
const player = z
  .object({
    hand: z.array(tileSchema).max(rules.rackLimit),
    supply: z.array(tileSchema),
    removed: z.array(tileSchema).length(rules.removedWithoutInspection),
  })
  .strict();
const source = { sourceTileId: z.string(), sourceBase: z.string() };
const troopEffect = z
  .object({
    ...source,
    kind: z.enum([
      "draw-two",
      "captain",
      "remove-enemy",
      "discard-random",
      "draw-one",
    ]),
  })
  .strict();
const baseEvent = z
  .object({ ...source, sequence: z.number().int().positive() })
  .strict();
export type TroopEffect = z.infer<typeof troopEffect>;
export type BaseEvent = z.infer<typeof baseEvent>;
export const stateSchema = z
  .object({
    schemaVersion: z.literal(1),
    rulesetId: z.literal(RULESET_ID),
    mapId: z.literal(MAP_ID),
    mode: z.enum(["normal", "beginner"]),
    revision: z.number().int().nonnegative(),
    turn: color,
    turnNumber: z.number().int().positive(),
    phase: z.enum(["turn", "troop", "base", "finished"]),
    players: z.object({ red: player, blue: player }).strict(),
    board: z.record(z.string(), z.array(tileSchema)),
    discard: z.array(tileSchema),
    claims: z.record(z.string(), color.nullable()),
    troopEffect: troopEffect.nullable(),
    baseQueue: z.array(baseEvent),
    eventSequence: z.number().int().nonnegative(),
    result: z.union([z.object({
        winner: color,
        loser: color,
        reason: z.enum(["headquarters", "medals", "no-actions", "resignation"]),
      })
      .strict(), z.object({winner:z.null(),loser:z.null(),reason:z.literal("agreed-draw")}).strict()]).nullable(),
  })
  .strict();
export type GameState = z.infer<typeof stateSchema>;
export const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("draw") }).strict(),
  z
    .object({
      type: z.literal("place"),
      tileId: z.string().min(1).max(64),
      target: z.string().min(1).max(16),
    })
    .strict(),
  z
    .object({
      type: z.literal("resolve"),
      target: z.string().min(1).max(16).optional(),
    })
    .strict(),
  z.object({ type: z.literal("skip") }).strict(),
]);
export type Action = z.infer<typeof actionSchema>;
/** Uniform integer in [0, upperExclusive), provided by the authoritative server. */
export type RandomInt = (upperExclusive: number) => number;
export class RuleError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "RuleError";
  }
}
export function fail(code: string, message: string): never {
  throw new RuleError(code, message);
}
export function sample(random: RandomInt, upper: number): number {
  const value = random(upper);
  if (!Number.isInteger(value) || value < 0 || value >= upper)
    fail("INVALID_RANDOM", "随机源返回了无效结果。");
  return value;
}
export function makeDeck(color: Color): Tile[] {
  return UNIT_TYPES.flatMap((type) =>
    Array.from({ length: rules.unitCopiesPerType }, (_, i) => ({
      id: `${color}-${type}-${i + 1}`,
      color,
      type,
    })),
  );
}
