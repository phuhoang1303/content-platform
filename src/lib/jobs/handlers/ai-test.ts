import { generateText, type AiProvider } from "../../ai";
import { brandContext } from "../../brand-context";
import type { JobHandler } from "../runner";

export const AI_TEST_JOB = "ai_test";

export type AiTestResult = {
  reply: string;
  provider: string;
  model: string;
  usageId: number;
};

/** Built from the active workspace's brand profile (rule 9: no hard-coded brand). */
export function aiTestPrompts(brand: { name: string; location: string }) {
  return {
    system: `Bạn là trợ lý nội dung của ${brand.name}${brand.location ? ` (${brand.location})` : ""}. Viết tiếng Việt tự nhiên, ngắn gọn.`,
    prompt: `Đây là bài kiểm tra kết nối. Hãy chào chủ ${brand.name} bằng một câu tiếng Việt ngắn, tự nhiên.`,
  };
}

/** `provider` is injectable for tests; production uses the one chosen in Settings. */
export function createAiTestHandler(provider?: AiProvider): JobHandler {
  return async ({ db, job, signal }) => {
    const { system, prompt } = aiTestPrompts(brandContext(db, job.workspaceId));
    const r = await generateText(
      { db, workspaceId: job.workspaceId, step: AI_TEST_JOB, jobId: job.id, provider, signal },
      { tier: "fast", system, prompt },
    );
    const result: AiTestResult = {
      reply: r.text.trim(),
      provider: r.provider,
      model: r.model,
      usageId: r.usageId,
    };
    return result;
  };
}
