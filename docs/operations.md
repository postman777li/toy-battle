# 城堡联机运行说明

入口：https://toy-battle-nzpy.onrender.com 。创建房间，分享链接，双方准备后房主开始。只提供城堡地图。

## 保存和恢复

每个已确认动作原子写入本项目独立Postgres，包含洗牌顺序、双方手牌、叠层、奖章、技能队列、日志及成功请求记录。刷新或服务器重启后，使用原浏览器保存的席位凭证恢复；不要清理网站数据。换浏览器不会自动拥有原座位。断线暂停，不自动判负。主动离开会取消正在进行的房间。

双方离线168小时后过期，按小时清理；在线房间保留。有效期可由ROOM_IDLE_HOURS配置。手动退出与超时删除只作用于该房间。

## Render配置

服务：srv-dc7q2vd9fdbs73c0q2mg，Singapore，Docker，Free，单实例，手动发布。
数据库：toy-battle-db / dpg-dc7snkek1f9s73b5h63g-a，Postgres 18，Singapore，Free。平台显示2027-01-01到期，届时必须迁移或自行升级；本次没有开通付费资源。

DATABASE_URL只填Render环境变量，使用本数据库内网连接串；禁止提交连接串或复用其他游戏数据库。NODE_ENV=production、ALLOW_MEMORY_PREVIEW=false、ENABLE_LOCAL_DEMO=true、ROOM_IDLE_HOURS=168。HOST=0.0.0.0，端口读PORT。启用同机试玩不影响正式房间私有授权，其数据仍是临时内存。

/health检查进程版本；/ready检查数据库，失败返回503；/api/info显示存储和过期策略，不含秘密。启动自动执行幂等001-rooms.sql迁移。数据库不可用时，正式服务不能悄悄回退内存；写入失败不确认动作，可同步后重试。错误日志仅记录事件名和动作类别，不打印手牌或连接串。

免费Web服务闲置会休眠，首次打开可能等待约一分钟。服务器唤醒或重启后棋局仍从数据库加载；数据库到期并不受此保证保护。

## 发布与回退

发布前pnpm check和pnpm build，确认无活跃朋友对局，再手动部署main。保持单实例，不在运行中替换规则或地图版本。快照包含引擎规则、地图和schema版本；不兼容时停止启动，禁止强行清空数据库。

回退使用Render上一条已验证的0.7版本部署，保留同一DATABASE_URL。不要回退到0.6内存配置冒充恢复成功。升级表结构前先导出备份；本版只使用幂等建表，没有破坏性迁移。备份可在可信本地安装Postgres工具后运行pg_dump，连接通过环境变量传入，产物含隐藏手牌与身份摘要，不进入仓库或公开分享。

## 验收命令

node scripts/smoke-online-game.mjs https://toy-battle-nzpy.onrender.com

node scripts/smoke-restart.mjs https://toy-battle-nzpy.onrender.com

后者保留两席凭证在进程内，输出READY_FOR_RESTART后由操作员重启服务，待/ready恢复再在脚本输入回车；检查版本、棋盘、手牌、技能与重复请求，再清理测试房间。

自动客户端不能替代两位玩家在不同实际网络上的Android/iPhone与电脑完整体验验收。国内访问速度及真实设备兼容仍应据实际测试记录，不承诺所有地区流畅。
