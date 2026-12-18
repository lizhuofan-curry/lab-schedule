# Contributing to HenuBCI · 参与贡献

Issues and pull requests are welcome in English or Chinese. Use synthetic data throughout. Never include real timetables, student IDs, attachments, cookies or configuration secrets. Report security issues privately to the maintainer.

## 选一个小改动

- 共同空闲计算从 [availability-types.test.ts](web/src/lib/availability-types.test.ts) 开始。可用两名虚构成员、一门单周课和一个跨午休的区间说明预期结果。
- 导入问题请提供最小的虚构表格及预期周次。确认前不得改写课表。
- 涉及权限时，请明确游客、本人和其他成员分别能读写什么。参照 [权限测试](web/test/permissions.integration.test.mts) 和 [匿名访问测试](web/test/unauthorized.route.test.mts)。

## Local checks · 本地验证

Use Node.js 24. Run these commands from the repository root. For a running instance, follow the [README](README.md) and use a dedicated local PostgreSQL 17 database.

```sh
cd web
npm ci
npm run lint
npm test
npm run build
```

集成测试会清空测试表。仅在独立的本地测试环境中配置 `.env` 和 `POSTGRES_PASSWORD`，确认 `127.0.0.1:5433/schedule_test` 为可清空的测试库后，再从 `web/` 执行 `npm run test:integration`。禁止使用正式数据或将该端口转发到生产库。环境配置可参考 [CI](.github/workflows/ci.yml)。

## Pull requests · 提交变更

Keep each PR focused. Describe the problem, what changed, and how you tested it. List checks you skipped. Include synthetic before/after examples for interface changes. For migrations, describe compatibility, rollback and how to verify restored data.

提交前查阅 [AGENTS.md](AGENTS.md)。合并代码、发布镜像和部署正式站是独立步骤。历史验收结果见[维护记录](docs/07-TASKS.md)。
