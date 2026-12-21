<div align="center">
  <img src="assets/repository-icon.svg" width="84" alt="HenuBCI 标志" />
  <h1>HenuBCI</h1>
  <p><strong>高校实验室的自托管协作平台</strong></p>
  <p>对照课表找出大家都有空的时间，安排组会，跟进每一轮任务与验收。</p>
  <p>Self-hosted scheduling and task collaboration for university labs.</p>
  <p>
    <a href="https://github.com/lizhuofan-curry/lab-schedule/actions/workflows/ci.yml"><img src="https://github.com/lizhuofan-curry/lab-schedule/actions/workflows/ci.yml/badge.svg?branch=main" alt="主分支 CI" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-28538c" alt="Apache 2.0" /></a>
  </p>
  <p>
    <a href="https://schedule.henubci.cn">打开网页版</a> ·
    <a href="https://github.com/lizhuofan-curry/lab-schedule/releases/tag/wechat-v1.0.4-preview.1">微信小程序预览包</a> ·
    <a href="https://github.com/lizhuofan-curry/HenuBCI-MCP">AI 客户端与终端</a> ·
    <a href="#local">本地运行</a> ·
    <a href="docs/04-DEPLOYMENT.md">自托管部署</a> ·
    <a href="CONTRIBUTING.md">参与贡献</a>
  </p>
</div>

## 🗓️ 下周组会，哪天能凑齐 90 分钟？

假设三名同学都有课，想在组会前交齐报告。先选人和教学周，再筛选「至少 90 分钟」。系统按实际周次处理单双周课程，扣除课间休息，分开的空闲时段不会拼在一起。

| 示例时段 | 三人共同空闲 | 筛选结果 |
| --- | --- | --- |
| 周二 08:00–09:40 | 第 1、2 节，净空闲 90 分钟 | ✅ 可以安排 |
| 周三 10:00–10:45 | 第 3 节，净空闲 45 分钟 | 时长不足 |

确定时间后，长按小程序里的时段卡片就能复制结果发到群里。发布者可以给三人分别安排任务，逐份验收报告。需要返工时，上一轮的分工、提交和反馈仍可追溯。

> 示例使用虚构课表。空闲结果只考虑已录入的课程，安排前请和成员确认其他日程。

## 网页版与微信小程序

