<div align="center">
  <p><a href="README.md">简体中文</a> · <strong>English</strong></p>
  <img src="assets/repository-icon.svg" width="84" alt="HenuBCI logo" />
  <h1>HenuBCI</h1>
  <p><strong>Self-hosted scheduling and task management for university labs</strong></p>
  <p>Find a meeting time that fits everyone's classes, assign work, and review each member's report across revisions.</p>
  <p>
    <a href="https://github.com/lizhuofan-curry/lab-schedule/actions/workflows/ci.yml"><img src="https://github.com/lizhuofan-curry/lab-schedule/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI on main" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache_2.0-28538c" alt="Apache 2.0" /></a>
  </p>
  <p>
    <a href="https://schedule.henubci.cn">Web app</a> ·
    <a href="https://github.com/lizhuofan-curry/lab-schedule/releases/tag/wechat-v1.0.6">WeChat source</a> ·
    <a href="https://github.com/lizhuofan-curry/HenuBCI-MCP">MCP and CLI</a> ·
    <a href="#local">Run locally</a> ·
    <a href="docs/04-DEPLOYMENT.md">Self-hosting</a> ·
    <a href="CONTRIBUTING.md">Contribute</a>
  </p>
</div>

## AI assistant & connections

> **Web assistant** Lab tools show results and explanations in the current conversation and preserve unsent drafts. Active registered members can use general chat and automatic tool selection when configured. Creating tasks, recording personal progress and marking personal notifications as read each require explicit confirmation. Self-hosted installations disable writes by default.

> **External MCP** Remote MCP queries require user consent and are limited to designated test networks. Remote task writes and the public plugin index remain disabled. Store DSH tokens only in the credential manager.

- **Built-in web AI assistant**: Signed-in members can query personal timetables, shared availability, active tasks, project groups, unread notifications, and weekly reports at `/assistant` with **6 structured business cards** (one-click copy for reports/meeting notices, quick follow-ups, and graceful Markdown fallback), paired with **4 themes** (White, Warm Paper, Ink Yellow, and Night Blue).
- **Persistence, privacy, and anti-proxy hardening**: Supports PostgreSQL cross-device conversation sync (pin, search, rename) and an **ephemeral chat mode** that never persists history, alongside a global daily budget circuit breaker, IP + account rate limiting with temporary cooldowns, `Sec-Fetch-Site` same-origin checks, and an optional allowlist. External model limits never block in-app read-only queries.
- **External MCP clients**: On a site with remote queries enabled, sign in, open the AI connection center (AI 接入中心), and choose your client. Add the address or configuration in the client's MCP settings and authorize access. Try “What classes do I have today?” or “Which tasks are due in the next 24 hours?” Members do not need to install HenuBCI on their computers.

