import { initTRPC, TRPCError } from "@trpc/server";
import { z } from "zod";
import type { Context } from "./context";
import { AppError } from "./errors";
import { ReportGenerationError } from "./modules/report-generation/service";
import { sessionLifetimeSeconds } from "./modules/auth/service";
import { sessionCookie } from "./security";
import { collisionResolution, credentials, identifier, reportTitle, reportUpdate, templateInput, versionedIdentifier } from "./schemas";
import { NameConflictError } from "./naming";
import { maximumTranscriptLength, segmentsSchema } from "./modules/transcription/schema";

const t = initTRPC.context<Context>().create({
  errorFormatter({ shape, error, ctx }) {
    return {
      ...shape,
      message: error.code === "INTERNAL_SERVER_ERROR" ? "系統處理失敗，請稍後重試。" : shape.message,
      data: {
        ...shape.data, stack: undefined, requestId: ctx?.requestId,
        appCode: error.cause instanceof NameConflictError ? "NAME_CONFLICT" : error.cause instanceof ReportGenerationError ? error.cause.appCode : error.code,
        nameConflict: error.cause instanceof NameConflictError ? error.cause.conflict : undefined,
      },
    };
  },
});
const publicProcedure = t.procedure.use(async ({ next }) => {
  const result = await next();
  if (!result.ok && result.error.cause instanceof AppError) {
    throw new TRPCError({ code: result.error.cause.code, message: result.error.cause.message, cause: result.error.cause });
  }
  return result;
});
const protectedProcedure = publicProcedure.use(({ ctx, next }) => {
  if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED", message: "請先登入。" });
  return next({ ctx: { ...ctx, user: ctx.user } });
});
const authProcedure = publicProcedure.use(({ ctx, next }) => {
  ctx.authLimiter.check(ctx.ip);
  return next();
});

