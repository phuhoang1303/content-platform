import { AI_TEST_JOB, createAiTestHandler } from "./handlers/ai-test";
import { createLibraryHandlers } from "./handlers/library";
import { createPlanHandlers } from "./handlers/plan";
import { createResearchHandlers } from "./handlers/research";
import { createImageHandlers } from "./handlers/images";
import { createPublishHandlers } from "./handlers/publish";
import { createSeoHandlers } from "./handlers/seo";
import { createSetupHandlers } from "./handlers/setup";
import { createSocialHandlers } from "./handlers/social";
import { createSystemHandlers } from "./handlers/system";
import type { JobRegistry } from "./runner";

/** All job types the worker knows. Later phases add writing, images, publish. */
export function createRegistry(): JobRegistry {
  return {
    [AI_TEST_JOB]: createAiTestHandler(),
    ...createPlanHandlers(),
    ...createResearchHandlers(),
    ...createLibraryHandlers(),
    ...createSeoHandlers(),
    ...createSocialHandlers(),
    ...createSystemHandlers(),
    ...createImageHandlers(),
    ...createPublishHandlers(),
    ...createSetupHandlers(),
  };
}
