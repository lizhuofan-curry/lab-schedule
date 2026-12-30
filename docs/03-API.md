# API契约

所有权取服务端会话，所有写接口校验Zod及来源；禁止信任请求中的成员/发布者身份。

统一返回 JSON。未登录返回 `401`，无权限返回 `403`，资源不存在返回 `404`，业务校验失败返回 `422`，并包含面向用户的中文 `message`。

## 1. 身份

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| POST | `/api/auth/sign-up/email` | 匿名 | 姓名、唯一学号、密码开放注册；已有未绑定记录则绑定，否则创建成员 |
| POST / DELETE | `/api/guest-session` | 匿名 / 游客 | 开启或退出短期游客只读会话 |
| POST | `/api/auth/sign-in/username` | 匿名 | 学号、密码登录 |
| POST | `/api/auth/sign-out` | 登录 | 退出 |
| GET | `/api/me` | 登录 | 当前成员公开资料 |

注册通过用户表与成员表的唯一约束阻止同一学号重复注册；并发请求只能有一个成功。游客会话不写入成员、课程或版本表。

## 2. 成员与注册统计

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/students?q=` | 成员或游客 | 搜索启用成员。游客仅按姓名及脱敏后的学号匹配，返回 id、name、studentNo、grade，不含注册标志。成员保留原有查询及返回字段。响应禁止缓存 |
| GET | `/api/registration-stats` | 登录 | 总数、已注册、未注册、待补学号人数、注册率与名单 |

不提供独立的成员目录写入接口；成员由开放注册流程自动创建或绑定已有未注册记录。所有登录成员只能查看注册进度，不能通过网页直接修改成员目录。

## 3. 课表

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/students/:id/schedule?semester=&week=` | 成员或游客 | 查看某成员指定周课表；游客看到脱敏学号 |
| GET | `/api/my/courses?semester=` | 登录 | 本人课程列表 |
| POST | `/api/my/courses` | 登录 | 新增本人课程 |
| PATCH | `/api/my/courses/:id` | 登录且为所有者 | 修改本人课程 |
| DELETE | `/api/my/courses/:id` | 登录且为所有者 | 删除本人课程 |

写接口请求不接受 `student_id`。服务端从会话解析本人 `student_id`，标准化 `weeks`，校验学期/节次和冲突后再写入，同时记录 AuditLog。

### 项目小组

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/groups` | 成员或游客 | 查看小组、组长和启用组员；游客学号脱敏 |
| GET | `/api/groups/:id/schedule?week=:week` | 成员或游客 | 查看指定教学周的小组叠加课表；只包含启用组员，游客学号脱敏 |
| POST | `/api/groups` | 登录成员 | 创建小组，当前成员自动成为组长 |
| PATCH | `/api/groups/:id` | 当前组长 | 修改小组名称 |
| DELETE | `/api/groups/:id` | 当前组长 | 解散小组，不删除成员或课表 |
| POST | `/api/groups/:id/members` | 当前组长 | 添加启用成员；请求体 `{ studentId }` |
| DELETE | `/api/groups/:id/members/:studentId` | 当前组长 | 移除普通组员；不能直接移除组长 |
| POST | `/api/groups/:id/leader` | 当前组长 | 把组长转让给已有组员；请求体 `{ studentId }` |

所有写接口使用 Zod 校验，并从服务端会话判断操作者是否为当前组长。客户端传入的组长身份不可信。成员可加入多个小组；同组不能重复加入。所有写操作与成员关系变更在短事务中完成并写 AuditLog。

小组叠加课表为只读接口。`week` 必须是当前学期范围内的整数；未提供时按北京时间使用当前教学周。响应返回小组启用成员、学期节次和该周课程，前端按成员去重后计算每个时间格的忙碌人数。

## 4. 空闲查询

`POST /api/availability/query`

请求：

```json
{
  "week": 5,
  "weekday": 1,
  "studentIds": [1, 2],
  "minimumMinutes": 90,
  "startTime": "08:00",
  "endTime": "18:40"
}
```

当前接口按一个教学周和一个星期查询。`startTime/endTime` 可缩小当天范围，`minimumMinutes` 按实际授课分钟数筛选；返回个人空闲区间、多人共同空闲和满足条件的成员。当前不接受日期范围、节次范围或最少连续节数参数；成员列表去重且限制最大数量。

`days[].ranges` 保留原有连续节次。组会使用 `days[].meetingRanges`，相邻节次间隔大于 20 分钟时拆分，每段独立应用 `minimumMinutes`。`timeBasis` 为 `net`，`netMinutes` 与 `durationMinutes` 均只统计上课节次，`elapsedMinutes` 为首节开始到末节结束的实际跨度。空数组表示没有匹配结果，只有字段缺失时才使用旧接口的 ranges 和 periods 重算，仍按大于 20 分钟拆分。时间窗口的成员匹配单独看 `freeStudentIdsForWindow`。参见[跨端样例](../contracts/meeting-v1.json)。

在仓库根目录用配套 MCP 虚拟环境运行 `../HenuBCI-MCP/.venv/bin/python -B tests/check-meetings.py ../HenuBCI-MCP`，路径替换为本地可信源码目录。该脚本需要支持 TypeScript 类型剥离的 Node，使用合成课表，比较网站分段、小程序推荐和 Python 组会结果。

## 5. 标准课表导入

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/my/schedule-import/template?format=xlsx|csv` | 登录 | 下载固定列模板 |
| POST | `/api/my/schedule-import/preview` | 登录 | 上传最大 2 MB 文件，逐行校验并返回冲突和差异，不写数据库 |
| POST | `/api/my/schedule-import/text-preview` | 登录 | 解析最大 10 万字符的复制表格，识别常见表头和组合上课时间，返回预览但不写数据库 |
| POST | `/api/my/schedule-import/image-ocr` | 登录 | 上传 PNG/JPG/WebP；`mode=local` 在本地识别（最大 8 MB），`mode=vision` 经明确同意后调用千问（小于 7 MB），返回临时结构化草稿，不写数据库 |
| POST | `/api/my/schedule-import/image-preview` | 登录 | 校验本人修正后的图片识别草稿，返回冲突与差异，不写数据库 |
| POST | `/api/my/schedule-import/confirm` | 登录 | 再次校验预览数据，用完整导入结果替换本人当前学期课表并创建版本 |