export const appRouter = t.router({
  speakers: t.router({
    settings: protectedProcedure.query(({ ctx }) => ctx.services.speakers.settings()),
    analyze: protectedProcedure.input(versionedIdentifier.extend({ numSpeakers: z.number().int().min(0).max(8).default(0) }))
      .mutation(({ ctx, input }) => ctx.services.speakers.analyze(ctx.user.id, input.id, input.revision, input.numSpeakers)),
  }),
  liveTranscription: t.router({
    settings: protectedProcedure.query(({ ctx }) => ({ available: ctx.services.liveTranscription.available, busy: ctx.services.liveTranscription.busy })),
    start: protectedProcedure.input(identifier.extend({ audioId: z.uuid() })).mutation(({ ctx, input }) => ctx.services.liveTranscription.start(ctx.user.id, input.id, input.audioId)),
    get: protectedProcedure.input(identifier.extend({ after: z.number().int().min(0).max(100000).default(0) })).query(({ ctx, input }) => ctx.services.liveTranscription.get(ctx.user.id, input.id, input.after)),
    append: protectedProcedure.input(identifier.extend({ sequence: z.number().int().min(0), pcm: z.string().max(213336), final: z.boolean(), after: z.number().int().min(0).max(100000).default(0) })).mutation(({ ctx, input }) => ctx.services.liveTranscription.append(ctx.user.id, input.id, input.sequence, input.pcm, input.final, input.after)),
    cancel: protectedProcedure.input(identifier).mutation(({ ctx, input }) => ctx.services.liveTranscription.cancel(ctx.user.id, input.id)),
    list: protectedProcedure.input(identifier).query(({ ctx, input }) => ctx.services.liveTranscription.list(ctx.user.id, input.id)),
    applyResult: protectedProcedure.input(versionedIdentifier).mutation(({ ctx, input }) => ctx.services.liveTranscription.apply(ctx.user.id, input.id, input.revision)),
  }),
  transcription: t.router({
    settings: protectedProcedure.query(({ ctx }) => ({ available: ctx.services.transcription.available })),
    latest: protectedProcedure.input(identifier).query(({ ctx, input }) => ctx.services.transcription.latest(ctx.user.id, input.id)),
    get: protectedProcedure.input(identifier).query(({ ctx, input }) => ctx.services.transcription.get(ctx.user.id, input.id)),
    result: protectedProcedure.input(identifier).query(({ ctx, input }) => ctx.services.transcription.result(ctx.user.id, input.id)),
    start: protectedProcedure.input(versionedIdentifier.extend({ language: z.enum(["zh", "auto"]).default("zh") })).mutation(({ ctx, input }) => ctx.services.transcription.start(ctx.user.id, input.id, input.revision, input.language)),
    cancel: protectedProcedure.input(identifier).mutation(({ ctx, input }) => ctx.services.transcription.cancel(ctx.user.id, input.id)),
    applyResult: protectedProcedure.input(versionedIdentifier).mutation(({ ctx, input }) => ctx.services.transcription.apply(ctx.user.id, input.id, input.revision)),
  }),
  audio: t.router({
    settings: protectedProcedure.query(({ ctx }) => ({ chunkBytes: ctx.services.audio.clips.chunkBytes, maxDurationSeconds: 86400 })),
    list: protectedProcedure.input(identifier).query(({ ctx, input }) => ctx.services.audio.clips.list(ctx.user.id, input.id)),
    begin: protectedProcedure.input(versionedIdentifier.extend({ audioId: z.uuid(), name: z.string().min(1).max(300), origin: z.enum(["microphone", "upload"]), mimeType: z.string().max(100) })).mutation(({ ctx, input }) => ctx.services.audio.clips.begin(ctx.user.id, input.id, input.revision, input)),
    finish: protectedProcedure.input(identifier.extend({ audioId: z.uuid(), expectedChunks: z.number().int().positive() })).mutation(({ ctx, input }) => ctx.services.audio.clips.finish(ctx.user.id, input.id, input.audioId, input.expectedChunks)),
    delete: protectedProcedure.input(identifier.extend({ audioId: z.uuid(), revision: z.number().int().positive() })).mutation(({ ctx, input }) => ctx.services.audio.clips.remove(ctx.user.id, input.id, input.audioId, input.revision)),
  }),
  auth: t.router({
    me: publicProcedure.query(({ ctx }) => ctx.user),
    register: authProcedure.input(credentials).mutation(async ({ ctx, input }) => {
      const user = await ctx.services.auth.register(input.username, input.password);
      ctx.services.auth.logout(ctx.token);
      const token = ctx.services.auth.createSession(user.id);
      ctx.resHeaders.append("set-cookie", sessionCookie(token, sessionLifetimeSeconds, ctx.secureCookie));
      return user;
    }),
    login: authProcedure.input(credentials).mutation(async ({ ctx, input }) => {
      const user = await ctx.services.auth.login(input.username, input.password);
      ctx.services.auth.logout(ctx.token);
      const token = ctx.services.auth.createSession(user.id);
      ctx.resHeaders.append("set-cookie", sessionCookie(token, sessionLifetimeSeconds, ctx.secureCookie));
      return user;
    }),
    logout: publicProcedure.mutation(({ ctx }) => {
      ctx.services.auth.logout(ctx.token);
      ctx.resHeaders.append("set-cookie", sessionCookie("", 0, ctx.secureCookie));
      return { ok: true };
    }),
  }),
  templates: t.router({
    list: protectedProcedure.query(({ ctx }) => ctx.services.templates.list(ctx.user.id)),
    get: protectedProcedure.input(identifier).query(({ ctx, input }) => ctx.services.templates.get(ctx.user.id, input.id)),
    create: protectedProcedure.input(templateInput).mutation(({ ctx, input }) => ctx.services.templates.create(ctx.user.id, input)),
    update: protectedProcedure.input(templateInput.extend(versionedIdentifier.shape)).mutation(({ ctx, input }) =>
      ctx.services.templates.update(ctx.user.id, input.id, input.revision, input)),
    delete: protectedProcedure.input(versionedIdentifier).mutation(({ ctx, input }) => {
      ctx.services.templates.delete(ctx.user.id, input.id, input.revision);
      return { ok: true };
    }),
  }),
  records: t.router({
    list: protectedProcedure.query(({ ctx }) => ctx.services.records.list(ctx.user.id)),
    get: protectedProcedure.input(identifier).query(({ ctx, input }) => ctx.services.records.get(ctx.user.id, input.id)),
    create: protectedProcedure.input(z.object({ title: reportTitle, collision: collisionResolution })).mutation(({ ctx, input }) => ctx.services.records.create(ctx.user.id, input.title, input.collision)),
    update: protectedProcedure.input(versionedIdentifier.extend({ title: reportTitle, collision: collisionResolution })).mutation(({ ctx, input }) =>
      ctx.services.records.update(ctx.user.id, input.id, input.revision, input.title, input.collision)),
    delete: protectedProcedure.input(versionedIdentifier).mutation(({ ctx, input }) => ({
      ok: true, ...ctx.services.records.delete(ctx.user.id, input.id, input.revision),
    })),
    chooseManual: protectedProcedure.input(versionedIdentifier).mutation(({ ctx, input }) =>
      ctx.services.records.chooseManual(ctx.user.id, input.id, input.revision)),
    saveTranscript: protectedProcedure.input(versionedIdentifier.extend({ text: z.string().max(maximumTranscriptLength), confirm: z.boolean(), segments: segmentsSchema.optional() })).mutation(({ ctx, input }) =>
      ctx.services.records.saveTranscript(ctx.user.id, input.id, input.revision, input.text, input.confirm, input.segments)),
    setStep: protectedProcedure.input(versionedIdentifier.extend({ step: z.number().int().min(2).max(6) })).mutation(({ ctx, input }) =>
      ctx.services.records.setStep(ctx.user.id, input.id, input.revision, input.step)),
    createReport: protectedProcedure.input(versionedIdentifier.extend({ templateId: z.uuid(), collision: collisionResolution })).mutation(({ ctx, input }) => {
      const record = ctx.services.records.get(ctx.user.id, input.id);
      const template = ctx.services.templates.get(ctx.user.id, input.templateId);
      const report = ctx.services.reports.create(ctx.user.id, record.title, template, { id: record.id, revision: input.revision }, input.collision);
      return { record: ctx.services.records.get(ctx.user.id, record.id), report };
    }),
  }),
  reports: t.router({
    aiSettings: protectedProcedure.query(({ ctx }) => ({ configured: ctx.services.reportGeneration.configured })),
    list: protectedProcedure.query(({ ctx }) => ctx.services.reports.list(ctx.user.id)),
    get: protectedProcedure.input(identifier).query(({ ctx, input }) => ctx.services.reports.get(ctx.user.id, input.id)),
    create: protectedProcedure.input(z.object({ templateId: z.uuid(), title: reportTitle, collision: collisionResolution })).mutation(({ ctx, input }) =>
      ctx.services.reports.create(ctx.user.id, input.title, ctx.services.templates.get(ctx.user.id, input.templateId), undefined, input.collision)),
    update: protectedProcedure.input(reportUpdate).mutation(({ ctx, input }) =>
      ctx.services.reports.update(ctx.user.id, input.id, input.revision, input.title, input.contentMarkdown, input.collision, input.aiSource)),
    delete: protectedProcedure.input(versionedIdentifier).mutation(({ ctx, input }) => {
      const recordId = ctx.services.reports.delete(ctx.user.id, input.id, input.revision);
      return { ok: true, record: recordId ? ctx.services.records.get(ctx.user.id, recordId) : null };
    }),
    generate: protectedProcedure.input(versionedIdentifier).mutation(({ ctx, input }) =>
      ctx.services.reportGeneration.preview(ctx.user.id, input.id, input.revision)),
  }),
});
export type AppRouter = typeof appRouter;
