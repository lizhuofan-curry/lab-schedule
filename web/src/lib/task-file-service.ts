import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, statfs, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CurrentMember } from "./server-auth";
import { fileRecord, saveFileRecord, markFileDeletion, finishFileDeletion, TaskError } from "./task-service";
import { validateTaskFile, taskFilePreviewType } from "./task-file-rules";
import { attachmentPassages } from "./assistant-excerpts";
import { taskPdfPage } from "./task-pdf-preview";

// Runtime uploads are private volume data, never bundled with application files.
function root() {
  return path.resolve(
    /* turbopackIgnore: true */ process.env.TASK_UPLOAD_DIR ||
      "data/task-files",
  );
}
function filePath(id: string) {
  if (!/^[a-f0-9-]{36}$/i.test(id))
    throw new TaskError("FILE_NOT_FOUND", "文件不存在，请返回任务详情。", 404);
  return path.join(/* turbopackIgnore: true */ root(), id);
}
function quota(name: string, fallback: number) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new TaskError(
      "STORAGE_FULL",
      "文件存储配置无效，请联系项目维护者。",
      507,
    );
  return value;
}
export async function uploadTaskFile(file: File, actor: CurrentMember, revision?: {previous:string;source?:string}) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = path
    .basename(file.name.replaceAll("\\", "/"))
    .replace(/[\x00-\x1f\x7f]/g, "")
    .slice(0, 180);
  try {
    validateTaskFile(name, bytes);
  } catch (error) {
    throw new TaskError("INVALID_FILE", (error as Error).message);
  }
  const id = randomUUID();
  const target = filePath(id);
  const userQuota = quota("TASK_USER_QUOTA_BYTES", 200 * 1024 * 1024);
  const totalQuota = quota("TASK_TOTAL_QUOTA_BYTES", 2 * 1024 * 1024 * 1024);
  await mkdir(root(), { recursive: true, mode: 0o700 });
  const fs = await statfs(root());
  if (Number(fs.bavail) * Number(fs.bsize) < bytes.length + 256 * 1024 * 1024)
    throw new TaskError(
      "STORAGE_FULL",
      "磁盘空间不足，请改用链接提交或联系项目维护者。",
      507,
    );
  await writeFile(target, bytes, { flag: "wx", mode: 0o600 });
  try {
    await saveFileRecord(
      {
        id,
        creatorId: actor.studentId,
        name,
        size: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      },
      userQuota,
      totalQuota,
      revision ? {...revision,actor} : undefined,
    );
  } catch (error) {
    await unlink(target).catch(() => {});
    throw error;
  }
  return { id, name, size: bytes.length };
}
export async function deleteTaskFile(id: string, actor: CurrentMember) {
  await markFileDeletion([id], actor);
  await removeMarked(id, actor);
}

export async function deleteLibraryFiles(ids: string[], actor: CurrentMember) {
  await markFileDeletion(ids, actor, true);
  const failed: string[] = [];
  for (const id of ids) {
    try { await removeMarked(id, actor); }
    catch { failed.push(id); } // Keep pending rows and quota for explicit retry.
  }
  if (failed.length) throw new TaskError("FILE_DELETE_FAILED",
    `已清理 ${ids.length-failed.length} 份，另有 ${failed.length} 份未完成，请在未提交附件中重试。`, 503);
}

async function removeMarked(id: string, actor: CurrentMember) {
  const target = filePath(id);
  try {
    await unlink(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      throw new TaskError("FILE_DELETE_FAILED", "文件清理失败，额度尚未释放；请在未提交附件列表重试，持续失败请联系项目维护者。", 503);
  }
  await finishFileDeletion(id, actor);
}
function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const first = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const last = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first >= size || last < first || (!match[1] && Number(match[2]) === 0))
    return null;
  return { first, last };
}

export async function readVerifiedTaskFile(id: string, actor: CurrentMember) {
  const file = await fileRecord(id, actor);
  let bytes: Buffer;
  try {
    bytes = await readFile(/* turbopackIgnore: true */ filePath(id));
  } catch {
    throw new TaskError(
      "FILE_NOT_FOUND",
      "文件暂不可用，请联系发布者或项目维护者检查备份。",
      404,
    );
  }
  if (
    bytes.length !== file.size ||
    createHash("sha256").update(bytes).digest("hex") !== file.sha256
  )
    throw new TaskError(
      "FILE_CORRUPTED",
      "文件校验失败，请联系项目维护者恢复备份。",
      500,
    );
  return { file, bytes };
}

