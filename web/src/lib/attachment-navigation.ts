// Only full browser navigations should enter the interactive sign-in flow.
export function attachmentLogin(request: Request, id: string) {
  const mode = request.headers.get("sec-fetch-mode");
  if (mode !== "navigate" && (mode || !request.headers.get("accept")?.includes("text/html"))) return null;
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) return null;
  const query = new URL(request.url).searchParams;
  let target = "/api/task-files/" + id;
  if (query.get("preview") === "1") {
    target += "?preview=1";
    const page = query.get("page");
    if (page && /^[1-9]\d{0,8}$/.test(page)) target += "&page=" + page;
  }
  return "/login?next=" + encodeURIComponent(target);
}

export function isAttachmentReturn(path: string | null): boolean {
  return !!path && /^\/api\/task-files\/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}(?:\?preview=1(?:&page=[1-9]\d{0,8})?)?$/i.test(path);
}
