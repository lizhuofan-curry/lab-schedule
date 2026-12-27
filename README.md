<div align="center">
  <p><strong>简体中文</strong> · <a href="README_EN.md">English</a></p>
  <img src="assets/repository-icon.svg" width="84" alt="HenuBCI 标志" />
  <h1>HenuBCI</h1>
  <p><strong>高校实验室的自托管协作平台</strong></p>
  <p>对照成员课表找出大家都有空的时间，安排组会，跟进每一轮任务与验收。</p>
  <p>
    <a href="https://github.com/lizhuofan-curry/lab-schedule/actions/workflows/ci.yml"><img src="https://github.com/lizhuofan-curry/lab-schedule/actions/workflows/ci.yml/badge.svg?branch=main" alt="主分支 CI" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-28538c" alt="Apache 2.0" /></a>
  </p>
  <p>
    <a href="https://schedule.henubci.cn">打开网页版</a> ·
    <a href="https://github.com/lizhuofan-curry/lab-schedule/releases/tag/wechat-v1.0.6">微信小程序源码</a> ·
    <a href="https://github.com/lizhuofan-curry/HenuBCI-MCP">MCP 与命令行</a> ·
    <a href="#local">本地运行</a> ·
    <a href="docs/04-DEPLOYMENT.md">自托管部署</a> ·
    <a href="CONTRIBUTING.md">参与贡献</a>
  </p>
</div>

## AI 助手与 AI 接入

> **网页助手**　点击「实验室工具」可在当前对话中查看结果和解读，输入框中的草稿会保留。已启用的注册成员可使用站点配置的通用问答与智能选工具。开启写入后，布置任务、记录个人进展和标记本人通知已读都需本人确认。自托管默认关闭写入。

> **外部 MCP**　新版远程查询仅向指定测试网络开放，首次连接需本人授权，远程任务写入和公开插件索引尚未开放。DSH 令牌仅存入凭据管理器。

- **内置网页版 AI 助手**：成员登录后可在 `/assistant` 直接查询个人课表、共同空闲、执行任务、项目小组、未读通知与工作周报，以三段式回复呈现 **6 类结构化业务卡片**（支持一键复制周报/组会通知、快捷追问与无卡片 Markdown 降级），并配套素白灰、纸面黄、夜墨黄、极夜蓝 **四套主题**。
- **持久化、隐私与防反代保护**：支持 PostgreSQL 跨设备会话同步（置顶、搜索、重命名）与不落库的 **临时对话模式**，内置全站每日总预算熔断、IP + 账号双维限流与冷却、`Sec-Fetch-Site` 同源校验及可选灰度白名单；所有外部模型限额均不阻断站内只读查询。
- **外部客户端 MCP 接入**：在启用了远程查询的站点，登录后打开「AI 接入中心」，选好客户端并将地址或配置添加到 MCP 设置。授权后，在对话里问“今天有哪些课？”或“未来 24 小时有哪些任务要交？”成员电脑无需安装 HenuBCI。

