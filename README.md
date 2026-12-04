# 玩具大乱斗 · Toy Battle

独立的双人网页远程联机项目。

- 本地目录：E:/玩具大乱斗。
- 唯一GitHub仓库：https://github.com/postman777li/toy-battle。
- 目标：创建房间、分享链接、异地朋友用浏览器加入对战；使用Render部署独立服务及独立数据库配置。

## 当前进度

0.8.0：修复对方离线时无法离开房间，大厅不再强制恢复旧局；双方离线5分钟过期。新增悔棋/和棋申请（需对方同意）、认输及房间累计积分（胜1分、和棋各0.5分，再来一局保留）。悔棋撤回最近整回合，限对方尚未行动且本局未结束。

城堡远程双人对局已可玩，第七与第九步合并交付持久化和发布，其他地图暂停扩展。147项测试通过，包含32个规则场景、64局引擎对局及4局完整协议对局。

[打开远程联机](https://toy-battle-nzpy.onrender.com/)。

创建房间并将邀请链接发给朋友，双方准备后由房主开始。`/demo`是独立的同机试玩，支持随机新局、连锁示范与收官示范，不能用其凭证加入远程房间。

引擎调用见[engine-api.md](docs/engine-api.md)，验收见[第四步记录](docs/step-04-report.md)。`pnpm test:engine`可独立验证引擎。

界面验收和试玩说明见[第五步记录](docs/step-05-report.md)。试玩在开发环境或显式ENABLE_LOCAL_DEMO=true时开放；当前标签页刷新可恢复，闲置2小时或重启清空。试玩凭证能操作两席，不得用于远程座位授权。

## 本地运行与部署

要求 Node 24、pnpm 11.25.0。运行 `pnpm install`，分别执行 `pnpm dev` 和 `pnpm dev:web`，打开 http://127.0.0.1:5173。

`pnpm check` 执行类型检查、规则引擎/房间测试和地图校验；`pnpm build` 生成前后端生产包；`pnpm start` 启动同源服务。

Render使用Dockerfile、Singapore、Free、单实例、手动部署。`/health`显示版本，`/ready`检查数据库，持久化部署返回durable:true。免费服务可能休眠，首次打开需要等待唤醒。

配置本项目独立Postgres的DATABASE_URL，ALLOW_MEMORY_PREVIEW=false，ENABLE_LOCAL_DEMO=true保留同机试玩。启动自动迁移，动作保存成功后才确认。刷新与重启后用原浏览器身份恢复；双方离线5分钟后房间过期。免费数据库2027-01-01到期，届时需迁移或升级。公网来源使用RENDER_EXTERNAL_URL，自定义域名设置PUBLIC_BASE_URL或TRUSTED_ORIGINS。配置、备份与回退见[运行说明](docs/operations.md)。

邀请地址只含房间码，会话凭证仅在当前浏览器本地保存，服务端保存摘要。不要将两位玩家放在同一个浏览器配置中当作两种身份；第二位请用朋友的设备或独立浏览器配置。清除本机身份只清除该浏览器凭证，不释放服务端旧座位。

## 文档

- AGENTS.md：项目边界和开发约定。
- 实施规划.md：按步骤执行的全栈路线。
- docs/project-status.md：当前进度。
- docs/decisions.md：用户确认及技术/规则决策。
- docs/game-rules.md：规则基线0.1.0。
- docs/rule-acceptance-cases.json：32条待实现的规则验收场景。
- maps/castle-field.json：城堡节点、连接和地区。
- maps/ruleset-video-v0.1.json：视频版参数和队长连锁约定。

## 当前可运行的检查

```sh
node scripts/validate-castle-map.cjs
```

该检查验证地图拓扑，不声称规则引擎已完成。

## 本地素材

双击UI素材/高清版/高清素材目录.html查看高清素材。原始素材、官方资料与work为本地资料，暂不提交；正式工程会按需拷贝选定发布素材，而非整包上传。
