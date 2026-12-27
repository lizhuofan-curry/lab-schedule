# HenuBCI 统计看板

看板独立于网站和 Umami 后台。浏览器只在通过看板所有者认证后读取统计快照。网站成员登录态、游客访问权限均不能用来读取快照。

## 数据从哪里来

| 入口 | 数据范围 | 输出 |
| --- | --- | --- |
| `python3 collect.py web` | Umami 中指定站点和主机的页面浏览。路径归类后计数，导航点击单独统计 | `usage.json` |
| `python3 collect.py mini` | 微信官方近 30 天的日趋势和页面明细。优先采用日趋势 PV，缺失时用已发布的页面明细合计 | `usage.json` |
| `python3 collect.py mcp` | 可选，从标准输入接收已汇总的工具计数。工具名需在 `allowed.json` 中 | `usage.json` |
| `python3 insights.py` | 访客、活跃、协作和运行状态。AI 用量按独立查询和文件隔离 | `insights.json`、`ai.json` |

时间按北京时间分日。总览的两端各自汇总所选日期内的已发布数据，同日对比仅使用都有数据的完整日期。图表断点表示没有样本，明确的零值落在零线上。微信最新一天的分页面报表可能晚于日趋势，此时保留可用总数并显示明细待更新。

总览、网站和微信小程序默认都截至今天。需要完整对比时，选择「截至共同出数日」，单端可选择「截至最近出数日」。自选日期限近 30 个北京时间自然日，包含首尾两天。下载只包含选定日期的已知页面明细，微信日总量先于明细发布时，导出合计可能暂时偏低。网站优先取已核对的页面快照，没有页面快照才补用独立日总量。若两次采集的结果有差异，看板会标出日期。

AI 页按需读取近 30 天的成员姓名、内部编号及调用指标。只统计实际向模型发出的问答和工具选择请求。未返回 Token 用量时显示「—」。历史额度单独显示，不能与调用次数相加。统计查询不读取会话正文，导出页面浏览明细时不包含 AI 记录。详见[数据库约定](../docs/02-DATABASE.md)。

## 构建和接入

1. 使用 Python 3.9+ 在本目录运行 `python3 build.py`。它把 `board/` 里的样式与脚本打包成 `dist/index.html`，并将内联脚本的 CSP 摘要写到 `dist/portal.csp`。两者要同时更新。构建不需要访问数据库、微信或模型。
2. 使用项目的 [Compose 服务](../web/compose.analytics.yaml)。升级前备份业务库并完成迁移 `0021`，再更新网站与采集器。新查询依赖新增分项列。旧版网站仍可使用升级后的数据库，应用回退时保留新列与已有记录。采集器在受信任的 Linux 主机通过 Docker CLI 执行只读查询。不要把 Docker socket、采集脚本或数据库凭据交给前端。
3. 按需运行上表的命令。每个采集任务只运行一次，可由本机定时器调度。状态缓存位于 `BOARD_PRIVATE_DIR/state`，快照以临时文件原子替换到 `BOARD_PRIVATE_DIR/snapshots`。仅授权采集进程和受保护的读取服务访问该目录。
4. 在独立的 HTTPS 统计站点内导入 [Caddyfile.board](Caddyfile.board)。将构建目录只读挂载为 `/srv/board`，仅将快照目录只读挂载为 `/srv/snapshots`。将 `BOARD_CSP` 设为摘要文件的全部内容，`BOARD_OWNER_HASH` 由 `caddy hash-password` 交互生成并通过服务器环境提供。配置文件中仅保留变量引用。验证配置后再启用。
5. 访问 `/board/` 检查登录页。未登录访问 `/board/usage.json`、`/board/insights.json`、`/board/ai.json` 均应返回 401，使用看板所有者凭据后才允许读取，响应应带 `no-store`。严禁通过其他静态目录暴露快照。

管理口令由看板维护者设置，独立于实验室成员账号。忘记时由维护者更新所有者口令哈希，若启用设备信任还需在网关撤销旧设备。不要在聊天、提交记录或截图中发送口令。