图片接口使用 multipart 表单：`file` 必填，`mode` 为 `local` 或 `vision`；当 `mode=vision` 时必须同时提交 `visionConsent=true`，否则返回 `VISION_CONSENT_REQUIRED`。模型服务配置、API Key 和调用只存在于服务端，任何响应与日志不得暴露密钥。智能识别会返回课程级置信度和 `reviewFields`，供前端醒目标记需要人工复核的字段。

模板列固定为：课程名称、教师、地点、星期、开始节次、结束节次、周次、备注、颜色。复制表格可使用常见别名，并支持 `1-18周 五[3-5] 教室` 格式的组合字段。确认接口 `source` 可为 `csv`、`xlsx`、`text`、`henu` 或 `image`，不接受 `student_id`，所有者只能来自服务端会话。一次最多 200 门课程；错误、重复或冲突存在时拒绝确认。图片、OCR 原文和模型原始响应不进入确认载荷，不持久化。

## 6. 河大课表同步（实验功能）

`POST /api/my/henu-sync` 只生成预览，不写数据库。请求包含当前账号学号和一次性密码；服务端必须验证请求学号等于会话成员学号，并再次校验教务系统返回身份。密码不得保存或写日志。预览确认后调用 `/api/my/schedule-import/confirm`，以 `source: "henu"` 创建整表版本、快照和审计记录。

## 7. 初始化配置

不提供管理配置 API。学期和节次由部署初始化脚本导入；成员由开放注册自动加入。后续如确有在线维护需求，再单独设计受控的维护机制。

## 8. 关键错误码

- `CONFLICT`：学号已注册，或并发注册时该学号已被另一请求占用。
- `STUDENT_ALREADY_REGISTERED`：该成员已绑定账号。
- `COURSE_CONFLICT`：存在时间重叠课程，并返回冲突课程摘要。
- `DUPLICATE_COURSE`：完全重复课程。
- `OUTSIDE_SEMESTER`：日期不在学期范围内。
- `FORBIDDEN_OWNER`：试图修改他人课程。
- `FILE_INVALID`：文件类型、大小、模板列或内容无法读取。
- `IMPORT_INVALID`：确认数据存在错误、重复、冲突或学期已经变化。
- `FORBIDDEN_STUDENT`：请求同步的学号不是当前登录成员本人。
- `IDENTITY_MISMATCH`：教务系统返回身份与当前登录成员不一致。
- `HENU_LOGIN_FAILED`：统一认证失败、需要验证码或外部系统暂时不可用。
- `GROUP_NAME_TAKEN`：已经存在同名小组。
- `FORBIDDEN_GROUP_LEADER`：当前成员不是该组组长。
- `GROUP_MEMBER_EXISTS`：成员已经在该小组中。
- `CANNOT_REMOVE_LEADER`：必须先转让组长，不能直接移除当前组长。


## 9. 任务、附件与消息读取

GET /api/tasks：成员或游客，游客严格白名单列表字段；GET /api/tasks/:id：仅成员，返回轮次、参与人、成果、业务历史。POST /api/tasks：成员发布，身份来自会话。POST /api/tasks/:id：统一Zod命令，action为update/edit/targets/claim/close/complete/cancel/reopen/submit/review；管理命令校验发布者，提交校验执行成员，逐人成果只能本人提交。

游客列表白名单明确为id/title/publisher/deadline/status/kind；仅新增kind分类标识（announcement或assigned），供公开/指定分区及历史类型标签，仍无详情、执行人或内部身份字段。列表API保留各状态数据，页面默认仅展示active，上下分区；已完成及已撤销单独筛选，不删除历史。

update/edit/targets/close/complete/cancel/reopen携带expectedRevision；submit携带roundId、expectedVersion、requestKey；review携带roundId、submissionId、decision及reason。拒绝旧轮和旧版本，requestKey按轮和提交人防重复。打回原因必填。

`complete` 须携带 `confirm:true`，仅发布者可结束进行中且有执行成员的当前轮次。任务和轮次同时置为 `completed`，停止领取并记录操作者及通知发布者和当前执行成员。成果及验收状态保持原样。空名单返回 `NO_EXECUTORS`（409），旧修订号返回 `STALE_REVISION`（409），已结束轮次返回 `TASK_CLOSED`（409）。

`update` 按发布者、任务状态、修订号和目标名单校验，接收标题、共同要求、类型、交付方式、截止时间、人数上限、附件、目标与个人分工，整次保存使用同一事务。切换类型或交付方式且有本轮提交时，需要 `confirmNewRound:true`，否则返回 `CONFIRM_NEW_ROUND`（409）。确认后旧轮 `outcome` 为 `superseded`，新轮从空成果开始。任务详情各轮返回有效 `kind` 和 `delivery`，列表使用当前轮配置。

任务轮次包含 `personalAssignments`，每项为 `{studentId, description}`。发布、`update` 及 `targets` 可提交此字段，个人分工去除首尾空白后为 1～20000 字，成员 ID 唯一，且必须符合当次分工范围。`targets` 省略字段时沿用仍有效的分工，传 `[]` 时清空。调整仍需发布者身份及匹配的修订号，分工变更随任务业务历史读取。`GET /api/task-options` 的同名成员选项附 `studentNoSuffix`（学号末四位），其他选项为 `null`。

POST /api/task-files：成员multipart单文件上传，单文件10MiB、允许扩展名及内容签名验证。GET /api/task-files/:id：成员下载已关联文件；未关联仅上传者可访问，禁止游客，下载禁缓存且nosniff。POST写入校验Origin，JSON请求限256KiB，multipart限11MiB。附件不提供公开URL。

GET /api/task-files/:id?preview=1：复用同一成员鉴权、清理中拒绝和SHA-256/大小校验，固定安全MIME及inline响应；仅PDF、PNG/JPEG、TXT和MD/Markdown。文本/Markdown以text/plain返回，由安全组件渲染，不作为HTML响应。文本预览上限256KiB，超过或不支持格式返回FILE_PREVIEW_TOO_LARGE/FILE_PREVIEW_UNSUPPORTED（422）并提示下载；不改变10MiB上传限制。保持private,no-store、nosniff及沙箱CSP，下载不带preview仍为attachment。客户端只对任务资料打开预览，成果保持下载；游客403、匿名401、未关联他人/清理中文件404。

