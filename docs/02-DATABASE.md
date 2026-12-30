# 数据库设计

字段及DDL以[当前schema](../web/src/db/schema.ts)和`web/drizzle`为准；本文件集中说明约束、事务及删除边界。

数据库：PostgreSQL。所有时间戳使用 `timestamptz`；单库业务表使用 `bigint generated always as identity` 主键，认证系统保留其文本 ID；周次使用 `smallint[]`，不保存“1-16周”等展示文本。

## 1. 关系概览

```text
User 1 ── 0..1 Student
Student 1 ── * Course
Semester 1 ── * Period
Semester 1 ── * Course
User 1 ── * AuditLog
Student * ── * Group（通过 GroupMember；每组恰好一个 leader）

Student + Semester 1 ── * ScheduleVersion 1 ── * CourseSnapshot
```

河大统一认证密码不建表、不持久化。河大课表确认导入复用 ScheduleVersion，`source` 取 `henu`；文件模板导入取 `csv` 或 `xlsx`，复制表格导入取 `text`。

## 2. 核心表

### users

Better Auth 管理基础账号字段。系统不设置管理员角色；登录名使用学号，内部合成邮箱仅供认证库兼容，不展示给用户。

### students

| 字段 | 类型 | 约束 |
|---|---|---|
| id | bigint identity | PK |
| name | varchar(50) | not null |
| student_no | varchar(32) | unique, nullable（名单收集中可暂缺；注册前必须补齐） |
| user_id | text | unique, nullable, FK users |
| enabled | boolean | default true |
| created_at | timestamptz | not null |

### semesters

`id`、`name`、`start_date`、`end_date`、`week_count smallint`、`is_current`。只能有一个当前学期；日期范围和周数必须为正。

### periods

`id`、`semester_id`、`period_no smallint`、`name`、`start_time`、`end_time`。唯一约束 `(semester_id, period_no)`，并为外键建立索引。

### courses

`id`、`student_id`、`semester_id`、`name`、`teacher`、`location`、`weekday smallint`、`start_period smallint`、`end_period smallint`、`weeks smallint[]`、`note`、`color`、`created_at`、`updated_at`。

约束：`weekday between 1 and 7`、开始节次不大于结束节次、`weeks` 非空且每项在学期周数内。索引：

- `(student_id, semester_id)`：读取个人课表。
- `(semester_id, weekday)`：按日期/星期计算空闲。
- GIN `(weeks)`：周次包含和相交查询。

### audit_logs

`id`、`actor_user_id`、`action`、`entity_type`、`entity_id`、`before_json text`、`after_json text`（JSON序列化内容）、`ip_hash`、`created_at`。只追加，不在普通业务中更新或删除。

### groups

`id`、`name`、`created_by_student_id`、`created_at`、`updated_at`。名称必填、最长 40 字且唯一；`created_by_student_id` 仅记录创建来源，当前管理权限由 `group_members.role` 决定。为创建者外键建立索引。

### group_members

`id`、`group_id`、`student_id`、`role`、`created_at`。`role` 仅允许 `leader` / `member`；唯一约束 `(group_id, student_id)` 防止重复加入，部分唯一索引确保每组最多一个 `leader`。`group_id`、`student_id` 均建立查询索引。删除小组级联删除成员关系；成员记录仍采用停用优先策略，不因移出或解散小组删除。

创建小组时在一个短事务中同时写入 `groups`、组长成员关系和 AuditLog。转让组长时先把原组长改为普通成员，再把目标组员改为组长，并在同一事务中写审计；外部请求不参与这些事务。

## 3. 冲突判断

同一 `student_id + semester_id + weekday` 下，排除当前记录后，同时满足：

```text
existing.weeks && new.weeks
existing.start_period <= new.end_period
existing.end_period >= new.start_period
```

即为冲突。校验与写入必须处在同一短事务中，避免并发穿透。

## 4. 课表版本

`schedule_versions` 记录版本号、成员、学期、来源、原文件名、课程数、创建者和创建时间；同一成员、学期、版本号唯一。`course_snapshots` 保存该版本整份课表，并为 `schedule_version_id` 建立查询索引。