登录表单自行处理验证错误。示例在 [Caddy 的错误处理路由](https://caddyserver.com/docs/caddyfile/directives/handle_errors) 中仅移除看板 401 的 `WWW-Authenticate`，保留 401 状态。站点若已有错误路由，请合并匹配条件并检查其他路径的认证提示。可选网关的路由也要带上 `board_request` 标记。如果 401 是上游直接返回的响应，需在对应的看板反向代理内配置 `header_down -WWW-Authenticate`，并实际验证响应头。

### 可选的设备信任

默认构建使用单独的看板口令，隐藏设备信任选项。示例配置不提供会话服务，相关路径默认返回 404。只有网关已在 `/board/session/` 下校验设备会话与页面密钥，并支持登录、解锁、锁定和退出时，才使用 `python3 build.py --device-sessions`。

- 用管理口令登录时，设备信任默认不勾选。主动勾选后，网关将新设备凭据的截止时间设为签发后 **30 天**，同时设置 Cookie 的 `Max-Age=2592000`。仅更新静态页面无法改变网关的有效期。
- 单次解锁最长 **8 小时**，并受设备信任截止时间限制。快捷解锁不续期。锁定保留设备信任，退出会撤销信任。
- 原有凭据按原期限到期。过期后需重新输入管理口令并勾选信任，才能取得新的 30 天期限。

### 采集参数

| 参数 | 说明 |
| --- | --- |
| `BOARD_WEB_ROOT` | 默认指向仓库的 `web/`，用于定位本地配置和备份目录 |
| `BOARD_PRIVATE_DIR` | 默认是已忽略的 `analytics/private/`。实际部署建议选择代码目录外独立的私有路径 |
| `UMAMI_WEBSITE_ID` | 统计站点的 UUID |
| `WECHAT_MINI_APP_ID`、`WECHAT_MINI_APP_SECRET` | 仅采集微信报表时使用。与 UUID 一样优先从环境变量读取，也可从网站本机的 `.env` 读取 |
| `BOARD_APP_HOST`、`BOARD_HOST` | 网站和统计站点域名，均不带协议。用于过滤网站事件、检查健康及证书 |
| `COMPOSE_PROJECT_NAME` | 默认 `web`，容器名按 Compose 默认规则生成 |
| `BOARD_UPLOADS_DIR` | 可选，附件目录的绝对路径，仅统计磁盘占用 |
| `BOARD_MODEL_PRICES_JSON` | 可选，仅在运行 `insights.py` 的采集进程环境中设置。模型名须与计量表一致，单价为人民币元／百万 Token |

### AI 费用估算

未配置单价时仍可按成员、模型、用途、结果查看调用次数、成功率、P95 耗时及已报告的用量。展开「按成员查看」或「按模型查看」可选中一组查看明细。每日预留额度只跟随日期和成员筛选。

下例使用虚构模型和测试价格，部署时按服务商合约填写。

```sh
export BOARD_MODEL_PRICES_JSON='{"demo-split":{"input":2,"output":4,"cached":0.5},"demo-flat":{"yuan_per_million_total":4}}'
```

- 分项模式按未缓存输入、已缓存输入和输出分别计价。省略 `cached` 时，全部输入按同一个价格计算。若配置了缓存价格且命中量未知，该次费用留空。
- 综合模式按总 Token 与约定综合单价估算，适用于只有总量的旧记录。同一模型只能选一种模式。明确的零价有效，缺价、字段冲突及无用量记录显示「—」。
- 汇总先累加再取舍，显示可估算的调用数与全部调用数。单价来自当前快照，调整配置会使窗口内历史记录按新价格重新估算。金额仅供分析，实际费用以服务商账单为准。

## 隔离测试

从 `web/` 执行 `npm ci` 并安装 Playwright Chromium。已安装 Chrome 时也可设置 `BOARD_BROWSER_CHANNEL=chrome`。回到 `analytics/` 运行下列测试。浏览器测试拦截所有请求并使用合成数据。

```sh
python3 -B tests/pricing.py
python3 -B -m tests.mini
node tests/chart.cjs
node tests/metrics.cjs
python3 -B build.py
node tests/browser.cjs
python3 -B build.py --device-sessions
TEST_DELAYED=1 node tests/browser.cjs
```

SQL 测试使用单独的临时 PostgreSQL 17 容器，库名 `schedule_test`，角色 `schedule`。设置 `RESTORE_TEST_CONTAINER` 为该测试容器 ID 后运行 `python3 -B tests/collector.py`。测试只访问当前连接的临时表，不读取线上数据。

本机已有 `caddy:2-alpine` 镜像时，可执行 `python3 -B build.py && python3 -B tests/caddy.py`。测试临时生成凭据和三份模拟快照，仅监听随机回环端口，核对匿名访问、错误口令、所有者登录和同站其他认证入口。
