# 第四步规则引擎接口

范围：城堡地图 castle-field-video-v1，规则 toy-battle-video-v0.1，快照 schemaVersion=1。正常模式开启基地效果，新手模式关闭基地效果；只支持已冻结的这张地图。

## 服务端调用

```ts
import { createAuthoritativeGame, applyAuthoritativeAction, viewForSeat } from '../server/src/game-engine';

const game = createAuthoritativeGame('normal');
// seatColor 必须来自已认证的房间座位，而非客户端传来的颜色。
const next = applyAuthoritativeAction(game, seatColor, { type: 'draw' });
const clientResponse = viewForSeat(next, seatColor);
```

初始化、Fisher–Yates洗牌、移出4枚、先手选择和XB-42随机弃牌使用服务端node:crypto.randomInt。可注入的确定性随机源用于自动测试，不接收客户端指定种子或弃牌索引。

引擎applyAction不改变输入状态；合法操作返回revision递增的新状态，非法操作抛出带code的RuleError。actor与当前行动方不一致会拒绝。格式、己方手牌实例、阶段、目标连通、覆盖强度和效果目标均重新校验，不依赖前端禁用按钮。

## 操作意图

| 操作 | 内容 | 可用阶段 |
| --- | --- | --- |
| 抽取 | `{type:'draw'}` | 正常回合，供应和架上容量允许 |
| 放置 | `{type:'place',tileId,target}` | 正常回合或队长追加放置 |
| 发动 | `{type:'resolve'}` | 小骨、星星、XB-42效果 |
| 选目标 | `{type:'resolve',target:baseId}` | 铁巨人移除或城堡返还 |
| 放弃 | `{type:'skip'}` | 可选士兵效果或当前基地事件；不能跳过正常回合 |

legalActions(state, color)提供该座位的抽取、每张手牌可放目标和当前效果选择。队长通过place追加放置，不通过resolve发动。目标失效或手牌满额等无法执行的效果会自动略过。

常见错误code：NOT_YOUR_TURN、GAME_FINISHED、INVALID_ACTION、EFFECT_PENDING、TILE_NOT_IN_HAND、NOT_CONNECTED、INSUFFICIENT_POWER、OWN_HEADQUARTERS、INVALID_EFFECT_TARGET、CANNOT_SKIP_TURN、INVALID_SNAPSHOT。

## 连锁和终局

阶段为turn → troop → base → 下一方turn。每次特殊基地放置记录来源实例和递增序号，队长追加仍先处理所有士兵效果，再FIFO处理基地队列。来源被覆盖或返还均不取消已记录事件；返还时排除该事件的来源实例。每次放置、移除或返还后立即结算所有新控制地区与奖章胜利；攻总部立即胜。获胜后清空未完成效果；只在新正常回合检查无动作结算。

## 快照与隐藏信息

serializeGame / restoreGame仅用于服务端完整状态保存与载入，不能作为客户端响应。快照包含完整叠层、手牌、供应顺序、移出棋子、弃置、地区归属、当前阶段、来源实例和基地队列。恢复检查地图键、48枚棋子守恒/唯一性、归属、效果来源与顺序、阶段及终局条件，不重新洗牌。

playerView / viewForSeat显式生成独立副本：只给自己手牌、双方公开数量、棋盘叠层、弃置、奖章、公共效果和自己的合法操作。对方手牌、双方供应顺序及移出棋子不输出。公共基地队列不输出可能已返还到对方手牌的来源实例ID；完整ID只保留在服务端快照和行动方所需的合法操作中。

## 与后续阶段的边界

第四步提供服务端入口及独立测试，尚未添加公开游戏Socket事件，也未让现有房间自动开局。第五步做正式对局界面，第六步再把座位认证、expectedVersion、requestId去重、数据库提交成功后的确认与各自视图广播接到房间流程，第七步验收真实数据库重启恢复。不要将此次快照往返测试当作Postgres持久化验收。
