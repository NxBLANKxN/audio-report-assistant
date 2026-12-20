import { z } from "zod";

export const collisionResolution = z.discriminatedUnion("action", [
  z.object({ action: z.literal("number") }),
  z.object({ action: z.literal("overwrite"), targetId: z.uuid(), targetRevision: z.number().int().positive() }),
]).optional();

export const identifier = z.object({ id: z.uuid() });
export const versionedIdentifier = identifier.extend({ revision: z.number().int().positive() });
export const credentials = z.object({
  username: z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9_]+$/, "使用者名稱只接受英文字母、數字及底線。"),
  password: z.string().min(12, "密碼至少需要 12 個字元。").max(128),
});
export const templateInput = z.object({
  name: z.string().trim().min(1).max(100).refine(value => !/[\r\n]/.test(value)),
  description: z.string().max(1000),
  sections: z.array(z.object({
    key: z.string().min(1).max(100),
    heading: z.string().trim().min(1).max(200).refine(value => !/[\r\n]/.test(value)),
    defaultContentMarkdown: z.string().max(10000),
    generationInstruction: z.string().max(2000),
  })).min(1).max(30).refine(sections => new Set(sections.map(section => section.key)).size === sections.length, "章節識別碼不可重複。"),
});
export const reportTitle = z.string().trim().min(1).max(200).refine(value => !/[\r\n]/.test(value));
export const maximumReportLength = 200_000;
export const reportUpdate = versionedIdentifier.extend({
  title: reportTitle, contentMarkdown: z.string().max(maximumReportLength), collision: collisionResolution,
  aiSource: z.object({ recordId: z.uuid(), recordRevision: z.number().int().positive() }).optional(),
});
