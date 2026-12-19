import { z } from "zod";
import { sqlClient as sql } from "@/db";
import { config, kinds, registerGrant } from "@/lib/wechat-reminders";
import { memberFor, readInput, taskError } from "@/lib/task-http";
const kind = z.enum(kinds);
const input = z.discriminatedUnion("action", [
  z.object({ action: z.literal("cancel"), kind }).strict(),
  z
    .object({
      action: z.literal("subscribe"),
      kind,
      code: z.string().min(1).max(256),
      template: z.string().max(100),
    })
    .strict(),
]);
function reply(data: object, status = 200) {
  return Response.json(
    { data },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}
export async function GET(request: Request) {
  try {
    const c = config();
    if (!c) return reply({ options: [] });
    const { userId, studentNo } = await memberFor(request);
    if (c.audience !== "*" && c.audience !== studentNo) return reply({ options: [] });
    const [bound] =
      await sql`select 1 from wechat_bindings where user_id=${userId}`;
    if (!bound) return reply({ options: [], bind: true });
    const grants =
      await sql`select kind,template from wechat_reminders where user_id=${userId} and created_at>=now()-interval '7 days'`;
    return reply({
      options: kinds.flatMap((k) =>
        c.templates[k]
          ? [
              {
                kind: k,
                template: c.templates[k].id,
                requiresDeadline:
                  k === "assignment" && c.templates[k].fields.length === 4,
                active: grants.some(
                  (g) => g.kind === k && g.template === c.templates[k]?.id,
                ),
              },
            ]
          : [],
      ),
    });
  } catch (e) {
    return taskError(e);
  }
}
export async function POST(request: Request) {
  try {
    const { userId, studentNo } = await memberFor(request, true);
    const v = await readInput(request, input);
    if (v.action === "cancel") {
      await sql`delete from wechat_reminders where user_id=${userId} and kind=${v.kind}`;
      return reply({ ok: true });
    }
    const c = config();
    if (!c || (c.audience !== "*" && c.audience !== studentNo) || c.templates[v.kind]?.id !== v.template)
      return reply({ ok: false }, 409);
    return reply({ ok: await registerGrant(c, userId, v.kind, v.code) });
  } catch (e) {
    return taskError(e);
  }
}
