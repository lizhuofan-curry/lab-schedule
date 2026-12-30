import { z } from "zod";

export const batchLimit = 50;
export const labelLimit = 100;
const name = z.string().trim().normalize("NFKC").trim()
  .min(1, "请填写名称。").max(32, "名称请控制在 32 个字符以内。")
  .refine(s => !/[\p{Cc}\p{Cf}]/u.test(s), "名称中不能包含控制字符。");
const id = z.number().int().positive().safe();
const kind = z.enum(["folder", "tag"]);
const files = z.array(z.string().uuid().toLowerCase()).min(1, "请先选择文档。")
  .max(batchLimit, "每次最多整理 50 份文档。")
  .refine(ids => new Set(ids).size === ids.length, "文档重复，请重新选择。");

export const organizationInput = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("create"), kind, name }),
  z.strictObject({ action: z.literal("rename"), kind, id, name }),
  z.strictObject({ action: z.literal("remove"), kind, id }),
  z.strictObject({ action: z.literal("move"), folder: id.nullable(), files }),
  z.strictObject({ action: z.literal("tag"), tag: id, value: z.boolean(), files }),
  z.strictObject({ action: z.literal("favorite"), value: z.boolean(), files }),
  z.strictObject({ action: z.literal("delete"), confirm: z.literal(true), files }),
]);
export type OrganizationCommand = z.input<typeof organizationInput>;
export type PersonalLabel = { id: number; kind: "folder" | "tag"; name: string };
export type LibraryDocument = {
  id: string; version: number; name: string; owner: string; audience: string | null; group: number | null;
  folder: number | null; tags: number[]; favorite: boolean;
};

const queryId = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(id);
export const documentQuery = z.strictObject({
  scope: z.enum(["mine", "shared"]).default("mine"),
  offset: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().min(0).max(1000000)).optional(),
  folder: z.union([z.literal("none"), queryId]).optional(),
  tag: queryId.optional(),
  favorite: z.literal("1").optional(),
  pin: z.string().max(147).transform(s=>s.split(",")).pipe(z.array(z.uuid().toLowerCase()).min(1).max(4)).optional(),
  q: z.string().trim().max(255).optional(),
  type: z.enum(["MD","PDF","DOCX","XLSX","TXT","CSV"]).optional(),
});
