import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { getCurrentMember } from "@/lib/server-auth";
import { bundleLink, remoteEndpoint, selectedClient, trialSite } from "@/lib/ai-connect";
import { dshRepository } from "@/lib/dsh-index";
import { remoteChatEnabled } from "@/lib/mcp-chat-grant";
import Connect from "./connect";

export const dynamic = "force-dynamic";

export default async function AiConnect({ searchParams }: { searchParams: Promise<{ client?: string | string[] }> }) {
  const requested = (await searchParams).client;
  const client = requested === undefined ? "DSH" : selectedClient(requested);
  const member = await getCurrentMember();
  if (!member) {
    const next = requested === undefined ? "/ai-connect" : "/ai-connect?" + new URLSearchParams({ client });
    redirect("/login?" + new URLSearchParams({ next }));
  }
  const endpoint = remoteEndpoint(process.env.MCP_CONNECT_ENABLED, process.env.BETTER_AUTH_URL);
  const trial = trialSite(endpoint, process.env.MCP_CONNECT_TRIAL);
  const repository = endpoint ? dshRepository(process.env.MCP_DSH_INDEX_REPOSITORY, trial) : null;
  return <AppShell connectEnabled={Boolean(endpoint)} currentUser={{ name: member.name, studentNo: member.studentNo }}>
    <Connect trial={trial} repository={repository} siteChat={remoteChatEnabled()} initialClient={client}
      endpoint={endpoint} bundle={bundleLink(process.env.MCP_BUNDLE_VERSION)} />
  </AppShell>;
}
