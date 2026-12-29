"use server";

import fs from "node:fs";
import path from "node:path";
import { revalidatePath } from "next/cache";
import { and, eq, max } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { saveBrandProfileValues } from "./brand-profile-store";
import { examplePost, pillar } from "@/lib/db/schema";
import { AI_TEST_JOB } from "@/lib/jobs/handlers/ai-test";
import { enqueue } from "@/lib/jobs/queue";
import { setSetting } from "@/lib/settings";
import { deleteSecret, SECRET_KEYS, SecretsError, setSecret, type SecretKey } from "@/lib/secrets";
import { getSanityPostFields, parseInternalLinks, parseWorkspaceSetting, setWorkspaceSetting, type ImageGroup, type LengthRanges, type SanityPostFields } from "@/lib/workspace-settings";
import type { Industry } from "@/lib/industry";
import { checkSanityConnection, PublishError, writerFor, type ConnectionCheck } from "@/lib/publish/sanity";
import { checkFacebookConnection, facebookClientFor, FacebookSetupError } from "@/lib/publish/facebook";
import { setPublishMode } from "@/lib/social/publishers";
import { SocialPublishError } from "@/lib/social/publish";
import { getCurrentWorkspace } from "@/features/workspace/server";
import {
  aiSettingsSchema,
  brandProfileSchema,
  sanitySettingsSchema,
  facebookSettingsSchema,
  socialRulesSchema,
  workspaceSettingsSchema,
  examplePostSchema,
  pillarNameSchema,
  zodErrors,
  type FormState,
} from "./schema";

const formString = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v : "";
};

/** A changed Sanity setting or mapping needs a new "Kiểm tra kết nối" before the checklist counts it. */
function staleSanityCheck(workspaceId: number) {
  setWorkspaceSetting(getDb(), workspaceId, "sanity.lastCheck", { at: Date.now(), ok: false, matched: false, message: "Cài đặt Sanity đã đổi, cần kiểm tra lại." });
}

function done(message: string): FormState {
  revalidatePath("/cai-dat");
  revalidatePath("/");
  return { ok: true, message };
}

export async function saveBrandProfile(_prev: FormState, fd: FormData): Promise<FormState> {
  const ws = await getCurrentWorkspace();
  const parsed = brandProfileSchema.safeParse(
    Object.fromEntries(Object.keys(brandProfileSchema.shape).map((k) => [k, formString(fd, k)])),
  );
  if (!parsed.success) return { ok: false, message: "Kiểm tra lại các ô báo lỗi.", errors: zodErrors(parsed.error) };

  saveBrandProfileValues(getDb(), ws.id, parsed.data);
  return done("Đã lưu Brand Profile.");
}

export async function addPillar(_prev: FormState, fd: FormData): Promise<FormState> {
  const ws = await getCurrentWorkspace();
  const parsed = pillarNameSchema.safeParse(formString(fd, "name"));
  if (!parsed.success) return { ok: false, errors: { name: parsed.error.issues[0].message } };
  const db = getDb();
  const next = (db.select({ m: max(pillar.sortOrder) }).from(pillar).where(eq(pillar.workspaceId, ws.id)).get()?.m ?? -1) + 1;
  const r = db.insert(pillar).values({ workspaceId: ws.id, name: parsed.data, sortOrder: next }).onConflictDoNothing().run();
  if (!r.changes) return { ok: false, errors: { name: "Chủ đề này đã có." } };
  return done("Đã thêm chủ đề.");
}

export async function renamePillar(_prev: FormState, fd: FormData): Promise<FormState> {
  const ws = await getCurrentWorkspace();
  const id = Number(formString(fd, "id"));
  const parsed = pillarNameSchema.safeParse(formString(fd, "name"));
  if (!parsed.success) return { ok: false, errors: { name: parsed.error.issues[0].message } };
  try {
    getDb()
      .update(pillar)
      .set({ name: parsed.data })
      .where(and(eq(pillar.id, id), eq(pillar.workspaceId, ws.id)))
      .run();
  } catch {
    return { ok: false, errors: { name: "Chủ đề này đã có." } };
  }
  return done("Đã đổi tên.");
}