配套 [HenuBCI MCP v0.13.0](https://github.com/lizhuofan-curry/HenuBCI-MCP/releases/tag/v0.13.0)（[源码仓库](https://github.com/lizhuofan-curry/HenuBCI-MCP)）提供[客户端接入说明](https://github.com/lizhuofan-curry/HenuBCI-MCP/blob/main/docs/clients/CONNECT.md)和[隔离环境检查表](https://github.com/lizhuofan-curry/HenuBCI-MCP/blob/main/docs/maintainers/REMOTE-DEPLOY.md)。跨仓库兼容版本：`HenuBCI-MCP v0.13.0 ↔ lab-schedule main`。远程接入、任务写入和临时对话授权默认关闭。

## 下周组会，哪天能凑齐 90 分钟？

文献检索组的三名同学想在周二开组会。选中小组和第 18 周，把「至少空闲」设为 **90 分钟**。网页版和微信小程序都找到了两个时段。

<p align="center">
  <a href="assets/screenshots/availability.png"><img src="assets/screenshots/availability.png" width="74%" alt="网页版选中三名成员，周二上午和下午各有一段共同空闲" /></a>
  <a href="assets/screenshots/mini-free.png"><img src="assets/screenshots/mini-free.png" width="23%" alt="微信小程序显示相同的两个时段，可长按复制" /></a>
</p>

**为什么 100 分钟只能算 90 分钟？** 08:00–09:40 横跨两节 45 分钟的课，中间有 10 分钟课间。系统按净空闲时长筛选，超过 20 分钟的间隔会把时段拆开。

| 候选时间 | 三人共同空闲 | 满足 90 分钟？ |
| --- | --- | --- |
| 周二 08:00–09:40 | 第 1、2 节，共 90 分钟 | 是 |
| 周二 14:05–15:45 | 第 6、7 节，共 90 分钟 | 是 |
| 周三 10:00–10:45 | 只有第 3 节，共 45 分钟 | 否 |

长按小程序里的时段卡片，复制到群里确认其他日程。定好时间后，发布者可以让三人分别交报告，逐份验收。下次组会重开任务时，上轮的分工、提交和反馈仍可查阅。

<details>
<summary><strong>查看个人课表、成果验收和工作关系图</strong></summary>

### 同一份课表，按周或按天查看

林小满周二上午 10:00 才有课。在网页上维护整周课表，出门前用小程序查看当天教室。

<p align="center">
  <a href="assets/screenshots/schedule.png"><img src="assets/screenshots/schedule.png" width="67%" alt="网页版第 18 周个人课表，周二上午 10 点有概率论" /></a>
  <a href="assets/screenshots/mini-schedule.png"><img src="assets/screenshots/mini-schedule.png" width="29%" alt="微信小程序按时间列出周二的概率论、计算机网络和科技英语" /></a>
</p>

### 逐份验收组会报告

程一舟的报告已通过。苏青禾发现了四处标注分歧，发布者正在写反馈，请对方补充对照表。每份报告都有独立的版本和验收状态。

![两份报告分别显示待验收和已通过，发布者可以填写反馈、通过或打回](assets/screenshots/review.png)

### 从成员追溯分工

点选林小满，可以看到她参加的小组、发布的任务、承担的工作和相关记录。图中只展示有记录支持的关系，未开启模型分析。

![工作关系图高亮林小满的关联节点，左侧列出小组、工作记录与任务轮次](assets/screenshots/graph.png)

</details>

> 所有截图均使用虚构成员、课表与任务。网页截图来自本地隔离实例，小程序截图来自微信开发者工具模拟器。空闲结果只考虑已录入的课程。

## 网页版与微信小程序

| 使用场景 | [网页版](https://schedule.henubci.cn) | [微信小程序 · 配置指南](miniprogram/README.md) |
| --- | --- | --- |
| 👤 加入实验室 | 注册账号，使用学号登录 | 使用已有账号，可绑定微信快捷登录 |
| 📚 整理课表 | 手动编辑，或从表格、河大教务、图片导入，预览后确认 | 查看上课状态，滑动切日，检查新课表内的冲突 |
| 🕒 约组会 | 管理小组、叠加课表、按时段找人 | 搜索成员、筛选共同空闲、查看本周推荐 |
| 📋 推进任务 | 发布公开或指定任务，分配工作，验收成果 | 从个人工作台和任务日历跟进截止日期，提交成果、查看附件、验收或退回 |
| 💬 查看反馈 | 查看站内消息，批量清理已读通知 | 按任务检索消息，跳到对应轮次，可订阅微信提醒 |
| 📝 记录进展 | 维护个人记录，通过关系图查看协作来源 | 更新进展，回顾本人历史和成员近期工作 |
| 🤖 AI 助手 | 内置 AI 助手与写入确认、6 类业务卡片、会话持久化与临时对话（支持四套主题） | 内置只读助手，支持 8 个工具入口、同账号历史与临时对话 |

**微信小程序 1.0.6** · [下载源码与 SHA-256 校验文件](https://github.com/lizhuofan-curry/lab-schedule/releases/tag/wechat-v1.0.6)

小程序的 15 个页面统一使用网站暖色主题。登录后从 **我的 → AI 助手** 进入，默认仅查实验室，查询课表、共同空闲、任务和消息时不调用外部模型。可主动切换到智能选工具或通用问答。临时对话不保存历史，模型调用仍计入额度。写入操作请前往相应业务页面。

在微信右上角点 **「···」** 即可转发给朋友或分享到朋友圈。好友收到统一封面的卡片，朋友圈预览只展示应用介绍。分享时不会附上当前页面截图、成员信息或任务编号。接收者按自己的登录状态和权限使用小程序。

课表按北京时间显示当前课程和下一节课。任务页按本人工作台数据展示即将截止和待验收的事项。动态卡片由本地规则生成，使用现有接口，不调用模型。在「共同空闲」可一次勾选多人，点选时段对比净时长。点 **查找本周最佳时段**，每天取最长的一段，最多推荐 3 天。轻点定位日期，长按复制单条或本组结果。「我的课表 → 导入检查」只预览当前学期，写入课表请使用网页端。

> [!IMPORTANT]
> 小程序源码默认连接正式站。两端共用业务数据和消息已读状态。开发测试前，请按[小程序配置指南](miniprogram/README.md)切换到隔离环境，使用虚构数据。

## 核心技术与实现

| 问题 | 实现方式 | 源码与验证 |
| --- | --- | --- |
| 如何找到全员都能参加的时段？ | 按教学周处理单双周课程，合并所有人的占用节次，取剩余的连续区间，再扣除课间。 | [空闲算法](web/src/lib/availability-types.ts) · [跨端样例](contracts/meeting-v1.json) |
| 课表图片识别错了怎么办？ | Tesseract.js 识别中文课表，先生成可检查的草稿。本人确认后才写入，整表导入保留版本。 | [OCR](web/src/lib/image-ocr-service.ts) · [课表导入](web/src/lib/schedule-import-service.ts) |
| 如何避免误验旧稿？ | 按轮次和执行人区分成果，验收时核对最新版本。重开任务保留历史，旧成果不计入新一轮。 | [任务服务](web/src/lib/task-service.ts) · [集成测试](web/test/tasks.integration.test.mts) |
| AI 客户端能直接修改数据吗？ | 可选的 [HenuBCI-MCP](https://github.com/lizhuofan-curry/HenuBCI-MCP) 可生成变更预览。本人须在独立登录会话中确认，服务端执行前重新校验。 | [操作与确认](web/src/lib/mcp-operations.ts) · [权限测试](web/test/mcp-operations.integration.test.mts) |
| 如何判断两条工作记录是否相关？ | 关系图区分原始记录与可选的 DeepSeek 推断。可以回看关联依据、反馈误判，数据变化后旧推断失效。 | [图谱规则](web/src/lib/graph-rules.ts) · [内容分析](web/src/lib/graph-analysis-service.ts) |

## 成员权限与数据

- **游客**可查看脱敏课表、共同空闲、小组和受限任务列表，无法查看任务详情、附件、个人工作记录或消息。
- **注册成员**权限平等，没有管理员角色。成员可看其他成员的课表，只能修改本人的课程和工作记录。其他成员的工作页展示进行中、暂停和最近 7 天内完成的记录。
- **任务发布者**管理并验收自己的任务。当前执行成员按分工提交成果。附件按权限下载，清理本人已读消息不影响任务、成果或附件。

<details>
<summary><strong>查看工作关系图的操作与数据来源</strong></summary>

启用后，已登录的有效成员可访问 `/graph`，查看成员、小组、任务和工作记录之间的关系。滚轮或双指缩放，拖动画布或节点，点选节点查看来源。右上角可搜索、筛选、调整配色和布局。

- 实线表示有记录支持的联系。同课关系要求当学期课程名、时间和教室一致且周次相交，无法据此判断实际出勤。
- 虚线表示可选的 DeepSeek 内容关联。点击可核对理由和两端的文字依据，也可反馈「不准确」。
- 关系图的来源页可读现存历史记录，不扩大普通成员页的查看范围。删除来源或数据版本变化后，旧关联结果失效。

</details>

<a id="local"></a>

## 本地运行

准备 **Node.js 24** 和 **PostgreSQL 17**，创建独立的空数据库。从仓库根目录进入网页项目。

```bash
cd web
npm ci
cp .env.example .env
```

在 `web/.env` 配置 `DATABASE_URL`、`BETTER_AUTH_SECRET`、`BETTER_AUTH_URL` 和 `NEXT_PUBLIC_APP_URL`。确认所用数据库是新建的本地库。初始化脚本会设置当前学期和节次，已有实例请先查看[部署与备份指南](docs/04-DEPLOYMENT.md)。

```bash
node --env-file=.env node_modules/drizzle-kit/bin.cjs migrate
node --env-file=.env scripts/seed-initial-data.mjs
npm run dev
```

打开 [localhost:3000](http://localhost:3000)。用两个虚构账号分别录入课程，再到「找共同空闲 → 查共同空闲」选中两人。无需配置教务系统、模型或统计服务。

<details>
<summary><strong>可选配置与数据处理说明</strong></summary>

- [河大教务同步](docs/08-河大教务系统接口.md)仅允许本人学号。教务密码、课表图片和 OCR 原文不持久化。图片识别生成临时草稿，需本人确认才会写入。
- [MCP 变更预览与确认](docs/03-API.md)默认关闭。自托管时按文档配置 `MCP_TASK_WRITES=1` 和独立确认会话。
- [微信一次性任务提醒](docs/WECHAT-REMINDERS.md)默认关闭，可分别订阅指派、截止、交付和验收提醒。站内消息独立保留。
- [工作关系图](docs/prd/11-PRD-v3.md)与[内容关联](docs/prd/12-PRD-v3.1.md)的开关彼此独立，默认都关闭。只启用图谱时设置 `V3_GRAPH_ENABLED=1`，保留 `V3_ANALYSIS_ENABLED=0`。启用分析前请使用独立的 `DEEPSEEK_API_KEY` 和 `DEEPSEEK_MODEL` 验证配置，再打开分析开关并重启。
- [自托管 Umami](docs/04-DEPLOYMENT.md)统计启用后的访问和主要交互，发送前移除 URL 查询参数和业务编号，不采集姓名、学号或业务正文。
- [统计看板](analytics/README.md)独立部署，汇总网站和小程序浏览趋势。仅看板所有者可查看按成员统计的模型调用指标，不采集对话正文。

</details>

## 开发与验证

[网页端](web/)使用 Next.js App Router、TypeScript、Tailwind CSS、Better Auth、Drizzle ORM 和 PostgreSQL。[微信小程序](miniprogram/)使用原生 WXML、WXSS 和 JavaScript。部署使用 Docker Compose 和 Caddy。

在 `web/` 目录运行以下检查。

```bash
npm run lint
npm test
node --test ../tests/wechat-*.test.cjs
npm run build
```

**集成测试会清空测试表。** 请先按[贡献指南](CONTRIBUTING.md)配置可清空的本机测试库 `127.0.0.1:5433/schedule_test`，再执行 `npm run test:integration`。不要连接或转发到正式库。

<details>
<summary><strong>浏览器测试与容器交付</strong></summary>

先完成生产构建。助手浏览器测试读取进程环境中的 `ASSISTANT_TEST_PGPORT` 和 `POSTGRES_PASSWORD`，只连接 `127.0.0.1` 上可建库的独立 PostgreSQL 测试实例。进入 `web/` 运行 `npm run test:assistant-browser`。默认使用 Playwright Chromium，已安装 Chrome 时可设置 `ASSISTANT_TEST_CHROME=1`。脚本创建随机数据库，在本机临时端口启动刚构建的应用，用合成成员验证桌面与手机视口，结束后删除独立测试库。无需模型密钥。

任务和关系图浏览器测试使用独立的本地 PostgreSQL 服务（`127.0.0.1:5433`）和 `web/.env` 中的 `POSTGRES_PASSWORD`。任务测试还会在 [Docker Compose](web/compose.yaml) 的 `db` 服务中执行备份与恢复。脚本默认使用 Edge，以下 PowerShell 示例使用已安装的 Chrome。

```powershell
$env:PLAYWRIGHT_BROWSER_CHANNEL = "chrome"
$env:NEXT_DIST_DIR = ".next"
npm run test:tasks-browser
npm run test:graph-browser
```

[CI](.github/workflows/ci.yml)执行代码检查、依赖审计、单元测试、小程序测试、构建、助手浏览器测试和 PostgreSQL 集成测试。[容器交付工作流](.github/workflows/container-delivery.yml)发布镜像，不会自动部署服务器。部署前备份数据库与附件，保留数据卷。

</details>

## 文档导航

完整目录见[文档总索引](docs/README.md)。

| 入口 | 相关文档 |
| --- | --- |
| 产品与协作 | [课表与空闲](docs/prd/01-PRD.md) · [任务与工作记录](docs/prd/09-PRD-v2.md) · [消息清理](docs/prd/10-PRD-v2.2.md) |
| 架构与接口 | [系统架构](docs/05-ARCHITECTURE.md) · [API](docs/03-API.md) · [数据库](docs/02-DATABASE.md) · [ER 图](docs/06-ER_DIAGRAM.md) |
| 运维与进度 | [部署与恢复](docs/04-DEPLOYMENT.md) · [项目进度与验收记录](docs/07-TASKS.md) · [版本发布](https://github.com/lizhuofan-curry/lab-schedule/releases) |
| 开发约束 | [协作规则](AGENTS.md) · [任务设计决策](docs/prd/09-v2-grill-decision-packet.yaml) · [关系图设计决策](docs/prd/12-v3.1-grill-decision-packet.yaml) |

欢迎用中文或英文提交 Issue 和 PR。可以从[贡献指南](CONTRIBUTING.md)、[空闲计算测试](web/src/lib/availability-types.test.ts)和[权限测试](web/test/permissions.integration.test.mts)开始。

[Apache License 2.0](LICENSE) · [NOTICE](NOTICE)