确认批量导入时先锁定当前成员行，再在一个短事务内写入新版本和完整快照、替换本人当前学期课程并追加 AuditLog。网页单条 CRUD 不生成 Snapshot，只写 AuditLog；历史版本只读，不提供回退。

## 5. 删除策略

- 删除账号不级联删除成员课表；优先禁用账号。
- 删除成员前必须确认无课表，生产环境建议改为 `enabled=false`。
- 删除成员前还必须确认不在任何小组；生产环境停用成员后，其关系保留但不参与目录与空闲计算。
- 学期存在课程时禁止删除。
- 删除课程写入审计后物理删除；历史审计保留前值。


## 6. 任务及私有附件

迁移 `0023_task_start.sql` 为 `task_rounds` 增加可空的 `starts_at timestamptz`。空值沿用发布后立即开始的规则，已有轮次不回填。`task_round_start_before_deadline` 要求两者均有值时开始时间早于截止时间。任务与指派通知在确认时创建，开始时间只限制当前轮次提交成果，不延迟通知。回退旧应用时保留新增列，旧应用不会拦截提前提交，应先核查未来开始的轮次。

新增collab_tasks（发布者、当前类型/交付模式、整体状态、当前轮次、修订号）、task_rounds（各轮类型/交付模式、要求、截止时间、人数上限、领取开关、个人/小组目标快照及要求附件）、task_participants（每轮成员、名称快照、活跃状态、重新加入次数）、task_submissions（共同/个人交付键、递增版本、内容、附件、反馈及验收人）、task_events（只追加业务历史）、task_files（私有存储元数据、上传人、大小、SHA-256及关联任务）、task_notifications（收件人、任务/轮次、指派标记、已读状态）。

主键使用identity bigint，附件使用UUID文本标识。JSONB保存明确的ID数组/快照，目标保留历史ID而不级联丢失；发布时校验引用，小组解散保留名称快照。轮次(task_id,number)、参与人(round_id,student_id)、成果(round_id,subject_key,version)唯一，所有外键建立查询索引，状态和正数等CHECK约束。

任务和小组写操作先取得同一事务级advisory lock，保证跨小组名单变化、领取和验收一致；小规模实验室内短事务串行，文件I/O和外部请求不进入事务。要求和目标变更校验revision，验收和重提校验最新成果版本。移出成果保留，重新加入增加generation，避免继承移出前个人通过结果。完成/撤销轮次固定，重开新轮读取当前小组。

`task_rounds.personal_assignments` 保存本轮有效个人分工的 JSONB 数组，元素含成员 ID 与 Markdown 文本，非空且默认 `[]`。既有轮次兼容空数组。发布、改派、名单同步和重开复用任务短事务，按当前可分工成员写入。变更前后保存在 `task_events`，结束轮次保留当时的要求。

`0014` 为轮次增加 `kind` 和 `delivery` 并回填旧数据，结束原因增加 `superseded`。旧版应用写入的空配置读取时回退到当前任务设置，切换前固化历史轮配置。统一修改按修订号加锁保存，已有成果时同一事务内结束旧轮、新建轮次并更新任务当前配置。

附件先私有落盘，再短事务校验额度并写元数据；只允许绑定本人未使用附件或本任务已关联附件。失败不产生任务或成果版本。配额按元数据大小合计；拒绝超额新上传，不删除历史。数据库和文件均纳入备份。

未关联附件由上传者主动清理，不自动到期。新增task_files.deleting_at可空timestamptz和CHECK（删除中必须task_id为空），以及(creator_id,created_at desc,id)的task_id为空部分索引。清理与绑定共用任务锁：短事务标记删除中→事务外删除私有文件（不存在视为已删除）→短事务删除元数据后才释放额度。失败保留标记和额度，供本人重试；删除中不得下载或绑定。已关联附件永远不能通过此接口删除，即使已从当前表单移除也保留历史。备份校验只要求非删除中元数据对应文件完整；恢复保留删除中状态，继续由本人清理。

## 7. 成员工作记录