/** Returns an error message, or null on success. Pillars used by research packs cannot be deleted. */
export async function deletePillar(id: number): Promise<string | null> {
  const ws = await getCurrentWorkspace();
  try {
    getDb().delete(pillar).where(and(eq(pillar.id, id), eq(pillar.workspaceId, ws.id))).run();
  } catch {
    return "Không xoá được: chủ đề này đã có gói research trong một tuần. Bạn có thể đổi tên thay vì xoá.";
  }
  revalidatePath("/cai-dat");
  return null;
}

export async function addExamplePost(_prev: FormState, fd: FormData): Promise<FormState> {
  const ws = await getCurrentWorkspace();
  const parsed = examplePostSchema.safeParse({
    type: "social",
    title: formString(fd, "title"),
    format: formString(fd, "format"),
    body: formString(fd, "body"),
  });
  if (!parsed.success) return { ok: false, errors: zodErrors(parsed.error) };
  const v = parsed.data;
  const title = v.title || v.body.split(/\r?\n/)[0].slice(0, 100);
  getDb()
    .insert(examplePost)
    .values({
      workspaceId: ws.id,
      type: v.type,
      title,
      format: v.format || null,
      body: v.body || null,
      url: null,
    })
    .run();
  return done("Đã thêm bài mẫu.");
}

export async function deleteExamplePost(id: number): Promise<void> {
  const ws = await getCurrentWorkspace();
  getDb()
    .delete(examplePost)
    .where(and(eq(examplePost.id, id), eq(examplePost.workspaceId, ws.id)))
    .run();
  revalidatePath("/cai-dat");
}

export async function saveAiSettings(_prev: FormState, fd: FormData): Promise<FormState> {
  const parsed = aiSettingsSchema.safeParse({
    provider: formString(fd, "provider"),
    monthlyPaidCapUsd: formString(fd, "monthlyPaidCapUsd"),
  });
  if (!parsed.success) return { ok: false, errors: zodErrors(parsed.error) };
  const db = getDb();
  setSetting(db, "ai.provider", parsed.data.provider);
  setSetting(db, "cost.monthlyPaidCapUsd", parsed.data.monthlyPaidCapUsd);
  return done("Đã lưu cài đặt AI.");
}

/** Website, internal links, origin address, crawler identity and research mode of the active workspace. */
export async function saveWorkspaceSettings(_prev: FormState, fd: FormData): Promise<FormState> {
  const ws = await getCurrentWorkspace();
  const parsed = workspaceSettingsSchema.safeParse({
    siteBaseUrl: formString(fd, "siteBaseUrl").trim(),
    crawlerName: formString(fd, "crawlerName").trim(),
    crawlerUrl: formString(fd, "crawlerUrl").trim(),
    researchMode: formString(fd, "researchMode") || "library_first",
  });
  const links = parseInternalLinks(formString(fd, "internalLinks"));
  if (!parsed.success || links.errors.length) {
    const errors = parsed.success ? {} : zodErrors(parsed.error);
    if (links.errors.length) errors.internalLinks = links.errors.slice(0, 3).join("; ");
    return { ok: false, errors };
  }
  const db = getDb();
  const v = parsed.data;
  setWorkspaceSetting(db, ws.id, "site.baseUrl", v.siteBaseUrl);
  setWorkspaceSetting(db, ws.id, "seo.internalLinks", links.links);
  setWorkspaceSetting(db, ws.id, "crawler.name", v.crawlerName);
  setWorkspaceSetting(db, ws.id, "crawler.url", v.crawlerUrl);
  setWorkspaceSetting(db, ws.id, "research.mode", v.researchMode);
  return done("Đã lưu cài đặt website của workspace.");
}

const isSecretKey = (k: string): k is SecretKey => SECRET_KEYS.some((s) => s.key === k);

/** Stores a per-workspace secret encrypted. The value is never echoed back or logged. */
export async function saveWorkspaceSecret(key: string, value: string): Promise<{ ok: boolean; message: string }> {
  const ws = await getCurrentWorkspace();
  if (!isSecretKey(key)) return { ok: false, message: "Khoá không hợp lệ." };
  if (!value.trim()) return { ok: false, message: "Chưa nhập giá trị." };
  if (value.length > 4000) return { ok: false, message: "Giá trị quá dài." };
  try {
    setSecret(getDb(), ws.id, key, value);
  } catch (err) {
    return { ok: false, message: err instanceof SecretsError ? err.message : "Không lưu được khoá." };
  }
  revalidatePath("/cai-dat");
  return { ok: true, message: "Đã lưu (mã hoá)." };
}

