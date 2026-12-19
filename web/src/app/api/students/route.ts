import { getMemberDirectory } from "@/lib/schedule-service";
import { getCurrentViewer, guestMember, unauthorized } from "@/lib/server-auth";

export async function GET(request: Request) {
  const viewer = await getCurrentViewer(request.headers);
  if (!viewer) return unauthorized();
  const query = new URL(request.url).searchParams.get("q")?.slice(0, 80) ?? "";
  // Guest search must only match text that guests can actually see.
  const keyword = query.trim().toLowerCase();
  const data = viewer.kind === "guest"
    ? (await getMemberDirectory()).map(guestMember).filter((member) =>
        !keyword || member.name.toLowerCase().includes(keyword) ||
        member.studentNo?.toLowerCase().includes(keyword))
    : await getMemberDirectory(query);
  return Response.json({ data }, { headers: { "Cache-Control": "private, no-store" } });
}
