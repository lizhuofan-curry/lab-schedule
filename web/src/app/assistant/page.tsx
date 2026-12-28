import { localConfig } from "@/lib/knowledge-local";
import { redirect } from "next/navigation";
import { getCurrentMember } from "@/lib/server-auth";
import { modelConfig } from "@/lib/assistant-model";
import Assistant from "./assistant";
export const metadata = { title: "AI 助手 · HenuBCI" };
export default async function Page() {
  const member = await getCurrentMember();
  if (!member) redirect("/login?next=/assistant");
  return (
    <Assistant
      key={member.studentId}
      localKnowledge={!!localConfig(process.env)}
      modelEnabled={Boolean(modelConfig(process.env))}
      writesEnabled={process.env.ASSISTANT_WRITES_ENABLED === "1"}
    />
  );
}