The companion [HenuBCI MCP v0.13.0](https://github.com/lizhuofan-curry/HenuBCI-MCP/releases/tag/v0.13.0) ([repository](https://github.com/lizhuofan-curry/HenuBCI-MCP)) includes [client instructions](https://github.com/lizhuofan-curry/HenuBCI-MCP/blob/main/docs/clients/CONNECT.md) and an [isolated setup checklist](https://github.com/lizhuofan-curry/HenuBCI-MCP/blob/main/docs/maintainers/REMOTE-DEPLOY.md). Compatibility: `HenuBCI-MCP v0.13.0 ↔ lab-schedule main`. Remote access, task writes and temporary chat permissions are off by default.

## When can everyone meet for 90 minutes next week?

Three students in a literature search group want to meet on Tuesday. Select their group, choose teaching week 18, and set the minimum free time (至少空闲) to **90 minutes**. Both the web app and the WeChat Mini Program find two times that work.

<p align="center">
  <a href="assets/screenshots/availability.png"><img src="assets/screenshots/availability.png" width="74%" alt="Web app showing three students selected and two shared openings on Tuesday" /></a>
  <a href="assets/screenshots/mini-free.png"><img src="assets/screenshots/mini-free.png" width="23%" alt="WeChat showing the same two openings with a long-press option to copy a time" /></a>
</p>

**Why does a 100-minute window count as 90 minutes?** The 08:00–09:40 window spans two 45-minute class periods and a 10-minute break. HenuBCI counts only the class periods. A break longer than 20 minutes splits the window in two.

| Candidate time | Shared free time | Meets the 90-minute minimum? |
| --- | --- | --- |
| Tue 08:00–09:40 | Periods 1 and 2, 90 minutes | Yes |
| Tue 14:05–15:45 | Periods 6 and 7, 90 minutes | Yes |
| Wed 10:00–10:45 | Period 3 only, 45 minutes | No |

Long-press a slot in WeChat to copy it into the group chat and check for other commitments. Once the group agrees, the task owner can request a report from each student and review them separately. Reopening the task for the next meeting preserves the previous round's assignments, submissions, and feedback.

<details>
<summary><strong>See the timetable, report reviews, and collaboration graph</strong></summary>

### One timetable, two views

Lin Xiaoman's first class on Tuesday starts at 10:00. She can edit her week on the web and check today's rooms in WeChat.

<p align="center">
  <a href="assets/screenshots/schedule.png"><img src="assets/screenshots/schedule.png" width="67%" alt="Weekly timetable on the web with Probability at 10:00 on Tuesday" /></a>
  <a href="assets/screenshots/mini-schedule.png"><img src="assets/screenshots/mini-schedule.png" width="29%" alt="Tuesday in WeChat with Probability, Computer Networks, and Technical English" /></a>
</p>

### Review each report separately

Cheng Yizhou's report has been approved. Su Qinghe found four disagreements in the annotations. The reviewer is drafting a request for a comparison table. Each report has its own version and review status.

![One report awaiting review with a draft comment and another already approved](assets/screenshots/review.png)

### Trace a member's contributions

Select Lin Xiaoman to see her groups, tasks she created, assignments, and work logs. This view shows only links backed by records. Model analysis was disabled.

![The graph highlights Lin Xiaoman's connections and lists the source records on the left](assets/screenshots/graph.png)

</details>

> The interface is in Chinese. All people, timetables, and tasks shown here are fictional. Screenshots come from an isolated local web instance and the WeChat DevTools simulator. Availability reflects recorded classes only.

## Web app and WeChat Mini Program

| Activity | [Web app](https://schedule.henubci.cn) | [WeChat Mini Program setup](miniprogram/README.md) |
| --- | --- | --- |
| Join a lab | Register and sign in with a student ID | Use an existing account and optionally link WeChat |
| Manage classes | Edit manually or preview imports from a spreadsheet, Henan University's portal, or an image | Check class status, swipe between days, and preview conflicts in an incoming timetable |
| Plan meetings | Manage groups, overlay timetables, or find people free at a given time | Search for members, filter shared availability, and compare suggested times |
| Track tasks | Publish open or assigned tasks, distribute work, and review submissions | Track deadlines in the dashboard and calendar, submit work, view files, approve reports, or request changes |
| Follow up | Read notifications and clear read messages in bulk | Search by task, jump to a specific round, and opt in to WeChat reminders |
| Log progress | Maintain work logs and explore their connections in the graph | Update progress, review personal history, and see recent work by others |
| AI assistant | Built-in AI assistant with confirmed actions, 6 structured cards, synced history & ephemeral mode across 4 themes | Built-in read-only assistant with eight tool shortcuts, synced history and temporary chats |

**WeChat Mini Program 1.0.6** · [Download source and SHA-256 checksum](https://github.com/lizhuofan-curry/lab-schedule/releases/tag/wechat-v1.0.6)

All 15 pages use the warm theme from the website. Sign in and open **我的 → AI 助手**. By default, the assistant queries lab data without calling an external model. Members can switch to smart tool selection or general chat. Temporary chats stay out of history. Model calls still count toward the daily quota. Use the relevant app page to make changes.

Open **···** in WeChat to send a card to friends or share to Moments. Chat cards use a fixed cover, and the Moments preview shows a public introduction. Neither includes a screenshot of the current page, member details, or task IDs. Recipients use their own account or guest access.

The mini program builds contextual cards locally for class progress, task deadlines, reviews and available time. No model calls are involved. In **共同空闲** (shared availability), tap **查找本周最佳时段** to compare the longest remaining slot on each day of the selected week. The app suggests up to three days. Tap to jump to a date or long-press to copy one or more times. **我的课表 → 导入检查** only previews the current semester. Use the web app to save an import.

> [!IMPORTANT]
> The Mini Program source points to the live site by default. Both clients share data and message read status. Before testing, follow the [configuration guide](miniprogram/README.md) to switch to an isolated instance and use fictional data.

## How it works

| Question | Design | Code and tests |
| --- | --- | --- |
| How does the group find a time? | Resolve odd and even weeks, combine occupied periods across members, then find consecutive free periods and exclude breaks. | [Availability](web/src/lib/availability-types.ts) · [Shared examples](contracts/meeting-v1.json) |
| What if OCR misreads a class? | Tesseract.js reads Chinese timetable images into a draft. The member checks it before saving. Full imports create a version. | [OCR](web/src/lib/image-ocr-service.ts) · [Import service](web/src/lib/schedule-import-service.ts) |
| Can a reviewer approve a stale draft? | The server checks the latest submission for the current round and assignee. Earlier rounds remain visible but do not count toward completion. | [Task service](web/src/lib/task-service.ts) · [Integration tests](web/test/tasks.integration.test.mts) |
| Can an AI client make changes on its own? | The optional [HenuBCI-MCP](https://github.com/lizhuofan-curry/HenuBCI-MCP) integration prepares a preview. The same member must confirm in a separate signed-in session. The server rechecks the proposal before execution. | [Confirmation flow](web/src/lib/mcp-operations.ts) · [Permission tests](web/test/mcp-operations.integration.test.mts) |
| Why are two records connected? | The graph distinguishes recorded links from optional DeepSeek suggestions. Members can inspect the evidence and flag mistakes. Changes to the underlying data invalidate stale suggestions. | [Graph rules](web/src/lib/graph-rules.ts) · [Analysis](web/src/lib/graph-analysis-service.ts) |

## Access and data

- **Guests** can browse timetables with masked student IDs, shared availability, groups, and a limited task list. They cannot open task details, files, work logs, or messages.
- **Members** have equal permissions. There is no administrator role. Members can view each other's timetables and edit only their own classes and work logs. Other members' profiles show active and paused work, plus work completed in the past seven days.
- **Task owners** manage and review their own tasks. Current assignees submit work. The server checks file access. Clearing read notifications leaves tasks, reports, and files intact.

<details>
<summary><strong>Explore the graph and inspect its sources</strong></summary>

When enabled, signed-in members with active accounts can open `/graph`. Scroll or pinch to zoom, drag the canvas or a node, and select a node to inspect its sources. The top-right menu provides search, filters, colors, and layout settings.

- Solid lines represent recorded links. A shared class requires the same semester, course name, time, and room, with at least one overlapping week. A timetable cannot confirm attendance.
- Dashed lines show optional DeepSeek suggestions. Select one to compare excerpts from both records, read the rationale, or flag an inaccurate match.
- The graph can show historical records that still exist. The seven-day limit on other members' completed work still applies on profile pages. Deleting a source or changing the data version invalidates earlier suggestions.

</details>

<a id="local"></a>

## Run locally

Use **Node.js 24** and **PostgreSQL 17**. Create a dedicated, empty database. From the repository root, run the following commands.

```bash
cd web
npm ci
cp .env.example .env
```

Set `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, and `NEXT_PUBLIC_APP_URL` in `web/.env`. Check that the database is the new local one. The seed script sets the current semester and periods. For an existing installation, read the [deployment and backup guide](docs/04-DEPLOYMENT.md) first.

```bash
node --env-file=.env node_modules/drizzle-kit/bin.cjs migrate
node --env-file=.env scripts/seed-initial-data.mjs
npm run dev
```

Open [localhost:3000](http://localhost:3000). Create two fictional accounts and add a class for each. Go to **找共同空闲 → 查共同空闲** and select both members. This requires no university portal, AI model, or analytics service.

<details>
<summary><strong>Optional services and configuration</strong></summary>

- [Henan University sync](docs/08-河大教务系统接口.md) accepts only the signed-in member's student ID. Portal passwords, timetable images, and raw OCR text are not persisted. Image imports require confirmation.
- [MCP change previews and confirmation](docs/03-API.md) are disabled by default. Configure `MCP_TASK_WRITES=1` and a separate confirmation session as described in the API guide.
- [One-time WeChat notifications](docs/WECHAT-REMINDERS.md) are disabled by default. Members can subscribe to assignment, deadline, submission, and review alerts individually. In-app notifications work independently.
- The [collaboration graph](docs/prd/11-PRD-v3.md) and [content analysis](docs/prd/12-PRD-v3.1.md) are off by default. For the graph alone, set `V3_GRAPH_ENABLED=1` and leave `V3_ANALYSIS_ENABLED=0`. Before enabling analysis, verify a dedicated `DEEPSEEK_API_KEY` and `DEEPSEEK_MODEL`, then enable analysis and restart.
- Optional [self-hosted Umami](docs/04-DEPLOYMENT.md) tracks visits and key interactions. The app strips URL queries and record identifiers and excludes names, student IDs, and record contents.
- The [analytics board](analytics/README.md) compares site and mini program traffic. Only the board owner can view per-member model usage metrics. Analytics excludes conversation content.

</details>

## Development and testing

The [web app](web/) uses Next.js App Router, TypeScript, Tailwind CSS, Better Auth, Drizzle ORM, and PostgreSQL. The [WeChat Mini Program](miniprogram/) uses native WXML, WXSS, and JavaScript. Deployment uses Docker Compose and Caddy.

Run these checks from `web/`.

```bash
npm run lint
npm test
node --test ../tests/wechat-*.test.cjs
npm run build
```

**Integration tests clear test tables.** Follow the [contributing guide](CONTRIBUTING.md) and verify that `127.0.0.1:5433/schedule_test` is a disposable local database before running `npm run test:integration`. Never connect or forward that port to production.

<details>
<summary><strong>Browser tests and container builds</strong></summary>

Build the application first. Browser tests require an isolated PostgreSQL instance at `127.0.0.1:5433` and `POSTGRES_PASSWORD` in `web/.env`. The task suite runs backup and restore commands inside the [Docker Compose](web/compose.yaml) `db` service. The scripts default to Edge. This PowerShell example uses an existing Chrome installation.

```powershell
$env:PLAYWRIGHT_BROWSER_CHANNEL = "chrome"
$env:NEXT_DIST_DIR = ".next"
npm run test:tasks-browser
npm run test:graph-browser
```

[CI](.github/workflows/ci.yml) runs lint, dependency auditing, unit and Mini Program tests, the production build, and PostgreSQL integration tests. The [container workflow](.github/workflows/container-delivery.yml) publishes images. Deployment is a separate step. Back up the database and attachments first, and preserve data volumes.

</details>

## Documentation

Most linked guides are in Chinese. See the full [documentation index](docs/README.md).

| Area | Resources |
| --- | --- |
| Product | [Timetables and availability](docs/prd/01-PRD.md) · [Tasks and work logs](docs/prd/09-PRD-v2.md) · [Notifications](docs/prd/10-PRD-v2.2.md) |
| Architecture | [System design](docs/05-ARCHITECTURE.md) · [API](docs/03-API.md) · [Database](docs/02-DATABASE.md) · [ER diagram](docs/06-ER_DIAGRAM.md) |
| Operations | [Deployment and recovery](docs/04-DEPLOYMENT.md) · [Progress and verification](docs/07-TASKS.md) · [Releases](https://github.com/lizhuofan-curry/lab-schedule/releases) |
| Design decisions | [Project rules](AGENTS.md) · [Task workflow](docs/prd/09-v2-grill-decision-packet.yaml) · [Graph](docs/prd/12-v3.1-grill-decision-packet.yaml) |

Issues and pull requests are welcome in English or Chinese. Start with the [contributing guide](CONTRIBUTING.md), [availability tests](web/src/lib/availability-types.test.ts), and [permission tests](web/test/permissions.integration.test.mts).

[Apache License 2.0](LICENSE) · [NOTICE](NOTICE)
