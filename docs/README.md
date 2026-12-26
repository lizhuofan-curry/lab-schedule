# HenuBCI 文档索引

返回仓库首页：[中文 README](../README.md) · [English README](../README_EN.md)

跨仓库兼容版本：`HenuBCI-MCP v0.13.0 ↔ lab-schedule main`（[HenuBCI-MCP v0.13.0 发布页](https://github.com/lizhuofan-curry/HenuBCI-MCP/releases/tag/v0.13.0)）

## 部署与运维（Deployment & Ops）

| 文档 | 说明 |
| --- | --- |
| [04-DEPLOYMENT.md](04-DEPLOYMENT.md) | 自托管部署、容器更新、数据库备份与恢复、可选 MCP 联合部署与 Umami 统计 |

## 架构与接口（Architecture & API）

| 文档 | 说明 |
| --- | --- |
| [05-ARCHITECTURE.md](05-ARCHITECTURE.md) | 系统整体架构、前后端模块分层与核心数据流 |
| [02-DATABASE.md](02-DATABASE.md) | PostgreSQL 表结构、索引、约束与迁移说明 |
| [06-ER_DIAGRAM.md](06-ER_DIAGRAM.md) | 核心业务实体关系图 |
| [03-API.md](03-API.md) | HTTP 接口规范、权限边界、组会空闲计算与 MCP 契约说明 |
| [07-TASKS.md](07-TASKS.md) | 项目迭代进度、测试与验收证据记录 |

## 外部集成（Integrations）

| 文档 | 说明 |
| --- | --- |
| [08-河大教务系统接口.md](08-河大教务系统接口.md) | 河南大学教务系统只读课表同步说明与安全约束 |
| [WECHAT-REMINDERS.md](WECHAT-REMINDERS.md) | 微信小程序一次性任务订阅消息配置与触发条件 |
| [HenuBCI-MCP 客户端接入指南](https://github.com/lizhuofan-curry/HenuBCI-MCP/blob/main/docs/clients/CONNECT.md) | 配套 MCP 客户端配置与对话查询说明（外链至 `HenuBCI-MCP`） |
| [HenuBCI-MCP 远程网关部署检查表](https://github.com/lizhuofan-curry/HenuBCI-MCP/blob/main/docs/maintainers/REMOTE-DEPLOY.md) | 配套远程网关隔离环境检查表（外链至 `HenuBCI-MCP`） |

## 历史 PRD 与决策归档（Historical PRDs · `prd/`）

| 文档 | 说明 |
| --- | --- |
| [prd/01-PRD.md](prd/01-PRD.md) | V1 基础课表与共同空闲需求文档 |
| [prd/09-PRD-v2.md](prd/09-PRD-v2.md) | V2 任务流转、成果验收与工作记录需求文档 |
| [prd/09-v2-grill-decision-packet.yaml](prd/09-v2-grill-decision-packet.yaml) | V2 / V2.2 / V3 需求评审与默认决策记录 |
| [prd/10-PRD-v2.2.md](prd/10-PRD-v2.2.md) | V2.2 站内消息清理需求文档 |
| [prd/11-PRD-v3.md](prd/11-PRD-v3.md) | V3 工作关系图与基础交互需求文档 |
| [prd/12-PRD-v3.1.md](prd/12-PRD-v3.1.md) | V3.1 内容关联分析与交互演进需求文档 |
| [prd/12-v3.1-grill-decision-packet.yaml](prd/12-v3.1-grill-decision-packet.yaml) | V3.1 需求评审与质量门槛确认记录 |
| [prd/Codex_开发提示词.md](prd/Codex_开发提示词.md) | 历史开发任务入口提示词归档 |