export async function removeWorkspaceSecret(key: string): Promise<{ ok: boolean; message: string }> {
  const ws = await getCurrentWorkspace();
  if (!isSecretKey(key)) return { ok: false, message: "Khoá không hợp lệ." };
  deleteSecret(getDb(), ws.id, key);
  revalidatePath("/cai-dat");
  return { ok: true, message: "Đã xoá khoá." };
}

/** Enqueues an ai_test job; the worker runs it. Returns the job id for polling. */
export async function startClaudeTest(): Promise<{ jobId: number }> {
  const ws = await getCurrentWorkspace();
  const j = enqueue(getDb(), { workspaceId: ws.id, type: AI_TEST_JOB });
  revalidatePath("/");
  return { jobId: j.id };
}

/** Sanity project, dataset and API version of the active workspace (not secret). */
export async function saveSanitySettings(_prev: FormState, fd: FormData): Promise<FormState> {
  const ws = await getCurrentWorkspace();
  const parsed = sanitySettingsSchema.safeParse({
    projectId: formString(fd, "projectId").trim(),
    dataset: formString(fd, "dataset").trim(),
    apiVersion: formString(fd, "apiVersion").trim(),
    postPath: formString(fd, "postPath").trim(),
    categoryId: formString(fd, "categoryId").trim(),
    gradient: formString(fd, "gradient"),
  });
  if (!parsed.success) return { ok: false, errors: zodErrors(parsed.error) };
  const db = getDb();
  setWorkspaceSetting(db, ws.id, "sanity.projectId", parsed.data.projectId);
  setWorkspaceSetting(db, ws.id, "sanity.dataset", parsed.data.dataset);
  setWorkspaceSetting(db, ws.id, "sanity.apiVersion", parsed.data.apiVersion);
  setWorkspaceSetting(db, ws.id, "sanity.postPath", parsed.data.postPath);
  setWorkspaceSetting(db, ws.id, "sanity.categoryId", parsed.data.categoryId);
  setWorkspaceSetting(db, ws.id, "sanity.gradient", parsed.data.gradient);
  staleSanityCheck(ws.id);
  return done("Đã lưu cài đặt Sanity.");
}

/** "Kiểm tra kết nối Sanity": read-only (counts posts, reads one sample post). Never writes. */
export async function testSanityConnection(): Promise<ConnectionCheck> {
  const ws = await getCurrentWorkspace();
  const db = getDb();
  let r: ConnectionCheck;
  try {
    r = await checkSanityConnection(writerFor(db, ws.id), getSanityPostFields(db, ws.id));
  } catch (err) {
    r = { ok: false, message: err instanceof PublishError ? err.message : "Không kiểm tra được kết nối Sanity." };
  }
  // remembered for the setup checklist on Tổng quan
  setWorkspaceSetting(db, ws.id, "sanity.lastCheck", { at: Date.now(), ok: r.ok, matched: Boolean(r.matched), message: r.message.slice(0, 500) });
  revalidatePath("/");
  return r;
}

/** "Kết nối website": Sanity or only the export file. */
export async function saveWebsiteKindAction(kind: string): Promise<{ ok: boolean; message: string }> {
  const ws = await getCurrentWorkspace();
  const parsed = parseWorkspaceSetting("website.kind", kind);
  if (!parsed.success) return { ok: false, message: "Loại kết nối không hợp lệ." };
  setWorkspaceSetting(getDb(), ws.id, "website.kind", parsed.data as "sanity" | "export");
  revalidatePath("/cai-dat");
  revalidatePath("/bai-seo", "layout");
  return { ok: true, message: (parsed.data as string) === "sanity" ? "Đã chọn kết nối Sanity." : "Đã chọn Chỉ xuất file: bài SEO được xuất file và đánh dấu đã đăng bằng tay." };
}

/** Sanity post field mapping (from the form or from "Dùng đề xuất"). */
export async function saveSanityFieldsAction(raw: unknown): Promise<{ ok: boolean; message: string; errors?: Record<string, string> }> {
  const ws = await getCurrentWorkspace();
  const parsed = parseWorkspaceSetting("sanity.postFields", raw);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    for (const i of parsed.error.issues) errors[String(i.path[0])] ??= i.message;
    return { ok: false, message: "Ánh xạ chưa hợp lệ.", errors };
  }
  setWorkspaceSetting(getDb(), ws.id, "sanity.postFields", parsed.data as SanityPostFields);
  staleSanityCheck(ws.id);
  revalidatePath("/cai-dat");
  return { ok: true, message: "Đã lưu ánh xạ trường. Bấm \"Kiểm tra kết nối\" để đối chiếu lại với bài mẫu." };
}

