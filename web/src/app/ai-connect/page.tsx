import { redirect } from "next/navigation";
import { AppShell, PageHeader } from "@/components/app-shell";
import { getCurrentMember } from "@/lib/server-auth";
import { bundleLink, remoteEndpoint } from "@/lib/ai-connect";
import Connect from "./connect";

export const dynamic = "force-dynamic";

export default async function AiConnect() {
  const member = await getCurrentMember();
  if (!member) redirect("/login?next=/ai-connect");
  const endpoint = remoteEndpoint(process.env.MCP_CONNECT_ENABLED, process.env.BETTER_AUTH_URL);
  return <AppShell currentUser={{ name: member.name, studentNo: member.studentNo }}>
    <PageHeader eyebrow="个人设置" title="AI 接入中心" description="选择客户端，复制配置。你可以随时撤销访问权限。" />
    <Connect endpoint={endpoint} bundle={bundleLink(process.env.MCP_BUNDLE_VERSION)} />
  </AppShell>;
}