`member_work_records`：bigint identity主键，student_id非空外键students（restrict），title/description非空text，status为active/completed/paused，revision正整数默认1，completed_at可空timestamptz(3)，created_at/updated_at非空timestamptz(3)。数据库校验标题去空格后1～120字、说明1～20000字及completed状态当且仅当completed_at非空。索引(student_id,updated_at desc,id desc)覆盖所有者和分页；(student_id,completed_at)覆盖近期完成筛选。原有数据不重置，新表随数据库备份与恢复。

服务端会话确定所有者，创建默认active；转为completed记录完成时间，完成状态内改字不重置，恢复active/paused清除当前完成时间。修改/删除携带expectedRevision，行锁和所有权检查拒绝过期及越权。删除实际删除个人记录，无回收站，不复制个人文字到审计快照。对他人读取仅active/paused及最近7×24小时完成的记录，本人完整管理另行授权；按(updated_at,id)游标分页。

成员任务摘要读取当前轮次及有效参与人，不复制到个人记录；整体完成使用task_rounds.ended_at和原任务规则。查询先在同一短事务锁下同步名单，个人验收状态只作附加展示。

## 8. 已读消息清理（v2.2）

沿用task_notifications，无新增表/列/迁移。删除事务按ID升序取得现存目标行锁，先校验会话成员、接收人及已读状态，整个集合通过后才删除；他人或未读目标导致整体回滚，不按可见过滤后悄悄部分成功。缺失ID按幂等已清理处理。删除条件再次限定recipient_id及read_at非空，不允许跨成员或未读删除。

主键索引支持固定ID集合查询，现有接收人/未读/任务/轮次索引保留；本次无新增外键。外键方向为通知引用任务/轮次，删除通知不级联删除被引用业务记录。事务内仅查询、删除和最小AuditLog（操作人、数量），不做网络或文件I/O，不记录消息原文。ID游标继续使用数值边界，游标对应行删除不使历史查询失效。

## 9. V3读取与派生数据边界

基础关系图直接读取students、groups/group_members、member_work_records、collab_tasks/task_rounds/task_participants，不增加表、外键或迁移。历史来源只读取现存业务表，不读取audit_logs、备份或被删除文字。同一份图在短小的repeatable read只读事务内取一致快照，所有者/成员合格状态同时检查；该读取不自动改任务或验收。

数据版本使用规范化的当前来源内容、修订、状态、名单及小组关系计算哈希，读取时间不参与版本，重复访问不伪造新版本。工作修改/删除、任务改要求/轮次/状态、成员停用和小组变化均改变版本。进行中指定名单由当前小组推导，历史轮次保留固定参与关系；当前负担只算当前有效轮次，按来源去重。

AI存储仅保存经校验主题、来源ID/版本、模型标识、分析时间、状态及用量，不复制成员原文或完整请求。提交派生结果前重新验证版本和来源，删除原文后不得通过缓存或途中请求恢复；无有效来源的主题必须丢弃。外部调用始终在事务外，自动合并变更、有限重试与状态观测不得阻塞原业务写入。

DeepSeek接入的派生存储采用`graph_analysis_state`单行（id固定1）：输入版本、pending/running/ready/failed状态、模型标识、经校验的主题/来源ID、分析时间、重试次数与时间、租约标识及截止、累计调用和token用量。单行替换，不保存旧图快照或原文；无多态来源外键，无新增查询侧外键索引需求。工作/任务/小组变化通过后台版本扫描合并；不修改业务事务。

认领在短事务行锁内完成；网络调用在锁外。结果返回后读取最新一致快照，只有输入版本一致且租约仍属本次请求才能写入ready；否则丢弃旧结果、清除主题并安排新版本。前台仅在当前版本完全一致时使用派生主题，删除来源后旧主题不可见；后台下一次扫描清除旧引用。失败最多连续3次自动尝试，30秒/2分钟退避，之后每小时恢复探测；不按月度额度截断。调用/token累计仅覆盖返回完整合法完成结构及用量的批次（包括随后主题校验失败或过期的批次），不等于全部计费请求；超时或被截断响应的费用以平台账单核对。计数不包含原文或完整返回。


