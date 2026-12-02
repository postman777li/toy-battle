# 玩具大乱斗 · Toy Battle

独立的双人网页远程联机项目。

- 本地目录：E:/玩具大乱斗。
- 唯一GitHub仓库：https://github.com/postman777li/toy-battle。
- 目标：创建房间、分享链接、异地朋友用浏览器加入对战；使用Render部署独立服务及独立数据库配置。

## 当前进度

第五步城堡对局界面已完成：高清棋盘与棋子、手牌木架、落点高亮、技能/城堡选择、叠层查看、奖章与胜利页。129项测试通过，包含32个规则场景及64局完整自动对局。

[打开公网试玩](https://toy-battle-nzpy.onrender.com/demo)。

`/demo`提供服务端规则驱动的同机试玩，支持随机新局、连锁示范与收官示范。现有联机房间仍支持邀请、准备与恢复；远程正式对局在第六步接通，试玩链接不会让两台设备进入同一局。

引擎调用见[engine-api.md](docs/engine-api.md)，验收见[第四步记录](docs/step-04-report.md)。`pnpm test:engine`可独立验证引擎。

界面验收和试玩说明见[第五步记录](docs/step-05-report.md)。试玩仅在开发环境或显式ALLOW_MEMORY_PREVIEW=true时开放；当前标签页刷新可恢复，闲置2小时或重启清空。试玩凭证能操作两席，不得用于远程座位授权。

## 本地运行与部署

要求 Node 24、pnpm 11.25.0。运行 `pnpm install`，分别执行 `pnpm dev` 和 `pnpm dev:web`，打开 http://127.0.0.1:5173。

`pnpm check` 执行类型检查、规则引擎/房间测试和地图校验；`pnpm build` 生成前后端生产包；`pnpm start` 启动同源服务。

Render 使用本仓库 Dockerfile、Singapore、Free、单实例、健康检查 `/health`，手动部署。第三步明确配置 `ALLOW_MEMORY_PREVIEW=true`，暂不创建付费数据库。免费服务可能休眠，首次打开需要等待唤醒；服务重启会清空预览房间。`/ready` 返回 durable:false，不能将其当作正式对局持久化。

Postgres 接口与独立迁移已预留；正式阶段设置本项目独立的 DATABASE_URL，取消内存预览。不得复用其他项目数据库。Postgres 实库恢复尚未验收。公网地址通过 Render 自动提供的 RENDER_EXTERNAL_URL 限制连接来源，自定义域名需设置 PUBLIC_BASE_URL 或 TRUSTED_ORIGINS。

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
