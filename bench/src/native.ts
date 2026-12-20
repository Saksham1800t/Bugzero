// BugZero's packages, loaded the way Node loads them for the command line. The packages call each other through
// `require`, so a replay set here reaches them only when it is set on the copy they use. A test runner that
// transforms imports would make a second copy, and the replay would never be asked.
import { createRequire } from "module";
import type * as AiProviderModule from "@opspilot/ai-provider";
import type * as AnalyzersModule from "@opspilot/analyzers";
import type * as CoreModule from "@opspilot/core";

const nativeRequire = createRequire(__filename);

export const aiProvider: typeof AiProviderModule = nativeRequire("@opspilot/ai-provider");
export const analyzers: typeof AnalyzersModule = nativeRequire("@opspilot/analyzers");
export const core: typeof CoreModule = nativeRequire("@opspilot/core");
export type { ReplayTape } from "@opspilot/ai-provider";