## V3.1 内容关联与反馈契约

新增0012迁移：graph_analysis_state增加relations JSONB，保存经校验的工作／任务关联、理由及两端脱敏引用。themes列保留供旧应用兼容，新版不读取；输入版本带v3.1-relations/1标识，旧主题不能命中新契约。变化后版本不匹配立即拒绝，后台观察清空旧relations，无旧快照入口。

graph_relation_feedback保存student_id、edge_id、input_version、成员主动填写的reason及created_at，不复制模型理由／来源原文。student_id外键RESTRICT；唯一索引(student_id,edge_id,input_version)亦覆盖外键查询，同线同版本首次提交保留、重复幂等；created_at索引用于维护复核。理由1至1000字、版本SHA-256有约束，无管理员表或跨成员反馈读取接口。

课程只读当前学期必要字段，沿用课程学期索引。课程名、教室trim后连续空白压成单空格，保留大小写、楼宇和标点区别，不合并别名。按学期、课程名、星期、完整节次、非空教室分桶，求周次交集；同成员对多课证据汇总。数据库租约和回写事务短小，模型调用在事务外；单输入版本最多5次失败后停止，输入变化重启。

V3.1维护观察在图开关开启时独立启动，即使AI关闭或无密钥也清除失效缓存；不会因此调用模型。反馈版本失效后原reason替换为“关联版本已失效，反馈文字已清除。”，仅保留标识、版本、提交者及时间。来源数据从不由此修改。上下游需下游文本显式含依赖／读取／输入等依据，否则结果拒绝。

## 可选统计数据库边界

Umami使用独立PostgreSQL服务、数据库`umami`及`umami_data`数据卷，表结构由固定Umami版本自身的Prisma迁移维护，不纳入本应用Drizzle迁移，不与业务成员、任务或课程建立外键。不复用业务数据库凭据，数据库端口不公开。统计备份与恢复独立执行，不以业务备份代替统计备份，也不得覆盖业务库测试统计恢复。

## MCP 任务确认记录

迁移 `0017_mcp_operations.sql` 增加 `mcp_operations`。客户端请求 UUID 作主键，关联发起成员和登录会话，两个外键均有索引并随父记录删除。仅允许同一发起会话复查。同一键对应不同请求时拒绝，已结束请求不重复执行。

- `request_hash` 绑定规范化请求，`preview_hash` 绑定服务端解析出的当前权限范围内的预览。过期时间有独立索引。未处理时仅存草稿，处理后仅存回执，由互斥约束保证。
- 有效期为 10 分钟，过期后立即禁止执行。下次成功创建预览时清除过期草稿正文并保留过期标记。没有独立清扫进程。删除原登录会话会清除相关草稿和回执，不删除任务、成果、通知或已上传文件。
- 确认事务沿用任务全局锁，复核两份会话和当前成员，锁定操作记录，重新计算预览，调用已有任务业务函数。任务、成果、事件、通知及回执共同提交或回滚。拒绝仅写入拒绝回执。

## AI 助手对话持久化与每日配额（RC5）

迁移 `0018_assistant_persistence.sql` 新增三张表，支持成员跨设备同步对话历史与持久每日模型配额，不修改既有业务表：

- `assistant_conversations`：`id`（`serial` 主键）、`student_id`（外键 `students.id`，`ON DELETE CASCADE`）、`title`（`varchar(80)`，CHECK 去空白后 1～80 字）、`pinned`（`boolean` 默认 `false`）、`created_at`、`updated_at`（`timestamptz`）。建立 `(student_id, pinned, updated_at)` 索引覆盖置顶优先与时间倒序查询。
- `assistant_messages`：`id`（`serial` 主键）、`conversation_id`（外键 `assistant_conversations.id`，`ON DELETE CASCADE`）、`student_id`（冗余外键 `students.id`，`ON DELETE CASCADE`，辅助防越权）、`question`（`text`）、`model`（`boolean` 默认 `false`）、`reply_text`（`text`）、`reply_meta`（`jsonb`，保存 `lead`/`card`/`followUps`/`sourceNote`/`href`/`label`）、`status`（`varchar(16)`，CHECK 仅允许 `pending`/`ok`/`failed`）、`error`（可空 `text`）、`created_at`。建立 `(conversation_id, created_at, id)` 与 `(student_id)` 索引。
- `assistant_daily_usage`：`(student_id, usage_date)` 复合主键（`student_id` 外键 `students.id` 级联删除，`usage_date` 为北京时间 `date`），`model_calls` 与 `total_tokens`（非负整数默认 0）、`updated_at`。用于替代仅内存的每日模型次数与 Token 限额计数，进程重启不丢失。

