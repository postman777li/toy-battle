import type { Color, UnitType } from "../../engine/src/model";
export const COLOR_NAME: Record<Color, string> = { red: "红方", blue: "蓝方" };
export const UNIT_INFO: Record<
  UnitType,
  { name: string; power: string; description: string }
> = {
  1: {
    name: "小骨",
    power: "1",
    description: "可以从供应堆抽取最多 2 枚士兵，手牌不超过 8 枚。",
  },
  2: {
    name: "队长",
    power: "2",
    description: "可以再放置 1 枚士兵，并发动它的效果。可以继续队长连锁。",
  },
  3: {
    name: "铁巨人",
    power: "3",
    description: "可以弃掉相邻基地上 1 枚可见敌兵，不比较力量；只移除顶层。",
  },
  4: {
    name: "铁钩猴",
    power: "4",
    description: "放到基地时可以忽略连接要求；覆盖仍比较力量，攻总部仍需连接。",
  },
  5: {
    name: "XB-42",
    power: "5",
    description: "可以随机弃掉对方手牌中的 1 枚士兵，弃置结果公开。",
  },
  6: {
    name: "星星",
    power: "6",
    description: "可以从供应堆抽取 1 枚士兵，手牌不超过 8 枚。",
  },
  7: {
    name: "罗西",
    power: "7",
    description: "没有主动效果。普通力量最大，仍不能覆盖敌方同力量士兵。",
  },
  wild: {
    name: "嘎嘎",
    power: "★",
    description: "能覆盖任意敌兵，也能被任意敌兵覆盖；仍须满足连接要求。",
  },
};
export const NODE_NAME: Record<string, string> = {
  HR: "红方总部",
  HB: "蓝方总部",
  T1: "北岸西营",
  T2: "北岸东营",
  U1: "北部西营",
  U2: "北部东营",
  S1: "西北城堡",
  S2: "东北城堡",
  M1: "中河西营",
  M2: "中河主营",
  M3: "中河东营",
  S3: "西南城堡",
  S4: "东南城堡",
  L1: "南部西营",
  L2: "南部东营",
  B1: "南岸西营",
  B2: "南岸东营",
};
export const REGION_NAME: Record<string, string> = {
  N: "北方领地",
  NW: "西北领地",
  NE: "东北领地",
  MW: "中部西领地",
  ME: "中部东领地",
  SW: "西南领地",
  SE: "东南领地",
  S: "南方领地",
};
export const EFFECT_INFO: Record<
  string,
  { title: string; description: string }
> = {
  "draw-two": {
    title: "小骨 · 招募援军",
    description: "可抽取最多 2 枚士兵，或放弃本次效果。",
  },
  captain: {
    title: "队长 · 继续出击",
    description:
      "选择手牌再放置 1 枚，或放弃追加放置。士兵效果结束后再处理城堡。",
  },
  "remove-enemy": {
    title: "铁巨人 · 清除敌兵",
    description: "点击高亮的相邻敌兵，再确认弃置；也可以放弃。",
  },
  "discard-random": {
    title: "XB-42 · 突袭手牌",
    description: "随机弃掉对方 1 枚手牌。你不能指定或查看对方的其他手牌。",
  },
  "draw-one": {
    title: "星星 · 招募援军",
    description: "可抽取 1 枚士兵，或放弃本次效果。",
  },
  "return-own": {
    title: "城堡 · 召回士兵",
    description:
      "点击高亮的己方顶层士兵，再确认拿回。不能拿回触发本次效果的那一枚。",
  },
};
export const RESULT_NAME = {
  resignation: "认输结算，本局结束",
  "agreed-draw": "双方同意和棋",
  headquarters: "成功攻入对方总部",
  medals: "率先获得 7 枚奖章",
  "no-actions": "一方已无合法动作，按奖章与平局规则结算",
};