PDF站内预览使用本地PDF.js逐页绘制，支持上一页/下一页，不执行文档脚本；Worker随前端构建打包。GET /api/pdf-assets/:kind/:name仅提供pdfjs-dist包内的cmaps、standard_fonts及wasm静态依赖，目录、文件名和扩展名均为白名单；未知目录/扩展名/不存在文件404。此接口没有附件或用户数据，不提供任意路径读取；构建须包含对应依赖资源。任务PDF内容仍必须经过上述私有附件鉴权读取，不能借此静态接口访问。

GET /api/task-files：仅返回本人最近50个未关联附件（files及hasMore）；删除中附件返回deleting=true供重试，无其他成员数据。DELETE /api/task-files/:id：严格Zod对象{confirm:true}并校验Origin，仅上传者能主动清理未关联附件；已绑定返回FILE_IN_USE（409），删除中禁止绑定，文件I/O失败返回FILE_DELETE_FAILED（503）并保留可重试状态和额度。游客403、匿名401，读取禁缓存。清理一批后刷新可继续处理更早附件；取消表单后在任何任务附件选择器仍可清理遗留文件。

GET /api/notifications：本人消息与未读有效指派，每页最多200条；可选before为正整数消息ID，nextCursor指向下一页，unread统计全部未读。历史消息可翻页查询，指派弹窗独立于分页。POST /api/notifications：Zod校验本人消息ID集合标已读，每次最多200条，不能标他人。GET /api/task-options：注册启用成员与小组，供发布选择。

task-options的小组包含可执行members及excluded（成员id、姓名、未注册/已停用原因），选择器合并去重后展示实际人数和排除提示。发布返回memberCount和excluded，发布/调整事件记录当次排除快照；进行中指定任务详情targetExclusions返回最新小组排除名单，避免表单打开后成员变化导致静默排除。已结束轮次只读历史快照。

错误：INVALID_TASK/INVALID_COMMAND/INVALID_FILE（422）、FORBIDDEN_OWNER/FORBIDDEN_EXECUTOR（403）、TASK_NOT_FOUND/FILE_NOT_FOUND（404）、STALE_REVISION/STALE_SUBMISSION/TASK_CLOSED/CLAIM_FULL（409）、PAYLOAD_TOO_LARGE（413）、STORAGE_FULL（507）。未知错误不返回内部数据库连接或文件路径。

## 10. 成员工作

GET `/api/students/:id/work?scope=recent|all&cursor=...`：仅注册启用成员；recent返回该成员的近期个人records，all仅允许本人完整管理。records按(updatedAt,id)游标，每页50项返回nextCursor、scope和asOf。cursor为长度受限的base64url编码时间/正整数ID对象，非法scope/游标或未知查询字段拒绝422；不能以参数绕过他人旧记录边界。GET `/api/students/:id/work/tasks?cursor=...`：仅注册启用成员，返回当前承担的进行中及近7天整体完成任务、本人提交验收状态及nextCursor，按任务(updatedAt,id)分页。

POST `/api/my/work`：严格Zod对象{title,description,status}，status为active/completed/paused，默认active；所有者取会话，不接收studentId或完成时间。PATCH（网页）或 PUT（微信小程序）`/api/my/work/:id`：{title,description,status,expectedRevision}；DELETE同路径：{expectedRevision}。只操作本人记录，Origin和256KiB体积限制复用现有守卫；修改/删除校验修订。GET `/api/my/work/:id`：仅本人读取，供编辑旧记录。读取禁缓存，游客403、匿名401；WORK_NOT_FOUND/STUDENT_NOT_FOUND为404、FORBIDDEN_OWNER为403、STALE_REVISION为409、输入错误为422，提示刷新或修改输入。

## 11. 已读消息删除（v2.2）

DELETE `/api/notifications`：注册启用成员，校验本站Origin，256KiB请求体上限；严格Zod对象 `{ids: number[], confirm: true}`，ID为正安全整数，1～10000项且不得重复，不接受recipientId等额外字段。一次请求为完整确认集合，不拆成多个部分成功的删除批次；超过上限提示减少选择后重试。

服务端按ID顺序行锁检查现存消息，接收人必须为会话成员且readAt非空；混入他人消息返回FORBIDDEN_NOTIFICATION（403），含仍存在未读返回NOTIFICATION_UNREAD（409），整个请求不删除。已不存在ID视为已清理，重复/并发相同请求可成功收敛。成功返回 `{data:{deleted:实际删除数量}}`，不返回他人消息详情，响应no-store。非法集合或缺失确认返回INVALID_COMMAND（422），来源错误FORBIDDEN_ORIGIN（403），游客403、匿名401。

页面固定发送当前已加载且已读的ID集合（含追加加载），没有“删除本人全部历史”模式；删除后保留当前剩余消息及原ID游标，未加载历史继续可读。数据库删除不扩散到任务、轮次、成果、反馈、附件及业务历史，只记录最小清理数量审计，不复制消息正文。重复请求不会重复写清理审计。当前实现/验证状态见07-TASKS，接口契约不单独证明上线。

## 12. V3独立关系图与历史来源

以下读取仅在服务端`V3_GRAPH_ENABLED=1`时开放，默认关闭；独立于成员页的recent/all接口。身份校验先于功能开关：匿名401、游客403、停用/未绑定成员拒绝；关闭时注册成员404 `GRAPH_DISABLED`。所有响应`private, no-store`，不使用跨会话HTTP缓存，不提供历史写接口。