边界约束：临时对话（`ephemeral: true`）绝不写入 `assistant_conversations` 或 `assistant_messages`；所有会话读写与删除均在服务端按会话成员 `student_id` 过滤，跨成员访问统一返回 `404`。

## AI 助手受控写操作草稿（v0.15.0）

迁移 `0019_assistant_action_drafts.sql` 新增 `assistant_action_drafts` 表，用于两阶段人机确认闭环（默认由环境变量 `ASSISTANT_WRITES_ENABLED=0` 关闭，不修改既有业务表）：

- 字段：`id`（`serial` 主键）、`student_id`（外键 `students.id`，`ON DELETE CASCADE`）、`kind`（`varchar(32)`，CHECK 仅允许 `create_task`/`create_work`/`mark_notifications_read`）、`status`（`varchar(16)` 默认 `'pending'`，CHECK 仅允许 `pending`/`confirmed`/`cancelled`/`expired`）、`payload`（`jsonb` 非空，保存待执行参数）、`summary`（`jsonb` 非空，保存前端预览字段）、`result_meta`（`jsonb` 可空，确认后保存回执摘要与跳转链接）、`expires_at`（`timestamptz` 非空，默认 15 分钟有效）、`confirmed_at`（`timestamptz` 可空）、`created_at`（`timestamptz` 非空）。
- 索引：`(student_id, status, created_at)` 与 `(expires_at)`。
- 任务草稿的 `payload` 保存目标组、各组可执行成员和合并去重的执行成员快照。确认时先取得任务关系锁，再按同一成员资格重查。名单变化或旧草稿缺少可核对快照时取消并写入原因 `targets_changed`。任务发布后继续遵循进行中轮次的成员同步规则。
- 临时对话用 `summary.ephemeral=true` 标记草稿。到期后随新的助手提问分批清理，每批最多 100 条，跳过已加锁的行。清理包括临时草稿的回执，不影响已提交的业务数据和模型用量。无临时标志的旧草稿不参与清理。普通会话重新打开时按本人编号读取最新状态，已过期的待确认卡不再提供操作。
- 事务与防重放边界：确认执行在单次 PostgreSQL 事务内对目标草稿行加 `FOR UPDATE` 行锁，核对归属 `student_id`、未过期且状态仍为 `pending`，校验可选微调字段后复用现有业务服务（`createTask`/`createWork`/通知已读事务）写入业务表，并将草稿原子更新为 `confirmed`，防止并发双击重复写入。取消仅更新草稿为 `cancelled`，不触碰任何业务表。

会话布置任务复用 `assistant_action_drafts` 的 JSONB。`summary.scope` 区分普通会话与临时会话。`payload` 保留首项，`others` 存储额外任务，`selected` 是当前项下标。每项分别保存执行对象快照、时间、交付方式、Markdown 和私有附件引用。`chat` 记录缺失字段及修订信息。附件字节仍由原上传服务管理，撤销引用不删除文件。旧草稿没有 `chat` 时沿用原确认协议。

同一成员和会话的新建操作使用事务级咨询锁，防止多个页面各自生成可发布批次。修订时锁定本人前一份草稿，将其取消并标记 `replaced`，新草稿继承首版到期时间。确认时先验证整批，再在一个事务内逐项创建任务、绑定附件、生成通知并写回执。任一项失败则整批回滚。

## AI 助手逐次调用计量

