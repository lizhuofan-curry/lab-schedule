import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import { z } from "zod";
import { sqlClient as sql } from "@/db";

export const kinds = ["assignment", "delivery", "review", "deadline"] as const;
type Kind = (typeof kinds)[number];
const template = z
  .object({
    id: z.string().regex(/^[\w-]{20,100}$/),
    fields: z
      .array(
        z
          .string()
          .regex(/^(thing|time|date|phrase|name|character_string|number)\d+$/),
      )
      .min(3)
      .max(4),
  })
  .refine((v) => new Set(v.fields).size === v.fields.length);
export function config() {
  const {
    WECHAT_REMINDERS_ENABLED: enabled,
    WECHAT_MINI_APP_ID: appid,
    WECHAT_MINI_APP_SECRET: secret,
    WECHAT_REMINDER_KEY: key,
    WECHAT_REMINDER_TEMPLATES: templates,
    WECHAT_REMINDER_STAGE: stage,
  } = process.env;
  if (
    enabled !== "1" ||
    !appid ||
    !secret ||
    !key ||
    !templates ||
    !/^[a-f0-9]{64}$/i.test(key) ||
    !stage ||
    !["developer", "trial", "formal"].includes(stage)
  )
    return;
  const audience = process.env.WECHAT_REMINDER_STUDENT_NO?.trim();
  if (!audience || !/^(?:[a-zA-Z0-9_-]+|\*)$/.test(audience)) return;
  try {
    const parsed = z
      .partialRecord(z.enum(kinds), template)
      .parse(JSON.parse(templates));
    if (
      kinds.some(
        (kind) => kind !== "assignment" && parsed[kind]?.fields.length === 3,
      )
    )
      return;
    const ids = Object.values(parsed).map((t) => t.id);
    if (ids.length && new Set(ids).size === ids.length)
      return {
        audience,
        appid,
        secret,
        key: Buffer.from(key, "hex"),
        templates: parsed,
        stage,
      };
  } catch {
    return;
  }
}
type Config = NonNullable<ReturnType<typeof config>>;
async function remote(url: string, body?: object) {
  const response = await fetch("https://api.weixin.qq.com/" + url, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(7000),
    ...(body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (!response.ok) throw Error("wechat unavailable");
  const data = await response.json();
  if (data.errcode) throw Error("wechat rejected");
  return data;
}
export async function registerGrant(
  c: Config,
  user: string,
  kind: Kind,
  code: string,
) {
  const tpl = c.templates[kind];
  if (!tpl) return false;
  const { openid } = await remote(
    "sns/jscode2session?" +
      new URLSearchParams({
        appid: c.appid,
        secret: c.secret,
        js_code: code,
        grant_type: "authorization_code",
      }),
  );
  if (typeof openid !== "string" || !openid) return false;
  const identity = createHash("sha256")
    .update(c.appid + ":" + openid)
    .digest("hex");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", c.key, iv);
  cipher.setAAD(Buffer.from(JSON.stringify([user, kind, tpl.id, c.appid])));
  const sealed = Buffer.concat([
    iv,
    cipher.update(openid, "utf8"),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64");
  const rows =
    await sql`insert into wechat_reminders(user_id,kind,template,recipient)
    select user_id,${kind},${tpl.id},${sealed} from wechat_bindings
    where user_id=${user} and identity=${identity}
      and exists (select 1 from students s where s.user_id=${user} and s.enabled
        and (${c.audience}='*' or s.student_no=${c.audience}))
    on conflict(user_id,kind) do update set id=default,created_at=now(),recipient=excluded.recipient,template=excluded.template
    where wechat_reminders.created_at < now()-interval '7 days' or wechat_reminders.template<>excluded.template returning id`;
  return rows.length === 1;
}
function recipient(
  c: Config,
  row: { recipient: string; user_id: string; kind: string; template: string },
) {
  const bytes = Buffer.from(row.recipient, "base64");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    c.key,
    bytes.subarray(0, 12),
  );
  decipher.setAAD(
    Buffer.from(JSON.stringify([row.user_id, row.kind, row.template, c.appid])),
  );
  decipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([
    decipher.update(bytes.subarray(12, -16)),
    decipher.final(),
  ]).toString();
}
let token: { value: string; until: number; app: string } | undefined;
async function access(c: Config) {
  if (!token || token.app !== c.appid || token.until < Date.now()) {
    const t = await remote("cgi-bin/stable_token", {
      grant_type: "client_credential",
      appid: c.appid,
      secret: c.secret,
      force_refresh: false,
    });
    if (!t.access_token || !Number.isFinite(t.expires_in))
      throw Error("invalid token");
    token = {
      value: t.access_token,
      until: Date.now() + (t.expires_in - 300) * 1000,
      app: c.appid,
    };
  }
  return token.value;
}
const clock = (v: Date | string) =>
  new Date(new Date(v).getTime() + 28800000)
    .toISOString()
    .slice(0, 16)
    .replace("T", " ");
const shorten = (s: string, n: number) =>
  Array.from(s.replace(/\s+/g, " ").trim()).slice(0, n).join("");
// Read committed events independently. No writes to tasks or inbox, even on provider failure.
export async function dispatch(c: Config) {
  await sql`delete from wechat_reminders where created_at < now()-interval '7 days'`;
  // Events and notifications use PostgreSQL now() in the same task transaction.
  const eligible = sql`select g.*,s.id as student,s.name as member, e.* from wechat_reminders g
    join students s on s.user_id=g.user_id and s.enabled
      and (${c.audience}='*' or s.student_no=${c.audience})
    cross join lateral (
      select r.title,r.deadline,pub.name as publisher,t.id as task,r.id as round_id,
        n.created_at as happened,ev.action,sub.author_name
      from task_notifications n join task_rounds r on n.round_id=r.id
      join collab_tasks t on r.task_id=t.id and t.current_round=r.number
      join students pub on pub.id=t.publisher_id
      left join task_events ev on ev.round_id=r.id and ev.created_at=n.created_at
        and ev.action in ('submitted','approved','returned')
      left join task_submissions sub on sub.round_id=r.id and sub.id::text=ev.detail->>'submissionId'
      where n.recipient_id=s.id and n.created_at>g.created_at and n.created_at>now()-interval '30 minutes'
        and n.read_at is null and t.status!='cancelled' and (
         (g.kind='assignment' and n.assignment and t.status='active'
           and (r.deadline>now() or (r.deadline is null and ${c.templates.assignment?.fields.length === 3}))
           and exists(select 1 from task_participants a where a.round_id=r.id and a.active and a.student_id=s.id))
         or (g.kind='delivery' and s.id=t.publisher_id and ev.action='submitted' and sub.status='pending'
          and t.status='active' and not exists(select 1 from task_submissions newer where newer.round_id=r.id
            and newer.subject_key=sub.subject_key and newer.version>sub.version))
         or (g.kind='review' and ev.action in ('approved','returned') and sub.author_id=s.id
           and not exists(select 1 from task_submissions newer where newer.round_id=r.id
             and newer.subject_key=sub.subject_key and newer.version>sub.version)))
      union all
      select r.title,r.deadline,pub.name,t.id,r.id,r.deadline,'','' from task_participants p
      join task_rounds r on p.round_id=r.id join collab_tasks t on r.task_id=t.id and t.current_round=r.number
      join students pub on pub.id=t.publisher_id
      where g.kind='deadline' and p.student_id=s.id and p.active and t.status='active'
        and r.deadline>now() and r.deadline<=now()+interval '24 hours'
        and not exists(select 1 from task_submissions sub where sub.round_id=r.id
          and sub.subject_key=case when t.delivery='shared' then 'shared' else 'member:'||s.id||':'||p.generation end
          and sub.status in ('pending','approved') and sub.version=(select max(v.version) from task_submissions v
          where v.round_id=r.id and v.subject_key=sub.subject_key))
      order by happened limit 1
    ) e where g.template in ${sql(Object.values(c.templates).map((t) => t.id))} `;
  const rows =
    await sql`select * from (${eligible}) candidates order by id limit 10`;
  for (const row of rows) {
    const kind = row.kind as Kind;
    const tpl = c.templates[kind];
    if (!tpl || tpl.id !== row.template) continue;
    try {
      const title = shorten(row.title, 20);
      const values =
        kind === "assignment"
          ? [
              title,
              row.publisher,
              clock(row.happened),
              row.deadline ? clock(row.deadline) : "",
            ]
          : kind === "delivery"
            ? [title, row.author_name, clock(row.happened), "待验收"]
            : kind === "review"
              ? [
                  title,
                  row.action === "approved" ? "已通过" : "需修改",
                  "请进入任务查看详情",
                  row.member,
                ]
              : [
                  title,
                  clock(row.deadline),
                  Math.max(
                    1,
                    Math.ceil(
                      (new Date(row.deadline).getTime() - Date.now()) / 60000,
                    ),
                  ) + (tpl.fields[2].startsWith("number") ? "" : "分钟"),
                  "请及时提交成果",
                ];
      const data = Object.fromEntries(
        tpl.fields.map((field, i) => [
          field,
          {
            value: shorten(
              values[i],
              field.startsWith("name")
                ? 10
                : field.startsWith("phrase")
                  ? 5
                  : 20,
            ),
          },
        ]),
      );
      const touser = recipient(c, {
        recipient: row.recipient,
        user_id: row.user_id,
        kind,
        template: tpl.id,
      });
      const credential = await access(c);
      if (kind === "deadline" && new Date(row.deadline).getTime() <= Date.now())
        continue;
      // Atomic claim before sending. Never replay uncertain external responses.
      const claimed =
        await sql`delete from wechat_reminders g using (${eligible}) hit
        where g.id=${row.id} and hit.id=g.id and hit.student=${row.student}
          and hit.task=${row.task} and hit.round_id=${row.round_id}
          and hit.title=${row.title} and hit.happened=${row.happened}
        returning g.id`;
      if (!claimed.length) continue;
      const result = await remote(
        "cgi-bin/message/subscribe/send?access_token=" +
          encodeURIComponent(credential),
        {
          touser,
          template_id: tpl.id,
          miniprogram_state: c.stage,
          data,
          page: "pages/index/index?task=" + row.task + "&round=" + row.round_id,
        },
      );
      if (result.errcode !== 0) throw Error("not confirmed");
    } catch {
      console.warn("WeChat reminder unavailable", kind);
    }
  }
}
export function startReminders() {
  const c = config();
  if (!c) return;
  async function run() {
    try {
      await dispatch(c!);
    } catch {
      console.warn("WeChat reminder check failed");
    } finally {
      setTimeout(run, 60000).unref();
    }
  }
  setTimeout(run, 10000).unref();
}