- GET `/api/graph?scope=all|member|group&id=...`：严格Zod查询，all不能带id，member/group必须带正安全整数id，未知/重复参数422。返回选定范围的全部节点/真实关系、可用范围选项、读取时间及数据版本；无隐式数量截断。个人按该成员、小组按当前启用且注册成员、全体按全部合格成员汇总；来源去重。成员节点不含学号、邮箱或账号ID。
- GET `/api/graph/sources/:key`：仅接受`work:正整数`或`round:正整数`，每次重新检查会话、开关及源记录。work可读其他合格成员现存全部历史文字；round可读相关任务该轮原要求及状态，旧轮不计入当前负担。不提供审计快照、删除记录、附件正文、通知或模型原始输入输出。来源已删/所有者不可用返回404，不读旧缓存。

当前任务关系按现有directIds/groupIds和当前合格小组成员解析，结束轮次按固定参与名单；过去参与与当前承担标记不同。小组范围表示当前成员经历汇总，不能标成历史小组交付。本人工作CRUD、原成员页近期窗口和任务权限照旧。

AI主题契约：每份模型结果绑定当前源数据版本和真实来源ID；版本变化后不显示旧主题，后台重新分析。来源每次重新授权读取，禁止旧请求复活删除内容。仅图与来源读取接口属于本期；不提供候选推荐接口。开关、隔离验证及正式可用性以07-TASKS为准。


## V3.1 关联详情与反馈

GET /api/graph沿用注册启用成员和严格范围参数，private,no-store。edges新增可选detail：AI含reason、fromEvidence、toEvidence、analyzedAt；同课含reason及courses数组(name,location,weekday,startPeriod,endPeriod,weeks)。AI边ID为ai/{work或round来源}/{另一来源}/{similar|method|upstream}，upstream的from指向to；对称关系来源ID排序去重。课程边course/member:{小ID}/member:{大ID}。只返回当前图可见两端，不新增课程或主题节点。

POST /api/graph/feedback严格接收{edgeId,version,reason}，reason trim后1至1000字、version为当前SHA-256。memberFor(write=true)验证会话和Origin，快照再次检查启用状态，所有者来自会话，不接受studentId。仅当前授权有效AI线可反馈；真实、未知或旧版本拒绝。结构校验沿用INVALID_COMMAND 422；服务层INVALID_FEEDBACK 422；GRAPH_CHANGED 409提示重新读取；游客403、匿名401、图关闭404。成功data.message为“已记录，不会立即修改公共关系图。”；重复幂等，不修改公共图，无反馈GET或公开列表。

返回AI前校验两端引用逐字来自当前脱敏标题／说明；拒绝自环、非法类型、未知／完成／旧轮来源及危险HTML／链接。分析异常保留事实图。同课按系统规则核验，不信任模型生成课程事实。历史来源及本人写权限不变。

## 可选匿名访问统计

GET `/api/analytics-config`：匿名／游客／成员均可读取，仅返回 `{websiteId: UUID|null}`。独立开关关闭或ID非法时返回null；无缓存，不返回密钥、成员身份或统计面板凭据。

Caddy仅将`/metrics/script.js`和`/metrics/api/send`代理到独立Umami服务。后者记录匿名统计事件，不是业务写接口，不写业务数据库，不赋予读取课表、任务详情或成员记录的权限。统计面板与其管理API位于独立子域名并使用独立账号，匿名不能读取网站统计数据，未开放分享链接。

浏览器只发送预定义路由类别和固定点击事件；发送前清除查询、hash、referrer、业务标题、具体记录编号、用户标识及事件附加数据。点击上报异步执行，不等待统计响应、不阻止默认导航；DNT浏览器不发送。网站统计开关默认关闭，正式状态和验收证据统一见07-TASKS。

## 任务搜索只读查询

`GET /api/tasks/search` 仅供注册成员使用。匿名返回 401，游客返回 403。按任务 ID 倒序返回当前轮摘要，每页最多 20 项。响应禁止缓存。数据库使用只读事务，不同步执行人，不发通知，不更新完成状态。

所有参数可选，组合时须同时满足。keyword 在当前轮标题或正文中查找，publisher 匹配发布人姓名，均为忽略大小写的字面包含。status 取 active、completed 或 cancelled。start 和 end 是北京时间任务创建日，格式 YYYY-MM-DD，包含两端。续页保留筛选，将 nextBefore 作为 before。非法、重复、额外参数返回 422。

响应 data 含 tasks 和 nextBefore。每项仅提供 id、title、publisher、status、roundId、roundNumber、deadline、createdAt。正文、分工和附件仍需单独调用只读详情接口。

## 任务详情只读查询

`GET /api/tasks/{id}/snapshot` 采用任务详情页的注册成员权限。匿名返回 401，游客返回 403。登录状态从会话读取，调用方不能指定查询者。禁止缓存。

默认读取当前轮正文、本人分工、附件、执行名单、全部轮次索引和跨轮提交记录。传入 `roundId` 时限定为本任务中的一轮，使用轮次 ID，区别于轮次序号。提交记录按提交 ID 倒序，每页 3 版，续页传入上次的 `nextBefore` 作为 `before`，并保留原轮次筛选。两参数均为正安全整数，非法、重复或额外参数返回 422。任务或指定轮次不存在返回 404。

`round.attachments` 和 `submissions[].attachments` 仅返回对应引用的文件编号、名称和大小。无法使用的引用带有 `unavailable` 标记。文件访问仍由原附件接口单独鉴权。成员列表保留退出标记。每版成果包含轮次、作者、正文、链接、附件、状态、验收人、时间和意见。未填写的意见为 null。

查询以 PostgreSQL 可重复读、只读事务读取已保存数据，不触发名单同步、任务完成或通知。名单可能滞后于最新的小组更改。

### 附件预览和登录回跳

`GET /api/task-files/{id}` 下载原件，`?preview=1` 内嵌预览。PDF 支持单段 Range 以及 `?preview=1&page=N` 返回 JPEG 页图和 X-PDF-Pages。每次访问仍校验成员、文件记录及原件完整性。PDF 逐页渲染依赖 Poppler，容器构建文件已包含该依赖。

未登录或游客直接在浏览器打开附件链接时，303 跳转到登录页面。登录成功后回到同一附件，保留预览和合法页码。程序请求继续接收 401/403 JSON。响应不缓存，登录链接中不包含认证凭据。

## MCP 知识库只读查询

