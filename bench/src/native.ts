// BugZero's packages, loaded the way Node loads them for the command line. The packages call each other through
// `require`, so a replay set here reaches them only when it is set on the copy they use. A test runner that
// transforms imports would make a second copy, and the replay would never be asked.
import { createRequire } from "module";
import type * as AiProviderModule from "@bugzero/ai-provider";
import type * as AnalyzersModule from "@bugzero/analyzers";
import type * as CoreModule from "@bugzero/core";

const nativeRequire = createRequire(__filename);

export const aiProvider: typeof AiProviderModule = nativeRequire("@bugzero/ai-provider");
export const analyzers: typeof AnalyzersModule = nativeRequire("@bugzero/analyzers");
export const core: typeof CoreModule = nativeRequire("@bugzero/core");
export type { ReplayTape } from "@bugzero/ai-provider";