export async function previewTaskPdfPage(id: string, actor: CurrentMember, value: string) {
  if (!/^[1-9]\d{0,8}$/.test(value))
    throw new TaskError("INVALID_PDF_PAGE", "页码无效，请重新打开预览。", 422);
  const { file, bytes } = await readVerifiedTaskFile(id, actor);
  if (taskFilePreviewType(file.name) !== "application/pdf")
    throw new TaskError("FILE_PREVIEW_UNSUPPORTED", "只有 PDF 支持逐页预览。", 422);
  const page = await taskPdfPage(bytes, file.sha256, Number(value));
  return new Response(new Uint8Array(page.jpeg), {
    headers: {
      "content-type": "image/jpeg",
      "content-length": String(page.jpeg.length),
      "x-pdf-pages": String(page.total),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    },
  });
}

export async function downloadTaskFile(
  id: string,
  actor: CurrentMember,
  preview = false,
  range: string | null = null,
) {
  const { file, bytes } = await readVerifiedTaskFile(id, actor);
  const mime = preview ? taskFilePreviewType(file.name) : "application/octet-stream";
  if (!mime) throw new TaskError("FILE_PREVIEW_UNSUPPORTED", "该格式暂不支持站内预览，请下载后查看。", 422);
  if (preview && mime.startsWith("text/") && bytes.length > 256 * 1024)
    throw new TaskError("FILE_PREVIEW_TOO_LARGE", "文本较长，无法完整预览，请下载后查看。", 422);
  const headers = new Headers({
    "content-type": mime,
    "content-disposition": `${preview ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.name)}`,
    "content-length": String(file.size),
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
  });
  if (mime === "application/pdf") {
    headers.set("accept-ranges", "bytes");
    headers.set("cache-control", "private, no-store, no-transform");
    if (range) {
      const selected = byteRange(range, bytes.length);
      if (!selected) {
        headers.set("content-range", `bytes */${bytes.length}`);
        headers.set("content-length", "0");
        return new Response(null, { status: 416, headers });
      }
      const { first, last } = selected;
      headers.set("content-range", `bytes ${first}-${last}/${bytes.length}`);
      headers.set("content-length", String(last - first + 1));
      return new Response(new Uint8Array(bytes.subarray(first, last + 1)), { status: 206, headers });
    }
  }
  return new Response(new Uint8Array(bytes), { headers });
}

function htmlEscape(value: string) {
  return value.replace(/[&<>"']/g, c => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[c]!));
}

export async function previewTaskFileLocation(id: string, actor: CurrentMember, kind: string, value: string) {
  const { file, bytes } = await readVerifiedTaskFile(id, actor);
  const ext = file.name.toLowerCase().split(".").pop() ?? "";
  if (!(["docx", "xlsx", "md", "txt", "csv", "markdown"] as string[]).includes(ext))
    throw new TaskError("FILE_PREVIEW_UNSUPPORTED", "该格式暂不支持定位预览，请下载后查看。", 422);
  if (!/^(docx-paragraph|xlsx-cell|text-line)$/.test(kind) || value.length > 80)
    throw new TaskError("INVALID_LOCATION", "引用位置无效。", 422);
  const target = kind === "docx-paragraph" ? `段落 ${value}` :
    kind === "xlsx-cell" ? value.replace(":", " · ") : `第 ${value} 行`;
  const selected = await attachmentPassages(file.name, bytes, async () => "", undefined, [], target);
  if (!selected.length) throw new TaskError("LOCATION_NOT_FOUND", "找不到引用位置，请打开原文件核对。", 404);
  const body = selected.map(p => `<article id="citation-location"><h2>${htmlEscape(p.location)}</h2><p>${htmlEscape(p.text)}</p></article>`).join("");
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${htmlEscape(file.name)} · 引用定位</title><style>body{overflow-wrap:anywhere;white-space:pre-wrap;font:16px system-ui;max-width:760px;margin:32px auto;padding:0 18px;color:#242038}article{border:2px solid #242038;border-radius:14px;padding:16px;background:#fffdf7}h2{font-size:18px}</style><h1>${htmlEscape(file.name)}</h1>${body}`, { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'", "cache-control": "private, no-store" } });
}