`POST /api/mcp/knowledge` 使用本站登录会话和同源 Origin。需要 `MCP_CONNECT_ENABLED=1`、`BETTER_AUTH_URL` 和至少 32 字符的 `BETTER_AUTH_SECRET`，允许保持 `MCP_TASK_WRITES=0`。仅限已登录的启用成员。远程网关另需 `HENUBCI_KNOWLEDGE_READ=1` 和本人临时授权 `personal:read knowledge:read`。只将结果提供给可信客户端。

| JSON 中的 method | 其他必填字段 | data 中的结果 |
| --- | --- | --- |
| `list` | `scope` 为 `personal` 或 `shared`，`offset` 从 0 开始 | `documents` 仅含 id 和 title，每页最多 20 项，`nextOffset` 为 null 时结束 |
| `search` | `files` 为 1–4 个不同 UUID，`question` 为关键词 | `hits` 返回匹配片段和位置 |
| `ask` | 单个 UUID `file` 和 `question` | 本地模型答案通过核验时返回 `answer`，否则给出匹配片段与提示 |
| `compare` | `files` 为 2–4 个不同 UUID，`question` 为对照问题 | `comparison` 按所选顺序给出指标、证据和说明 |
| `citation` | 从同一条命中传入 `file`、`location`，将 `text` 原样作为 `quote` | 重新读取指定位置并核对引文，返回该处的上下文 |

问题长度 1–120 字。文件须为本人或当前共享给本人的未关联文档。任一文件不可访问或引文无法复核时返回 404，检索过程中权限或文档发生变化时返回 409。出现 `skipped` 大于 0 时须说明有未解析材料。引用的 `source` 从 1 开始指向本次 `hits`。响应禁止缓存，不接受额外参数或索引管理操作。

## 本机 MCP 任务操作

站点需显式配置 `MCP_TASK_WRITES=1`、有效的 `BETTER_AUTH_URL` 和至少 32 字符的 `BETTER_AUTH_SECRET`。外部站点只接受 HTTPS，隔离测试可用回环地址。仅启用且已注册的登录成员可用，所有 POST 均检查站点来源。

| 入口 | 约束与结果 |
| --- | --- |
| `POST /api/mcp/tasks` | JSON 限 256 KiB。仅允许 `permissions`、`actions`（taskId）、`prepare`（id 与 input）、`preview`、`status`（id）和 `history`（pending、offset）。历史按发起会话隔离，每页最多 20 项。无执行或确认方法。 |
| `POST /api/mcp/decision` | 独立登录的确认端传入 id 获取预览和一次性票据，再传 id 和 answer（ticket、choice）提交本人决定。发起会话不能确认。禁止把票据交给模型。 |
| `GET /mcp/confirm/{id}` | HTML。本人与发起会话相互独立的登录方可核对。展示账号、实际内容、影响和短时表单凭据。读取不会执行。 |
| `POST /mcp/confirm/{id}` | 只接收本站表单的 ticket 和 choice（accept 或 decline）。绑定浏览器会话、操作、本人、预览和有效期。禁止缓存和嵌入。 |
| `GET /mcp/files` 和 `POST /mcp/files` | 网站本人选取单个文件，提交 multipart 表单后沿用任务文件校验及配额，返回未关联编号。 |

`prepare` 可用动作及字段见 [mcp-planning.ts](../web/src/lib/mcp-planning.ts)。create 使用网站任务创建结构。assign 由发布者替换完整名单，至少保留一人。submit 由当前执行人提交本人或小组新版本。review 由发布者通过或退回当前最新版，退回必填原因。complete 由发布者手动结束有执行成员的本轮。reopen 由发布者在 actions 返回 canReopen 时重新开启已完成或已撤销的任务。传入 taskId、deadline（带时区或 null）及 claimsOpen（仅公告可为 true）。确认前重新计算执行名单、个人分工、通知人数及下一轮次，已变化的预览失效。任务操作不能指定其他身份、绕过预览或附带确认字段。

关闭返回 404，身份或会话失效返回 401，权限或来源错误返回 403，其他人的草稿不可见。每人最多同时等待 20 项，超额返回 429。冲突返回 409，须重新核对。状态为 pending、declined、expired 或 done，只有 done 表示执行成功。网络异常先用原编号查回执。

## 组合与个人业务预览

[业务模型](../web/src/lib/mcp-business.ts) 描述工作记录、通知、课程和组合草稿。[扩展操作](../web/src/lib/mcp-extended.ts) 描述小组管理和整表导入。权限响应列出确认渠道、组合上限和可用扩展。综合编辑 replaceTask 由发布者明确提供完整名单、分工与要求附件，需核对是否产生新轮次。

一次 workflow 接受 2 至 8 个独立步骤。确认前重新验证所有步骤，提交前再检查发起和确认会话及有效期。业务记录与回执在同一数据库事务中写入，失败整组回滚。文件传输、主动清理和外部通知投递不在组合事务内。

`GET /api/task-files` 可按 offset 获取本人未关联文件，每页最多 50 项，也可按 id 精确复核。删除前重新核对归属和绑定状态。教务同步继续使用本人接口，独立终端拉取后只形成待核对的整表草稿。

## AI 助手问答、任务草稿与会话持久化

同源已登录启用成员向 `POST /api/assistant` 发送 JSON。服务端从会话确定成员身份。禁止传入成员编号。此接口使用 `application/x-ndjson` 流和 `Cache-Control: private, no-store`。

小程序发送 `X-HenuBCI-Assistant-Mode: task-confirm-v1` 时与网页共用任务草稿与本人确认流程。通用问答请求若收到 `X-HenuBCI-Response-Mode: local`，客户端按站内回答展示卡片，并从外部模型上下文排除该轮。该请求头不授予身份或权限，服务端仍以登录成员、写入开关和业务权限为准。需要布置任务、提交成果、重新提交、通过或退回时，助手只生成待确认草稿，客户端展示内容后由本人确认或取消。明确使用 `read-only` 的客户端仍会拦截写入意图并保持只读。

```json
{"question":"下周三下午有什么课？","detail":false,"model":false,"smart":false,"history":[],"conversationId":1,"ephemeral":false}
```

