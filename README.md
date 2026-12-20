<div align="center">
<img src="assets/repository-icon.svg" alt="HenuBCI" width="88" />

# HenuBCI

高校实验室的自托管协作平台。用网页版维护课表与小组，用微信小程序查空闲、交成果、看反馈。

A self-hosted workspace for university labs, with a web app and a WeChat Mini Program preview.

[微信小程序预览版](miniprogram/README.md) · [贡献指南](CONTRIBUTING.md) · [在线使用](https://schedule.henubci.cn) · [项目进度](docs/07-TASKS.md) · [部署指南](docs/04-DEPLOYMENT.md)
</div>

## HenuBCI 能做什么

HenuBCI 是面向实验室与课题组的自托管协作平台。成员可以查看彼此的课表、找到共同空闲、组织项目小组，再通过任务、成果与工作记录持续交流进展。工作关系图提供另一个入口：从一个成员出发，查看他参与的小组、承担的任务及已有工作来源。

没有管理员角色。所有注册成员权限平等，自己的课程与工作自己维护，任务由发布者管理和验收。

| 场景 | 使用方式 |
| --- | --- |
| 约讨论、安排实验 | 查看成员课表，查询多人共同空闲；小组课表可叠加查看 |
| 整理个人课表 | 手动编辑，或从表格、河大教务、课表图片导入；确认预览后才写入 |
| 推进课题协作 | 创建公开或指定任务，提交成果、上传资料，由发布者验收 |
| 分享当前进展 | 发布“正在做的事”，保留进行中、暂停及完成记录 |
| 了解工作联系 | 在沉浸式关系图中浏览成员、小组、任务、工作记录与来源 |

## 在网页和微信之间协作

| 想做什么 | 网页版 | 微信小程序预览版 |
| --- | --- | --- |
| 加入实验室 | 注册账号，使用学号登录 | 使用已有账号登录，在「我的」绑定微信后可快捷登录 |
| 安排组会 | 导入和编辑课表，管理小组，按时段找人 | 切换成员查看当天课程，选择多人查询共同空闲 |
| 跟进任务 | 发布任务、管理分工、验收成果、追溯变更 | 发布与领取任务，提交成果，查看附件，退回或通过验收 |
| 查看反馈 | 打开站内消息，查看任务进展 | 从「我的 → 消息中心」筛选未读，跳到消息对应的任务轮次 |
| 记录工作 | 管理个人记录，查看成员近期工作和承担的任务 | 更新个人进展，查看本人历史和成员近期记录 |

**微信小程序仍处于预发布阶段。** 1.0.4 候选版支持查看上课状态、滑动切日、搜索成员、筛选与推荐共同空闲时段、长按复制和导入前冲突检查。 [下载预发布源码](https://github.com/lizhuofan-curry/lab-schedule/releases/tag/wechat-v1.0.4-preview.1) · [配置与运行](miniprogram/README.md)。连接同一后端时，两端共享业务数据和消息已读状态。站内消息照常保留。可选的[微信一次性提醒](docs/WECHAT-REMINDERS.md)默认关闭，支持指派、截止、成果交付和验收。

## 从安排组会到验收成果

假设一个小组要在下周安排组会，并在会前收齐实验报告。

1. 成员分别预览并确认自己的课表。选择目标日期和参会成员，查询连续两节的共同空闲，避免把单双周课程算到错误的日期。
2. 发布者创建指定任务，填写个人分工和截止日期。成员在任务中提交报告，发布者逐份验收。
3. 已有提交后若要切换交付方式，发布者需确认开启新一轮，保留上一轮的分工和成果。附件按任务权限访问，游客无法读取报告。

这是一个示例流程。体验写入功能请使用自己的本地实例和虚构数据。自托管时可先使用表格导入，无需接入校内教务系统、模型服务或访问统计。

## For contributors

Start with [local setup and checks](CONTRIBUTING.md). The [availability tests](web/src/lib/availability-types.test.ts) show how alternating weeks and consecutive periods work. The [permission tests](web/test/permissions.integration.test.mts) cover shared read access and owner-only edits. See the [maintenance log](docs/07-TASKS.md) for deployment and verification history.

## 网页版已有功能

| 功能 | 状态 |
| --- | --- |
| 注册登录、游客只读、本人课程、成员课表、共同空闲 | 已上线 |
| Excel/CSV、复制表格、河大同步、图片识别与只读版本 | 已上线 |
| 项目小组、成员管理、小组叠加课表 | 已上线 |
| 公开/指定任务、成果验收、多轮历史、私有附件及预览 | 已上线 |
| 正在做的事、近期任务、站内消息与指派提醒 | 已上线 |
| v2.2 已读消息多选/一键清理 | 已上线 |
| V3.1 沉浸式2D工作关系图、历史来源、精确同课关系 | 已上线 |
| DeepSeek 工作／任务内容关联与纠错反馈 | 已上线，正式自动分析已开启；模型联系可核对两端依据并反馈 |

独立Umami访问统计已接入，提供私有登录面板。

Jev 候选推荐已取消；3D关系图为后续计划。完整进度与验收证据统一见[任务清单](docs/07-TASKS.md)。

## 沉浸式工作关系图

进入关系图后，整页作为画布使用。节点从紧凑布局自然展开并逐渐稳定，连接较多的节点更大；不通过虚构关系让图谱看起来更密集。

| 操作 | 效果 |
| --- | --- |
| 鼠标滚轮／手机双指 | 缩放画布 |
| 拖动空白处 | 移动画布 |
| 按住节点拖动 | 调整节点位置，相邻节点自然响应，不选中文字 |
| 悬停或选中节点 | 高亮相连的细线与节点，查看来源详情 |
| 右上角设置 | 搜索及筛选范围，调整配色、节点大小、线宽与布局力度，重播展开动画 |

节点大小桌面默认1.7倍，手机窄屏默认0.8倍，可在设置中调整。默认配色为成员绿色、工作记录红色、任务紫色、小组橙色。文字位于连线上方，节点保留完整圆形；普通关系采用浅灰细线，关联高亮采用紫色。

**关系有明确来源。** 已知成员、小组、任务和工作记录的关系使用实线；当前学期课程名称、时间、教室一致且周次相交时，可形成同课关系，这不代表实际到课。DeepSeek根据进行中／暂停工作和进行中任务分析内容联系，以虚线呈现；点击可核对理由和两端文字依据，也可提交“不准确”反馈。没有充分依据时，不为增加连线数量强行建立关系。

图谱与来源仅对已登录的启用成员开放，允许查看现存历史来源。它不会扩大原成员页的近期工作读取范围，也不会赋予修改他人记录的权限。删除来源或数据版本变化后，旧关联结果失效。

## 访问与权限

| 身份 | 可以查看 | 可以维护 |
| --- | --- | --- |
| 游客 | 脱敏课表、共同空闲、小组及受限任务列表 | 无写入权限 |
| 注册成员 | 成员课表、小组、任务详情、允许范围内的工作与关系图 | 本人课程、本人工作及本人发布的任务；按任务身份提交成果 |

私有附件下载须鉴权，不放入公开目录。消息清理只删除本人已读通知，不删除任务、成果、附件或业务历史。

成员只能修改本人课程和工作记录；仅发布者管理、验收自己的任务。游客只能查看脱敏课表、小组、空闲结果和受限任务列表。

## 本地运行

需要Node.js 24、PostgreSQL 17。从项目根目录执行：

```bash
cd web
npm ci
cp .env.example .env
# 填写数据库及认证配置
npm run db:migrate
npm run db:seed
npm run dev
```

打开`http://localhost:3000`。千问识别可选；所有导入先预览，再由本人确认。图片和教务密码不持久化。

`.env.example`仅是模板，请在本地`.env`填写数据库、认证及所需服务配置，真实密钥不要提交Git。关系图与自动分析采用独立开关，代码默认均关闭：

```dotenv
V3_GRAPH_ENABLED=1
V3_ANALYSIS_ENABLED=0
```

上述配置用于本地开启关系图并保留自动分析关闭。正式站已配置独立DeepSeek凭据，图谱和自动分析均开启；本地如需启用分析，先填写`DEEPSEEK_API_KEY`与`DEEPSEEK_MODEL`，完成验收后将`V3_ANALYSIS_ENABLED`设为`1`并重启服务。配置与分析启用条件见[V3.1需求](docs/12-PRD-v3.1.md)，不要复用图片识别凭据。

## 验证与部署

```bash
npm run lint
npm test
npm run test:integration
npm run build
```

以上命令在`web/`运行。集成与浏览器测试需要本地隔离 PostgreSQL（`127.0.0.1:5433`）及`POSTGRES_PASSWORD`配置，不应指向正式数据库。浏览器检查还需安装 Playwright Chromium，并指定已构建目录，例如在 PowerShell 中运行：

```powershell
npx playwright install chromium
$env:NEXT_DIST_DIR = ".next"
npm run test:tasks-browser
npm run test:graph-browser
```

GitHub CI执行代码检查、单元测试、生产构建和PostgreSQL集成测试；本地构建、CI通过及正式部署验收是不同验证阶段。最新测试数量和证据见[任务清单](docs/07-TASKS.md)。

正式站使用 Docker Compose 和 Caddy HTTPS。本地/CI构建Linux镜像，服务器只加载运行；发布前备份数据库及附件，禁止删除数据卷。CI检查代码；容器交付工作流发布镜像，不自动部署服务器。

## 目录与文档

源码沿用`web/src/app`、`components`、`lib`、`db`；测试在`web/test`，迁移在`web/drizzle`，运维脚本在`web/scripts`。

技术栈：Next.js App Router、TypeScript、Tailwind CSS、Better Auth、PostgreSQL、Drizzle ORM、Docker Compose与Caddy。登录使用学号，内部兼容邮箱不对用户展示。

| 文档 | 内容 |
| --- | --- |
| [AGENTS.md](AGENTS.md) | 开发约束与权限底线 |
| [01 产品需求](docs/01-PRD.md) | 课表、空闲、导入、小组及BR规则 |
| [02 数据库](docs/02-DATABASE.md) / [06 ER图](docs/06-ER_DIAGRAM.md) | 表、约束、关系和事务 |
| [03 API](docs/03-API.md) | 路径、输入、权限和错误 |
| [04 部署](docs/04-DEPLOYMENT.md) / [05 架构](docs/05-ARCHITECTURE.md) | 发布、备份恢复及代码职责 |
| [07 任务清单](docs/07-TASKS.md) | 当前进度、待办和验收证据 |
| [08 河大接口](docs/08-河大教务系统接口.md) | 只读同步流程与安全限制 |
| [09 v2需求](docs/09-PRD-v2.md) | 任务、工作展示和资料预览 |
| [10 v2.2需求](docs/10-PRD-v2.2.md) | 已读消息清理 |
| [11 V3需求](docs/11-PRD-v3.md) | 2D工作关系图与来源权限 |
| [12 V3.1需求](docs/12-PRD-v3.1.md) | DeepSeek工作／任务内容关联、同课关系及质量验收 |
| [需求决策包](docs/09-v2-grill-decision-packet.yaml) | 最终决策、默认及延期事项 |
| [V3.1决策包](docs/12-v3.1-grill-decision-packet.yaml) | 内容关联、同课范围及人工验收决策 |

不提供管理员角色、自动指派、课表版本回退、调休补课或站外通知。密钥、真实成员数据及备份不得提交仓库。

本项目使用[Apache License 2.0](LICENSE)。

## 访问统计

可选自托管Umami提供独立登录面板，查看浏览量、匿名访客估算、页面类别和主要导航／关系图设置／创建任务点击。只统计启用后的访问，不采集姓名、学号或业务正文；URL查询参数及具体业务编号在发送前移除。接入开关和独立数据库、备份、回退方法见[部署指南](docs/04-DEPLOYMENT.md)。
