// Temporary verification for FreeModel routing — run with:
//   npx tsx --env-file=.env scripts/verify-freemodel.ts
import { resolveFreeModelModel, freeModelThinkingParams } from "../server/lib/providers/freemodel.js";

const cases: Array<[string, boolean, string, string]> = [
  // mode, ultraReasoning, expected model, expected thinking
  ["lite", false, "claude-haiku-4-5-20251001", "minimal"],
  ["lite", true, "claude-haiku-4-5-20251001", "minimal"],
  ["economy", false, "claude-opus-4-8", "high"],
  ["economy", true, "claude-opus-4-8", "high"],
  ["power", false, "claude-opus-4-8", "max"],
  ["power", true, "claude-fable-5", "max"],
];

let failed = 0;
for (const [mode, ultra, expectedModel, expectedThinking] of cases) {
  const model = resolveFreeModelModel(mode, ultra);
  const params = freeModelThinkingParams(mode, ultra);
  const thinking =
    params.output_config?.effort ?? (Object.keys(params).length === 0 ? "minimal" : "?");
  const ok = model === expectedModel && thinking === expectedThinking;
  if (!ok) failed++;
  console.log(
    `${ok ? "PASS" : "FAIL"} mode=${mode.padEnd(8)} ultra=${String(ultra).padEnd(5)} -> ${model.padEnd(28)} thinking=${thinking}` +
      (ok ? "" : ` (expected ${expectedModel} / ${expectedThinking})`)
  );
}

if (failed > 0) {
  console.error(`${failed} case(s) failed`);
  process.exit(1);
}
console.log("All routing cases pass.");