- 问题最长 2000 字符，`detail` 控制详细程度，`history` 最多六轮，每轮提供 `q` 和 `text`（长对话超出上下文预算时自动保留最近完整轮次，并将更早轮次压缩为紧凑摘要段）。默认仅在站内查询，写操作不执行。
- `conversationId` 指定要追加的本人会话，传入他人或不存在编号返回 `404`。`ephemeral=true` 时不保存会话或消息，不返回 `conversationId` 和 `title`。临时操作草稿单独保存，15 分钟后失效，后续提问每次最多清理 100 份已到期的临时草稿。已确认的业务数据和用量统计仍会保留。普通对话完成后自动创建或追加消息。
- `smart` 和 `model` 不能同时开启。智能选择只发当前问题和六个只读工具定义，模型只能选一个无参数工具，服务端查询，结果不回传模型。站内任务意图优先在本地处理。进入外部模型的通用问答仅发送本次问题与前端筛选的通用问答上下文，不调用业务工具。
- 独立的 `ASSISTANT_ENDPOINT` 指向 HTTPS Chat Completions 完整地址，凭据和模型使用 `ASSISTANT_API_KEY` 和 `ASSISTANT_MODEL`，可选 `ASSISTANT_PRO_MODEL`。不沿用其他服务密钥。未配置时站内查询仍可用。
- 消息类型为增量正文 `delta`、站内链接 `href` 与 `label`、业务结构化元信息（仅非外部模型查询输出 `lead`/`card`/`followUps`/`sourceNote`）、持久化与配额元信息（`done` 前透传 `conversationId`/`title`/`usage`）、结束 `done` 或错误 `error`。客户端需处理流中断。登录失败 401，异源或跨站 `Sec-Fetch-Site` / `OPTIONS` 预检返回 403，参数不合法 400，格式不符 415，限流或冷却返回 429，模型未配置时通用问答返回 503。响应强制携带 `Cache-Control: private, no-store`、`X-Robots-Tag: noindex, nofollow` 与 `X-Content-Type-Options: nosniff`。
- 速率、熔断与灰度保护：单进程最多 8 个并发请求，每位成员同时 1 个、每分钟最多 15 次；单 IP 默认每分钟最多 25 次、并发 3，账号或 IP 在 5 分钟内连续触限 ≥ 5 次对外部模型施加 10 分钟临时冷却（站内只读查询不受影响）。北京时间每日每人最多 60 次模型请求、120000 tokens，全站每日总预算熔断默认 300 次 / 600000 tokens（可通过 `ASSISTANT_GLOBAL_DAILY_CALLS` / `ASSISTANT_GLOBAL_DAILY_TOKENS` 调整），均基于 PostgreSQL `assistant_daily_usage` 事务原子校验，进程重启不丢失；触顶熔断后仍放行站内只读查询。可选环境变量 `ASSISTANT_MODEL_ALLOWLIST`（逗号分隔学号或内部 ID）限制仅白名单成员调用外部模型。

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/assistant/conversations` | 登录成员 | 返回本人会话列表（置顶优先 + 更新时间倒序，最多 50 条）与今日 `usage`（`calls`/`callsLimit: 60`/`tokens`/`tokensLimit: 120000`），`private, no-store` |
| GET | `/api/assistant/conversations/:id` | 本人 | 返回该会话信息与最近 40 轮消息（含三段式卡片元信息），跨账号或不存在返回 `404` |
| PATCH | `/api/assistant/conversations/:id` | 本人 + 同源 | 更新 `title`（去空白 1～80 字）或 `pinned`，跨账号或不存在返回 `404` |
| DELETE | `/api/assistant/conversations/:id` | 本人 + 同源 | 删除本人会话并级联删除消息，跨账号或不存在返回 `404` |

### 会话内布置任务与 AI 接入指南

`POST /api/assistant` 的可选 `taskChat` 与旧版 `taskForm` 互斥。示例为在已有普通会话中修改第二项任务。

```json
{"question":"第二项 README 补充：说明复现步骤","model":false,"detail":false,"conversationId":12,"history":[],"taskChat":{"compose":true,"previous":34}}
```

- 首轮省略 `previous`，普通新对话可省略 `conversationId`。后续使用返回的本人会话编号和最新草稿编号。临时对话发送 `ephemeral:true` 及同一 `taskChat.thread`（UUID）。服务端仅在站内处理任务，不把草稿发给外部模型。
- 先走现有私有文件上传接口，再用 `taskChat.attachment` 传入本人的未关联文件 UUID。每次一份，每项最多五份，每份不超过 10 MB。新增任务沿用当前项的执行对象、时间和交付方式，正文和附件独立。每批最多五项。时间使用北京时间。未说截止日期时会追问，可明确回复「不设截止时间」。
- `action_draft` 卡片的 `taskChat` 提供 `previous`、`count`、`selected`（从 1 开始）、`incomplete` 和可选的 `replaced`。修订不延长首版 15 分钟期限。未填完时不能确认。单纯发送「确认发布」不会写入任务。
- 仅点击当前有效卡片后，调用原确认或取消接口并发送 `scope`。普通会话传 `c:12`，临时会话传 `t:` 加该线程 UUID。会话任务的确认请求不能附带字段改动。跨会话或过期版本拒绝执行，名单变化需重新核对。批量确认全部成功时返回任务编号与各项人数。回执不明时只读查询 `GET /api/assistant/actions/:id`，禁止自动重发。
- `POST /api/tasks` 新增可选 `startsAt`，使用带时区的 ISO 时间。未开始的轮次提交成果返回 `409 NOT_STARTED`。提交权限在网页、小程序和 MCP 共用的服务层核验。
- 「AI 接入中心」返回 `connection` 卡片。`options` 按客户端提供添加服务、授权、试用和排错步骤，`selected` 指示初始选项。`/ai-connect?client=` 接收相同名称并检查当前网关。指南可预览，授权和安装能力仍由站点配置和客户端决定。指南不包含令牌。

### 实验室知识库

#### 文档整理与共享

仅登录且启用的本站成员可操作，写入要求同源。逐份上传沿用 `POST /api/task-files`，检索候选限未关联任务、未标记删除且格式受支持的文档。个人整理不授予阅读或下载权限。MCP 保持只读。

`GET /api/assistant/knowledge/shares` 返回 `data.{files,pinned,labels,groups,hasMore}`。文档含 `id/name/owner/audience/group` 和当前成员的 `folder`（ID 或 null）、`tags`（ID 数组）、`favorite`。分类列表含 `id/kind/name`。仅返回当前成员可见范围，响应禁止缓存。

- `scope=mine|shared` 默认 mine。文件名子串 `q`、`type=PDF|DOCX|XLSX|MD|CSV|TXT`、`folder=ID|none`、`tag=ID`、`favorite=1` 可组合，省略表示不限。按创建时间和 ID 降序，每页 50 份，`offset` 默认为 0。
- `pin` 可传最多 4 个逗号分隔的 UUID，用于跨页联查。仍符合条件且不在当前页的文档单列在 `pinned`，不占本页名额，不纳入本页全选。
- `POST /api/assistant/knowledge/shares` 仅上传者可设置 `file` 和 `audience=private|lab|group`。仅 group 要求传本人所在的 `group`。private 撤销共享。

`POST /api/assistant/knowledge/organization` 仅接受以下 JSON 操作，成员身份取自会话。成功返回 `{ok:true}`，创建和重命名还返回 `data.id`。

| action | 其他字段 | 效果 |
| --- | --- | --- |
| create / rename / remove | `kind` 为 folder 或 tag。新建传 name，改名传 id 和 name，移除传 id | 名称规范化后 1–32 字符，同类不重名，每类每人最多 100 个。移除分类保留文档 |
| move | files、folder | 指定文件夹 ID，传 null 移回未分类 |
| tag | files、tag、value | 指定标签 ID，布尔值决定添加或移除，保留其他标签 |
| favorite | files、value | 布尔值决定收藏或取消 |
| delete | files、confirm 必须为 true | 仅上传者可删除未关联原文，共享同步失效 |

`files` 要求 1–50 个互异 UUID。整批重新验证后再写，未登录 401，游客或跨站写入 403，分类或文档不可用 404，同名、已关联或达上限 409，输入无效 422。文件清理阶段若有失败，返回 503 和完成、失败数量，失败项可从未提交附件中重试。

#### 文档摘要、版本与差异

文档列表的 `version` 为当前版本号，单份原文默认为 1。列表、分享、整理和知识库检索只接受当前版。以下接口要求已登录的启用成员及可信 Origin，成功响应使用 `private, no-store`。ID 均为附件 UUID。

| 请求 | 参数 | 返回及限制 |
| --- | --- | --- |
| `POST /api/assistant/knowledge/versions` | JSON `{action:"read", file, to?, from?}` | `file` 必须是当前版。`to` 默认为当前版，可选同一文档的历史版本。传入不同的 `from` 时从该基准向 `to` 比较。共享读者仅可读获权的当前版 |
| `PUT /api/assistant/knowledge/versions?previous=<当前版ID>` | multipart 单一字段 `file` | 仅上传者可追加同格式的非空文件，单文件上限 10 MiB，整个请求上限 11 MiB。MD 和 Markdown 视为同一种格式 |
| `POST /api/assistant/knowledge/versions` | JSON `{action:"restore", file, source, confirm:true}` | 仅上传者可将同一文档的历史版本 `source` 复制为新的当前版，须指定原当前版 `file` |

读取成功返回 `data.{versions,selected,summary,warnings,comparison?}`。版本按序号降序排列，每项含 `id/name/version/size/created`。`selected` 为所读附件 ID。摘要最多 5 条，优先选择限制条件、时间及对比中有变化的内容。摘要和差异中的摘录含 `text/location/locator`，用对应版本的附件 ID 打开授权预览。解析受限或失败时检查 `warnings`。

`comparison` 含 `from/to/counts/changes/more`。按提取到的正文片段和表格字段统计 `added/removed/modified`，明细最多 80 项，`more` 表示仍有未展示的差异。新增仅含 `after`，删除仅含 `before`，修改含两者。单份最多处理 1,200 个片段、160,000 个字符，PDF 最多 32 页，Excel 最多 4 个工作表，纯文本类最多 256 KiB。排版、图片和公式本身不参与比较。

上传与恢复成功返回 201 及 `data.{id,name,size}`。新版本使用独立额度，撤销原共享，新版本默认私有。无权或版本不可用返回 404，内容相同、超过版本上限或分析期间版本变化返回 409，输入无效返回 422，限流返回 429，分析繁忙返回 503，磁盘空间不足返回 507。

#### 检索、问答与引用

`POST /api/assistant/knowledge` 可传 `file`（单个 UUID）或 `files`（1–4 个互异 UUID），两者互斥，均不能与 `task` 同传。按请求顺序逐份校验归属或当前共享权限以及未关联状态，任一不可用返回 404，返回结果前重新核验。多选时返回 `comparison.fields`、`documents` 和 `notes`。每份文档的 cells 对应 fields，values 中的 source 是从 1 开始的 hits 序号，quote 为摘录。 引用会附带 locator。PDF 是 pdf-page 和页码，DOCX 是 docx-paragraph 和段落号，XLSX 是 xlsx-cell 和工作表加单元格，普通文本是 text-line。前端使用授权预览链接跳转，Word 与 Excel 由受控 HTML 定位页显示摘录，PDF 保持页码预览。缺项不补值。同项多条证据保留最多两条，避免直接算术。比较仅覆盖已提取片段，不能排除原文还有其他数据。明确请求合计时按同单位记录计算，不去重。无匹配指标且已启用站内模型时按文件分别问答，展示通过校验的原文。

单份个人文件传 `local:true`、`index:"inspect"` 或 `index:"rebuild"`，并带非空 question（界面使用“索引”），返回 `{indexed,total}`。仅检查或重建无关键词时最多 12 个候选位置的向量，非全文索引。需同时配置本机模型和索引目录。普通任务请求不支持此操作。

关键词和站内模型检索共用文件解析，每份附件另选最多 12 个候选位置。PDF 最多读前 32 页文字层，同页按问题选取片段。无文字层的页面最多尝试 4 页本地简体中文 OCR，开始下一页前检查 12 秒预算。仅保留置信度至少 55 的行，位置标注 OCR，须核对原图。普通摘录仍限前 8 页文字层，不做 OCR。DOCX 在解压限额内按段落匹配。XLSX 最多处理 4 张工作表，默认首行作列名、A 列作行标识。按明确合并区域解析双层列头、跨行分组与第二列子项，支持单行合并标题。每表最多 2048 个合并区域、合计 20000 个合并坐标。若提供了行列上下文，返回的 `table` 包含 `key` 和 `column`，引文来自组合后的片段，可能带表头单位。核对时请按工作表 XML 名及单元格地址查看原值。

按行、段落或 PDF 页内句子组织正文。超过 280 个 UTF-16 码元的段落优先在句末切分，无合适断句时相邻块重叠约 40 个码元。长段引用附段内字符范围。单元格保留行键、列名和坐标。限定文档后优先把精确命中放入候选池，通过相似度下限的片段按余弦分数加 0.08 / 关键词名次排序，明确的表格交点优先。

可选设置 `KNOWLEDGE_INDEX_DIR` 为服务端专用、非公开、可写的绝对目录（建议权限 0700）。使用 Node 内置 SQLite，按成员、模型版本信息和片段内容的组合摘要存向量，不存原文和问题。每次先重新读取获授权资料，按需补算向量。只在后续检索时淘汰写入超过 7 天的记录，全库上限 4096 条。删除资料不会即时擦除旧向量，应将目录按敏感数据保护。未配置或不可用时实时计算。

默认仅做关键词检索。若设置 `KNOWLEDGE_OLLAMA_PORT`、`KNOWLEDGE_EMBED_MODEL` 和 `KNOWLEDGE_CHAT_MODEL`，成员可以勾选站内模型并发送 `local:true`。仅连接应用所在网络命名空间的 127.0.0.1，需预先部署可信的离线 Ollama 服务及本地模型。模型核验通过后，至多 64 条候选片段参与向量排序，返回至多 6 条，单项问题只用首条生成。行列和单位唯一匹配的数值可直接提取。多项问题可从同一来源提取 2 至 4 个字段，由 answer.parts 列出各自的 text、source 和 quote。此时 answer.text 为组合文本，顶层 source 和 quote 仅指第一项。attachment 是本次请求中的附件顺序号。可选 `answer` 字段中 `source` 从 1 开始指向 `hits`，`quote` 必须出现在该原文中。生成失败或引文校验失败时省略回答，向量服务不可用时保留关键词结果。

`POST /api/assistant/knowledge` 为登录成员提供同源只读检索。请求体为 `{"question":"样本量是多少？","task":12}`，问题 1 至 120 字，任务编号可省略。响应为 `{hits,tasks,files,skipped}`，最多返回六条原文，每条包含 `task,title,round,source,location,text`。问题不进入 URL，响应禁止缓存，不写入对话历史，不调用外部模型。

默认从最近更新的八项本人发布或参与的任务中检索当前轮。发布者可查当前有效的最新成果，执行成员限本人或所属共同交付成果。每项最多八份成果，每次最多读取四份附件，提取范围沿用原文摘录接口。名单不一致的任务跳过。附件处理后来源发生变化时返回 `409`，需重新查询。无匹配和无可见资料都返回空结果，不能据此判断资料不存在。

### 受控写操作确认闭环（v0.15.0，默认关闭）

任务按完整姓名或组名匹配，重名时选择带内部编号的候选对象。未指定执行对象时请先补充对象。草稿列出执行成员、截止时间和交付方式。日期按北京时间当天结束计算。批量已读只覆盖生成草稿时最近的 50 条本人未读通知，返回实际更新数。

确认需要 JSON 对象。会话任务按上节传递 `scope`，其他草稿无修改时传 `{}`。损坏的 JSON、空请求体、无效日期或不适用的字段返回 `400`。确认前重新核对成员和小组，发生变更或旧版缺少快照时取消该任务草稿并返回 `409`，需要重新选择对象。

用户重新打开会话时，服务端按本人和草稿编号批量读取最新回执。待确认卡片到期、窗口恢复焦点、网络恢复或确认响应丢失时，客户端主动核对状态。无法核对时暂停该卡片的操作，仅允许再次查询，不自动重新提交。已取消和已过期的卡片无法执行。

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/api/assistant/actions/:id` | 本人 | 返回最新 `{card}`，使用 `private, no-store`。关闭写入后仍可读。无效编号返回 `400`，未登录、游客和已停用账号返回 `401`，跨账号、不存在或已清理返回 `404`。查询失败时不能据此判断业务是否已执行。 |