/** Facebook Page ID and Graph API version (not secret; the token is a workspace secret). */
export async function saveFacebookSettings(_prev: FormState, fd: FormData): Promise<FormState> {
  const ws = await getCurrentWorkspace();
  const parsed = facebookSettingsSchema.safeParse({ pageId: formString(fd, "pageId").trim(), apiVersion: formString(fd, "apiVersion").trim(), pageName: formString(fd, "pageName") });
  if (!parsed.success) return { ok: false, errors: zodErrors(parsed.error) };
  const db = getDb();
  setWorkspaceSetting(db, ws.id, "facebook.pageId", parsed.data.pageId);
  setWorkspaceSetting(db, ws.id, "facebook.apiVersion", parsed.data.apiVersion);
  setWorkspaceSetting(db, ws.id, "facebook.pageName", parsed.data.pageName);
  return done("Đã lưu cài đặt Facebook.");
}

/** "Kiểm tra kết nối Facebook": reads the Page with the token, stores the result. Posts nothing. */
export async function testFacebookConnection(): Promise<{ ok: boolean; message: string }> {
  const ws = await getCurrentWorkspace();
  const db = getDb();
  try {
    const info = await checkFacebookConnection(db, ws.id, facebookClientFor(db, ws.id));
    revalidatePath("/cai-dat");
    revalidatePath("/");
    return { ok: info.ok, message: info.message };
  } catch (err) {
    return { ok: false, message: err instanceof FacebookSetupError ? err.message : "Không kiểm tra được kết nối Facebook." };
  }
}

/** "Cách đăng bài social": manual, or Facebook once the connection check passed for this Page. */
export async function setPublishModeAction(mode: string): Promise<{ ok: boolean; message: string }> {
  const ws = await getCurrentWorkspace();
  if (mode !== "manual" && mode !== "facebook") return { ok: false, message: "Lựa chọn không hợp lệ." };
  try {
    setPublishMode(getDb(), ws.id, mode);
  } catch (err) {
    return { ok: false, message: err instanceof SocialPublishError ? err.message : "Không đổi được cách đăng." };
  }
  revalidatePath("/cai-dat");
  revalidatePath("/");
  revalidatePath("/bai-social");
  return {
    ok: true,
    message: mode === "facebook" ? "Đã bật đăng qua Facebook: bài đã lên lịch sẽ được app đăng đúng giờ." : "Đã chuyển sang đăng thủ công: đến giờ, bài hiện ở Tổng quan để bạn đăng tay.",
  };
}

/** Code-only checks for social posts: length per format, hashtags, CTA phrases, UTM. */
export async function saveSocialRules(_prev: FormState, fd: FormData): Promise<FormState> {
  const ws = await getCurrentWorkspace();
  const range = (k: string) => [formString(fd, `${k}_min`), formString(fd, `${k}_max`)];
  const parsed = socialRulesSchema.safeParse({
    khoanh_khac: range("khoanh_khac"),
    goc_nhin: range("goc_nhin"),
    tu_bai_seo: range("tu_bai_seo"),
    maxHashtags: formString(fd, "maxHashtags"),
    ctaPhrases: formString(fd, "ctaPhrases")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean),
    utmTemplate: formString(fd, "utmTemplate"),
  });
  if (!parsed.success) return { ok: false, errors: zodErrors(parsed.error) };
  const d = parsed.data;
  setWorkspaceSetting(getDb(), ws.id, "social.rules", {
    lengthRanges: { khoanh_khac: d.khoanh_khac, goc_nhin: d.goc_nhin, tu_bai_seo: d.tu_bai_seo },
    maxHashtags: d.maxHashtags,
    ctaPhrases: d.ctaPhrases,
    utmTemplate: d.utmTemplate,
  });
  return done("Đã lưu quy tắc bài social.");
}