迁移 `0020_assistant_model_calls.sql` 创建 `assistant_model_calls`。服务端从已验证会话获取 `student_id`，引用 `students.id` 并随成员删除。查询索引为 `(student_id, started_at)` 和 `(usage_date, id)`。

迁移 `0021_assistant_token_breakdown.sql` 添加三个可空整数列。旧记录保持空值，无需回填。网站和统计查询升级前需先执行此迁移。

- `prompt_tokens` 和 `completion_tokens` 必须同时为空或同时非负且之和等于 `total_tokens`。以最后一次有效累计用量为准，流式分片不叠加。
- `cached_tokens` 表示输入中命中缓存的部分，取值在 0 到 `prompt_tokens` 之间，不能再次加到总量。缺少分项、缓存口径冲突或未报告命中量时相应列留空。未提供分项时仍可记录总量。
- 费用由看板按快照单价估算，计量表不写入推算金额。每日额度仍按原规则结算。

- 每次实际请求记录模型标识、开始时间、模式、用途（通用问答或智能选工具）、结果、HTTP 状态、耗时和已报告的总 Token。无 HTTP 响应或用量未知时对应列允许为空。调用指标表不保存提问、回答、工具参数、密钥或对话编号。
- `usage_date` 取请求预留额度时的北京时间日期。模型失败、取消及回退也会产生记录。纯站内查询和请求模型前被拒绝的操作不计入实际调用。指标写入失败不改变助手响应或每日额度。
- [看板查询](../analytics/sql/ai.sql)仅导出最近 30 天，按内部编号关联姓名。该窗口限制快照范围，数据库不自动清理更早的记录。仅看板所有者可访问该快照，成员端不提供明细接口。

## 知识库个人整理

迁移 `0025_knowledge_organization` 依赖现有成员表、附件表及共享权限规则。只新增元数据表，原文不复制，老文档初始为未分类、无标签、未收藏。

- `knowledge_labels` 按成员和种类区分文件夹与标签，按 `(student_id, kind, lower(name))` 唯一。分类名在应用层做 NFKC 规范化与去首尾空白。
- `knowledge_file_labels` 以成员、种类、分类、文档为联合主键。复合外键指向同一成员同一种类的分类。部分唯一索引限制每位成员对每份文档最多一个文件夹，标签可多选。删除分类只级联解除归类。
- `knowledge_favorites` 以成员、文档为联合主键。两张关联表均有以文档为首列的索引，删除附件记录时级联清除。
- 列表在只读可重复读事务里按统一可见性条件筛选，再读取当前成员的整理信息。共享撤销或成员退组后不再显示文档，重新获权可恢复原有个人分类。关联任务时与撤销共享同事务移除所有成员对该附件的归类和收藏。
- 整理写入与任务绑定共用任务锁。批量删除先整批校验并标记，再在事务外逐份删除文件，成功后删除元数据释放额度。失败文件保留删除标记和额度，等待本人重试。

## 知识库文档版本

迁移 `0026_knowledge_versions` 增加版本与附件的映射。未建立版本记录的文档视为 V1，首次上传新版时在同一事务中登记 V1、V2，无需扫描或回填原文件。

- `knowledge_versions` 以 `(series_id, version)` 为主键，版本号为正整数。`series_id` 沿用首版文件 ID，仅作分组。唯一列 `file_id` 外键指向 `task_files.id`，删除原文件记录时置空，保留已分配的序号。新版本取序列历史最大值加一。
- 每个版本使用独立的附件、哈希和额度。该序列未关联任务且未标记删除的文件中，版本号最大者为知识库当前版，最多保留 100 个这样的文件。删除当前版或将其关联到任务后，上一份仍可用的旧版成为当前版。已关联的文件按任务授权读取。
- 写入与任务绑定共用任务锁，在事务内检查上传者、当前版、格式、哈希、额度和恢复来源。仅将上传者的文件夹、标签和收藏迁至新文件，同时撤销原共享。恢复旧版也创建新的私有文件，不覆盖旧版，不恢复历史共享。
- 原文读取与解析在事务外完成。版本号不代替附件鉴权。摘要和差异按需计算，不在数据库保存正文副本、摘要或差异内容。