仅当服务端显式配置 `ASSISTANT_WRITES_ENABLED=1` 时启用（默认 `0` 关闭，关闭时保持 0-token 写意图拦截，确认接口返回 `403`）。支持受控写操作：`create_task`（布置任务）、`create_work`（记录个人工作进展）、`mark_notifications_read`（批量标记本人未读通知已读，单次上限 50 条）、`submit_result`（提交或重交成果）、`approve_result`（验收通过）和 `return_result`（退回修改）；其他危险写操作（如删课、改他人记录）仍直接拒绝。命中受控写意图时，`POST /api/assistant` 不直接写业务表，而是创建 15 分钟有效的 `pending` 草稿并返回 `kind: "action_draft"` 交互式确认卡片。

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| POST | `/api/assistant/actions/:id/confirm` | 本人 + 同源 + 开关开启 | 校验 `Origin`、`Sec-Fetch-Site`、`OPTIONS` 403、`student_id` 归属与 15 分钟有效期；支持可选 `edits`（标题/说明/截止日期/工作状态，经 Zod 严格校验）；事务 `FOR UPDATE` 行锁防并发双击重放并执行业务写入，返回 `{ status: "confirmed", card, result }`。跨账号/不存在返回 `404`，已处理返回 `409`，已过期返回 `410`，未开启或跨源返回 `403` |
| POST | `/api/assistant/actions/:id/cancel` | 本人 + 同源 | 将本人 `pending` 草稿置为 `cancelled`（不写入业务表），返回 `{ status: "cancelled", card }`；已确认返回 `409`，跨账号/不存在返回 `404` |