/** Image folder (synced Drive folder), subfolder names and Sanity image field names. */
export async function saveImageSettings(_prev: FormState, fd: FormData): Promise<FormState> {
  const ws = await getCurrentWorkspace();
  const errors: Record<string, string> = {};
  const rootPath = formString(fd, "rootPath").trim().replace(/^"(.*)"$/, "$1");
  if (rootPath) {
    if (!path.isAbsolute(rootPath)) errors.rootPath = "Cần đường dẫn đầy đủ, vd: G:\My Drive\Ảnh";
    else {
      try {
        if (!fs.statSync(rootPath).isDirectory()) errors.rootPath = "Đây không phải là thư mục.";
      } catch {
        errors.rootPath = "Không tìm thấy thư mục. Kiểm tra Google Drive đang chạy và đường dẫn.";
      }
    }
  }
  let rawGroups: unknown = null;
  try {
    rawGroups = JSON.parse(formString(fd, "groups") || "[]");
  } catch {
    /* reported below */
  }
  const gp = parseWorkspaceSetting("images.groups", rawGroups);
  if (!gp.success) errors.groups = gp.error.issues[0]?.message ?? "Nhóm ảnh không hợp lệ";
  const fields = {
    coverField: formString(fd, "sanity_coverField").trim(),
    blockType: formString(fd, "sanity_blockType").trim(),
    altField: formString(fd, "sanity_altField").trim(),
    creditField: formString(fd, "sanity_creditField").trim(),
  };
  const sp = parseWorkspaceSetting("sanity.imageFields", fields);
  if (!sp.success) for (const issue of sp.error.issues) errors[`sanity_${String(issue.path[0])}`] = "Chỉ gồm chữ, số, dấu _";
  if (Object.keys(errors).length) return { ok: false, errors };
  const db = getDb();
  setWorkspaceSetting(db, ws.id, "images.rootPath", rootPath);
  if (gp.success) setWorkspaceSetting(db, ws.id, "images.groups", gp.data as ImageGroup[]);
  setWorkspaceSetting(db, ws.id, "sanity.imageFields", fields);
  revalidatePath("/thu-vien-anh");
  return done(rootPath ? "Đã lưu cài đặt ảnh. Bấm \"Quét lại\" ở Thư viện ảnh để lập chỉ mục." : "Đã lưu cài đặt ảnh.");
}

const SEO_FORMAT_KEYS = ["listicle", "review", "guide", "explainer"] as const;

/** "Lĩnh vực & quy tắc": industry, local rules, the SEO length check and its ranges per format. */
export async function saveContentProfileAction(_prev: FormState, fd: FormData): Promise<FormState> {
  const ws = await getCurrentWorkspace();
  const errors: Record<string, string> = {};
  const industry = { key: formString(fd, "industry"), custom: formString(fd, "industryCustom").trim() };
  const ip = parseWorkspaceSetting("profile.industry", industry);
  const ind = ip.success ? (ip.data as Industry) : null;
  if (!ind) errors.industry = "Chọn một lĩnh vực.";
  else if (ind.key === "khac" && !ind.custom) errors.industryCustom = "Nhập tên lĩnh vực.";
  const ranges = Object.fromEntries(SEO_FORMAT_KEYS.map((k) => [k, [Number(formString(fd, `len_${k}_min`)), Number(formString(fd, `len_${k}_max`))]]));
  const rp = parseWorkspaceSetting("seo.lengthRanges", ranges);
  if (!rp.success) for (const issue of rp.error.issues) errors[`len_${String(issue.path[0])}`] = "Số chữ từ 100 đến 20.000, tối thiểu nhỏ hơn tối đa.";
  if (Object.keys(errors).length || !ind || !rp.success) return { ok: false, errors };
  const db = getDb();
  setWorkspaceSetting(db, ws.id, "profile.industry", ind);
  setWorkspaceSetting(db, ws.id, "seo.localRules", fd.get("localRules") === "on");
  setWorkspaceSetting(db, ws.id, "seo.lengthCheck", fd.get("lengthCheck") === "on");
  setWorkspaceSetting(db, ws.id, "seo.lengthRanges", rp.data as LengthRanges);
  const lines = (k: string) => formString(fd, k).split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length >= 2).slice(0, 60);
  setWorkspaceSetting(db, ws.id, "content.strict", {
    enabled: fd.get("strict") === "on",
    disclaimer: formString(fd, "disclaimer").trim().slice(0, 500),
    promisePhrases: lines("promisePhrases").map((l) => l.slice(0, 80)),
    expertReview: fd.get("expertReview") === "on",
  });
  revalidatePath("/", "layout");
  return done("Đã lưu lĩnh vực và quy tắc.");
}