| 使用场景 | [网页版](https://schedule.henubci.cn) | [微信小程序 · 源码预览版](miniprogram/README.md) |
| --- | --- | --- |
| 👤 加入实验室 | 注册账号，使用学号登录 | 使用已有账号，可绑定微信快捷登录 |
| 📚 整理课表 | 手动编辑，或从表格、河大教务、图片导入，预览后确认 | 查看上课状态，滑动切日，检查新课表内的冲突 |
| 🕒 约组会 | 管理小组、叠加课表、按时段找人 | 搜索成员、筛选共同空闲、查看本周推荐 |
| 📋 推进任务 | 发布公开或指定任务，分配工作，验收成果 | 从个人工作台和任务日历跟进截止日期，提交成果、查看附件、验收或退回 |
| 💬 查看反馈 | 查看站内消息，批量清理已读通知 | 按任务检索消息，跳到对应轮次，可订阅微信提醒 |
| 📝 记录进展 | 维护个人记录，通过关系图查看协作来源 | 更新进展，回顾本人历史和成员近期工作 |

**微信小程序 1.0.4-preview.1** 提供[源码下载与校验文件](https://github.com/lizhuofan-curry/lab-schedule/releases/tag/wechat-v1.0.4-preview.1)。在「共同空闲」点 **查找本周最佳时段**，每天取最长的一段，最多推荐 3 天。轻点定位日期，长按复制单条或本组结果。「我的课表 → 导入检查」只预览当前学期，写入课表请使用网页端。

> [!IMPORTANT]
> 小程序源码默认连接正式站。两端共用业务数据和消息已读状态。开发测试前，请按[小程序配置指南](miniprogram/README.md)切换到隔离环境，使用虚构数据。

### 成员权限与数据

- **游客**可查看脱敏课表、共同空闲、小组和受限任务列表，无法查看任务详情、附件、个人工作记录或消息。
- **注册成员**权限平等，没有管理员角色。成员可看其他成员的课表，只能修改本人的课程和工作记录。其他成员的工作页展示进行中、暂停和最近 7 天内完成的记录。
- **任务发布者**管理并验收自己的任务。当前执行成员按分工提交成果。附件按权限下载，清理本人已读消息不影响任务、成果或附件。

<details>
<summary><strong>查看工作关系图的操作与数据来源</strong></summary>

启用后，已登录的有效成员可以查看成员、小组、任务和工作记录之间的关系。滚轮或双指缩放，拖动画布或节点，点选节点查看来源。右上角可搜索、筛选、调整配色和布局。

- 实线表示有记录支持的联系。同课关系要求当学期课程名、时间和教室一致且周次相交，无法据此判断实际出勤。
- 虚线表示可选的 DeepSeek 内容关联。点击可核对理由和两端的文字依据，也可反馈「不准确」。
- 关系图的来源页可读现存历史记录，不扩大普通成员页的查看范围。删除来源或数据版本变化后，旧关联结果失效。

</details>

<a id="local"></a>

## 🚀 本地运行

准备 **Node.js 24** 和 **PostgreSQL 17**，创建独立的空数据库。从仓库根目录进入网页项目。

```bash
cd web
npm ci
cp .env.example .env
```

在本机 `.env` 配置 `DATABASE_URL`、`BETTER_AUTH_SECRET`、`BETTER_AUTH_URL` 和 `NEXT_PUBLIC_APP_URL`。确认所用数据库是新建的本地库。初始化脚本会设置当前学期和节次，已有实例请先查看[部署与备份指南](docs/04-DEPLOYMENT.md)。

```bash
node --env-file=.env node_modules/drizzle-kit/bin.cjs migrate
node --env-file=.env scripts/seed-initial-data.mjs
npm run dev
```

打开 [localhost:3000](http://localhost:3000)。先用表格或手动录入体验课表与空闲查询，无需配置教务系统、模型或统计服务。

<details>
<summary><strong>按需启用教务同步、图片识别、微信提醒、关系图与访问统计</strong></summary>

- [河大教务同步](docs/08-河大教务系统接口.md)仅允许本人学号。教务密码、课表图片和 OCR 原文不持久化。图片识别生成临时草稿，需本人确认才会写入。
- [微信一次性任务提醒](docs/WECHAT-REMINDERS.md)默认关闭，可分别订阅指派、截止、交付和验收提醒。站内消息独立保留。
- [工作关系图](docs/11-PRD-v3.md)与[内容关联](docs/12-PRD-v3.1.md)的开关彼此独立，默认都关闭。只启用图谱时设置 `V3_GRAPH_ENABLED=1`，保留 `V3_ANALYSIS_ENABLED=0`。启用分析前请使用独立的 `DEEPSEEK_API_KEY` 和 `DEEPSEEK_MODEL` 验证配置，再打开分析开关并重启。
- [自托管 Umami](docs/04-DEPLOYMENT.md)统计启用后的访问和主要交互，发送前移除 URL 查询参数和业务编号，不采集姓名、学号或业务正文。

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

安装 Playwright Chromium，指定已构建目录。以下示例使用 PowerShell。

```powershell
npx playwright install chromium
$env:NEXT_DIST_DIR = ".next"
npm run test:tasks-browser
npm run test:graph-browser
```

[CI](.github/workflows/ci.yml)执行代码检查、依赖审计、单元测试、小程序测试、构建和 PostgreSQL 集成测试。[容器交付工作流](.github/workflows/container-delivery.yml)发布镜像，不会自动部署服务器。部署前备份数据库与附件，保留数据卷。

</details>

## 📖 文档导航

| 入口 | 相关文档 |
| --- | --- |
| 产品与协作 | [课表与空闲](docs/01-PRD.md) · [任务与工作记录](docs/09-PRD-v2.md) · [消息清理](docs/10-PRD-v2.2.md) |
| 架构与接口 | [系统架构](docs/05-ARCHITECTURE.md) · [API](docs/03-API.md) · [数据库](docs/02-DATABASE.md) · [ER 图](docs/06-ER_DIAGRAM.md) |
| 运维与进度 | [部署与恢复](docs/04-DEPLOYMENT.md) · [项目进度与验收记录](docs/07-TASKS.md) · [版本发布](https://github.com/lizhuofan-curry/lab-schedule/releases) |
| 开发约束 | [协作规则](AGENTS.md) · [任务设计决策](docs/09-v2-grill-decision-packet.yaml) · [关系图设计决策](docs/12-v3.1-grill-decision-packet.yaml) |

Contributions are welcome in English or Chinese. Start with the [contributing guide](CONTRIBUTING.md), [availability tests](web/src/lib/availability-types.test.ts) and [permission tests](web/test/permissions.integration.test.mts).

[Apache License 2.0](LICENSE) · [NOTICE](NOTICE)
