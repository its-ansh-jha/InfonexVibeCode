import { chatWithAI, FRONTEND_DESIGN_FIRST_PRINCIPLES } from "./bedrock";
import { THREE_WORKFLOW_HINT } from "./threeGeneration";

export type VibePhase =
  | "requirements"
  | "frontend-design"
  | "architecture"
  | "implementation"
  | "review"
  | "patch"
  | "docs";

export interface VibeRequirements {
  appName: string;
  oneLiner: string;
  features: string[];
  constraints: string[];
  audience?: string;
  techHints?: string[];
}

export interface VibeArchitecture {
  sections: { name: string; purpose: string }[];
  dataModel: { entity: string; fields: string[] }[];
  coreInteraction: string;
  fileLayout: string[];
}

export interface VibeFrontendDesign {
  productContext: string;
  informationArchitecture: string[];
  visualDirection: string;
  colorTokens: string[];
  typography: string;
  spacingAndLayout: string;
  components: { name: string; states: string[]; responsiveBehavior: string }[];
  accessibility: string[];
  risks: string[];
}

export interface VibeImplementation {
  summary: string;
  files: { path: string; content: string; language?: string }[];
}

export interface VibeReview {
  passed: boolean;
  issues: { severity: "low" | "medium" | "high"; area: string; detail: string }[];
  notes?: string;
}

export interface VibePatch {
  summary: string;
  files: { path: string; content: string }[];
  commands?: string[];
}

export interface VibeWorkflowResult {
  requirements: VibeRequirements;
  architecture: VibeArchitecture;
  implementation: VibeImplementation;
  review: VibeReview;
  patch?: VibePatch;
  docs: string;
}

export interface VibeAgentEvent {
  type: "start" | "completed" | "error";
  phase: VibePhase;
  taskId: string;
  title: string;
  description?: string;
  result?: string;
  durationMs?: number;
  startedAt?: number;
  completedAt?: number;
  output?: string;
  systemPrompt?: string;
  userPrompt?: string;
}

export type EmitFn = (evt: VibeAgentEvent) => void;

function extractJsonBlock(text: string): string {
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) return fence[1].trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end !== -1 && end > start) {
    return text.slice(start, end + 1);
  }
  return text.trim();
}

function safeJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(extractJsonBlock(text)) as T;
  } catch {
    return fallback;
  }
}

const PHASE_META: Record<VibePhase, { title: string; description: string }> = {
  requirements: {
    title: "Requirements Agent",
    description:
      "Turning the vibe into a structured JSON spec: app name, features, and constraints",
  },
  "frontend-design": {
    title: "Frontend Designer Agent",
    description:
      "Creating a custom UI design brief: layout, visual system, components, states, and responsive behavior",
  },
  architecture: {
    title: "Architecture Agent",
    description:
      "Planning sections, data model, and the core interaction — no code yet",
  },
  implementation: {
    title: "Implementation Agent",
    description: "Writing source files for the planned architecture",
  },
  review: {
    title: "Review Agent",
    description:
      "Auditing the implementation against the spec and flagging issues",
  },
  patch: {
    title: "Patch Agent",
    description: "Applying the targeted fixes flagged by the review",
  },
  docs: {
    title: "Docs Agent",
    description: "Writing a short README that explains what was built",
  },
};

function makeTaskId(phase: VibePhase, startedAt: number): string {
  return `${phase}-${startedAt}`;
}

async function runAgent<T>(
  phase: VibePhase,
  emit: EmitFn,
  systemPrompt: string,
  userPrompt: string,
  parse: (raw: string) => T,
  describeResult: (parsed: T, raw: string) => string,
): Promise<{ value: T; raw: string }> {
  const startedAt = Date.now();
  const taskId = makeTaskId(phase, startedAt);
  const meta = PHASE_META[phase];
  emit({
    type: "start",
    phase,
    taskId,
    title: meta.title,
    description: meta.description,
    startedAt,
  });
  try {
    const response = await chatWithAI(
      [{ role: "user", content: userPrompt }],
      systemPrompt,
      "medium",
      4096,
      "lite",
      true,
    );
    const raw = (response.content || "").trim();
    const value = parse(raw);
    const completedAt = Date.now();
    emit({
      type: "completed",
      phase,
      taskId,
      title: meta.title,
      description: meta.description,
      result: describeResult(value, raw),
      durationMs: completedAt - startedAt,
      startedAt,
      completedAt,
      output: raw,
      systemPrompt,
      userPrompt,
    });
    return { value, raw };
  } catch (err: any) {
    const completedAt = Date.now();
    emit({
      type: "error",
      phase,
      taskId,
      title: meta.title,
      description: meta.description,
      result: err?.message || "Agent failed",
      durationMs: completedAt - startedAt,
      startedAt,
      completedAt,
    });
    throw err;
  }
}

export async function runRequirements(
  vibe: string,
  emit: EmitFn,
  projectType?: string | null,
): Promise<VibeRequirements> {
  const fallback: VibeRequirements = {
    appName: "Untitled App",
    oneLiner: vibe.slice(0, 140),
    features: [],
    constraints: [],
  };
  const isMobile = projectType === "mobile";
  const { value } = await runAgent<VibeRequirements>(
    "requirements",
    emit,
    "You are the Requirements Agent. You convert a freeform product vibe into a strict JSON spec. Output ONLY valid JSON, no commentary.",
    `Vibe:\n"""${vibe}"""\n\n${isMobile ? "THIS IS A NATIVE ANDROID MOBILE APP built with Expo (React Native), expo-router, and NativeWind. techHints must reflect that stack (expo, expo-router, nativewind, react-native) — never Vite, DOM libraries, or web-only packages. Constraints must include portrait-first mobile UX and touch interactions." : THREE_WORKFLOW_HINT}\n\nReturn JSON with this exact shape:\n{\n  "appName": string,\n  "oneLiner": string,\n  "features": string[] (3-7 items, concrete and user-visible),\n  "constraints": string[] (technical or UX constraints derived from the vibe),\n  "audience": string,\n  "techHints": string[] (frameworks/libraries hinted by the vibe${isMobile ? "; always include expo, expo-router, nativewind" : "; include three, @react-three/fiber, @react-three/drei, and framer-motion when 3D/WebGL is requested"})\n}`,
    (raw) => safeJson<VibeRequirements>(raw, fallback),
    (v) =>
      `Locked spec for "${v.appName}" — ${v.features.length} features, ${v.constraints.length} constraints`,
  );
  return value;
}

export function shouldRunFrontendDesigner(vibe: string, req: VibeRequirements): boolean {
  const source = [
    vibe,
    req.oneLiner,
    req.audience || "",
    ...(req.features || []),
    ...(req.constraints || []),
    ...(req.techHints || []),
  ].join(" ").toLowerCase();

  if (/\b(api|backend|database|schema|migration|script|cron|cli|server|auth middleware|webhook|bug fix|refactor only)\b/.test(source) &&
      !/\b(ui|ux|frontend|front-end|page|screen|dashboard|landing|website|app|component|layout|responsive|mobile|design|style|tailwind|react|vite)\b/.test(source)) {
    return false;
  }

  return /\b(ui|ux|frontend|front-end|page|screen|dashboard|landing|website|web app|app|component|layout|responsive|mobile|design|style|tailwind|react|vite|storefront|form|navbar|sidebar|card|button|modal|hero)\b/.test(source);
}

export async function runFrontendDesign(
  req: VibeRequirements,
  emit: EmitFn,
): Promise<VibeFrontendDesign> {
  const fallback: VibeFrontendDesign = {
    productContext: req.oneLiner,
    informationArchitecture: req.features || [],
    visualDirection: "Custom, domain-specific interface with clear hierarchy and responsive behavior.",
    colorTokens: ["background", "foreground", "primary", "accent", "muted", "border"],
    typography: "Readable hierarchy with compact UI labels and clear section headings.",
    spacingAndLayout: "Mobile-first layout with stable grids, constrained widths, and no horizontal overflow.",
    components: [],
    accessibility: ["Keyboard-visible focus states", "Sufficient text contrast", "Semantic structure"],
    risks: ["Avoid generic template composition", "Avoid unstable mobile layouts"],
  };

  const { value } = await runAgent<VibeFrontendDesign>(
    "frontend-design",
    emit,
    `You are the frontend-designer subagent for InfonexAgent.\n\n${FRONTEND_DESIGN_FIRST_PRINCIPLES}\n\nWith the first principles above as your foundation, produce a concise implementation-ready custom frontend design brief. Do not write code. Output ONLY valid JSON.`,
    `Requirements:\n${JSON.stringify(req, null, 2)}\n\n${THREE_WORKFLOW_HINT}\n\nReturn JSON with this exact shape:\n{\n  "productContext": string,\n  "informationArchitecture": string[],\n  "visualDirection": string,\n  "colorTokens": string[],\n  "typography": string,\n  "spacingAndLayout": string,\n  "components": [{"name": string, "states": string[], "responsiveBehavior": string}],\n  "accessibility": string[],\n  "risks": string[]\n}\n\nMake the design custom to the app domain. Apply the first principles in the brief itself: "colorTokens" must be 4-6 NAMED hex values (e.g. "ink #1A1A2E"), "typography" must name specific display/body/utility typefaces and their roles, and "visualDirection" must name the single signature element this page will be remembered by and the one aesthetic risk taken — and must not be one of the AI-default looks unless the requirements ask for it. Include loading, empty, error, hover, focus, selected, expanded/collapsed, and mobile behavior where relevant. For 3D/WebGL requests, explicitly plan a fixed Canvas background layer and a foreground HTML/Tailwind overlay with interactive controls above it. Avoid generic template advice.\n\nHard constraints the brief MUST enforce: text contrast >= 4.5:1 with scrims/panels whenever text sits over artwork, gradients, or 3D scenes; mobile-first spacing (no phone viewport left 40%+ empty); left-aligned body text; no hover-only interactions or "hover to see" copy (touch equivalents required); designed visuals for gallery/project cards instead of bare initials on dark tiles; scroll-margin under fixed headers so headings never clip.`,
    (raw) => safeJson<VibeFrontendDesign>(raw, fallback),
    (v) => `Design brief ready — ${v.components.length} component${v.components.length !== 1 ? "s" : ""}, ${v.colorTokens.length} color token${v.colorTokens.length !== 1 ? "s" : ""}`,
  );
  return value;
}

export async function runArchitecture(
  req: VibeRequirements,
  emit: EmitFn,
  frontendDesign?: VibeFrontendDesign | null,
  projectType?: string | null,
): Promise<VibeArchitecture> {
  const fallback: VibeArchitecture = {
    sections: [],
    dataModel: [],
    coreInteraction: "",
    fileLayout: [],
  };
  const isMobile = projectType === "mobile";
  const mobileArchHint = `THIS IS A NATIVE ANDROID MOBILE APP (Expo + expo-router + NativeWind). fileLayout MUST use expo-router conventions — screens live in app/ (e.g. app/_layout.tsx, app/index.tsx, app/settings.tsx, app/(tabs)/_layout.tsx for tab apps, app/item/[id].tsx for dynamic routes) and shared UI in components/. NEVER emit web files like src/App.tsx, index.html, or vite.config.ts. The boilerplate already provides app/_layout.tsx, app/index.tsx, and all config files — list them only if they need changes.`;
  const { value } = await runAgent<VibeArchitecture>(
    "architecture",
    emit,
    "You are the Architecture Agent. You design app structure but NEVER write code. Output ONLY valid JSON describing the plan.",
    `Spec:\n${JSON.stringify(req, null, 2)}${frontendDesign ? `\n\nFrontend design brief:\n${JSON.stringify(frontendDesign, null, 2)}\n\nPlan the architecture so implementation follows this design brief.` : ""}\n\n${isMobile ? mobileArchHint : THREE_WORKFLOW_HINT}\n\nReturn JSON:\n{\n  "sections": [{"name": string, "purpose": string}],\n  "dataModel": [{"entity": string, "fields": string[]}],\n  "coreInteraction": string (one paragraph describing the main user loop),\n  "fileLayout": string[] (list of files you would create — paths only${isMobile ? "; expo-router app/ paths and components/ only" : "; include dedicated 3D scene/model components when 3D/WebGL is requested"})\n}`,
    (raw) => safeJson<VibeArchitecture>(raw, fallback),
    (v) =>
      `Planned ${v.sections.length} sections, ${v.dataModel.length} entities, ${v.fileLayout.length} files`,
  );
  return value;
}

async function runImplementation(
  req: VibeRequirements,
  arch: VibeArchitecture,
  emit: EmitFn,
): Promise<VibeImplementation> {
  const fallback: VibeImplementation = {
    summary: "No files generated",
    files: [],
  };
  const { value } = await runAgent<VibeImplementation>(
    "implementation",
    emit,
    "You are the Implementation Agent. You write production-grade code for the planned architecture. Output ONLY valid JSON. Each file's content must be the complete, runnable source.",
    `Spec:\n${JSON.stringify(req, null, 2)}\n\nArchitecture:\n${JSON.stringify(arch, null, 2)}\n\n${THREE_WORKFLOW_HINT}\n\nReturn JSON:\n{\n  "summary": string,\n  "files": [{"path": string, "content": string, "language": string}]\n}\nWrite the files from architecture.fileLayout. Keep each file focused and small. For 3D/WebGL files, use the fixed Canvas background + z-indexed foreground overlay pattern, Suspense for model loading, drei Environment/ContactShadows, and framer-motion useScroll values read inside useFrame for scroll-driven object/camera movement.`,
    (raw) => safeJson<VibeImplementation>(raw, fallback),
    (v) => `Wrote ${v.files.length} file${v.files.length !== 1 ? "s" : ""}`,
  );
  return value;
}

export async function runReview(
  req: VibeRequirements,
  impl: VibeImplementation,
  emit: EmitFn,
): Promise<VibeReview> {
  const fallback: VibeReview = { passed: true, issues: [] };
  const { value } = await runAgent<VibeReview>(
    "review",
    emit,
    "You are the Review Agent. You audit code against the spec and flag issues. You NEVER fix anything yourself — you only report. Never flag the app's name, page titles, or branding as an issue unless the spec explicitly requires a rename. Output ONLY valid JSON.",
    `Spec:\n${JSON.stringify(req, null, 2)}\n\n${THREE_WORKFLOW_HINT}\n\nImplementation files:\n${impl.files
      .map((f) => `--- ${f.path} ---\n${f.content}`)
      .join("\n\n")}\n\nReturn JSON:\n{\n  "passed": boolean (true if no high-severity issues),\n  "issues": [{"severity": "low"|"medium"|"high", "area": string, "detail": string}],\n  "notes": string\n}\nFor 3D/WebGL requests, flag missing real WebGL Canvas, missing foreground overlay z-index separation, missing Suspense/useGLTF handling for models, missing drei Environment/ContactShadows, or missing scroll-driven useScroll/useFrame binding as medium/high issues.`,
    (raw) => safeJson<VibeReview>(raw, fallback),
    (v) =>
      v.passed
        ? `Audit passed — ${v.issues.length} minor note${v.issues.length !== 1 ? "s" : ""}`
        : `Audit failed — ${v.issues.length} issue${v.issues.length !== 1 ? "s" : ""} to fix`,
  );
  return value;
}

export async function runPatch(
  req: VibeRequirements,
  impl: VibeImplementation,
  review: VibeReview,
  emit: EmitFn,
): Promise<VibePatch> {
  const fallback: VibePatch = { summary: "No patches applied", files: [] };
  const { value } = await runAgent<VibePatch>(
    "patch",
    emit,
    "You are the Patch Agent. You apply ONLY the fixes flagged by the review. You do not refactor, polish, or add features. Never rename the app or change page titles, <title> tags, app.json name/slug, or branding unless a review issue explicitly requires it. You may include sandbox shell commands when a fix requires one (e.g. installing a missing npm package). Output ONLY valid JSON with the changed files' full new content.",
    `Spec:\n${JSON.stringify(req, null, 2)}\n\nCurrent files:\n${impl.files
      .map((f) => `--- ${f.path} ---\n${f.content}`)
      .join("\n\n")}\n\nReview issues:\n${JSON.stringify(review.issues, null, 2)}\n\nReturn JSON:\n{\n  "summary": string,\n  "files": [{"path": string, "content": string}],\n  "commands": [string]\n}\nOnly include files you actually changed. "commands" is optional — include at most 3 non-interactive shell commands, ONLY when a fix requires them (e.g. "npm install some-package"). Never include dev-server or watch commands.`,
    (raw) => safeJson<VibePatch>(raw, fallback),
    (v) => `Patched ${v.files.length} file${v.files.length !== 1 ? "s" : ""}`,
  );
  return value;
}

export async function runDocs(
  req: VibeRequirements,
  arch: VibeArchitecture,
  impl: VibeImplementation,
  emit: EmitFn,
): Promise<string> {
  const { value } = await runAgent<string>(
    "docs",
    emit,
    "You are the Docs Agent. You write a short, friendly README in markdown. No JSON wrapping — output raw markdown.",
    `Spec:\n${JSON.stringify(req, null, 2)}\n\nArchitecture:\n${JSON.stringify(arch, null, 2)}\n\nFiles produced:\n${impl.files
      .map((f) => f.path)
      .join("\n")}\n\nWrite a README with: title, one-line pitch, features list, file overview, and a "How to run" section. Keep it under 60 lines.`,
    (raw) => raw,
    (v) => `README ready — ${v.split("\n").length} lines`,
  );
  return value;
}

function mergePatchIntoImpl(
  impl: VibeImplementation,
  patch: VibePatch,
): VibeImplementation {
  const byPath = new Map(impl.files.map((f) => [f.path, f]));
  for (const pf of patch.files) {
    const existing = byPath.get(pf.path);
    byPath.set(pf.path, {
      path: pf.path,
      content: pf.content,
      language: existing?.language,
    });
  }
  return { summary: impl.summary, files: Array.from(byPath.values()) };
}

export async function runVibeWorkflow(
  vibe: string,
  emit: EmitFn,
): Promise<VibeWorkflowResult> {
  const requirements = await runRequirements(vibe, emit);
  const architecture = await runArchitecture(requirements, emit);
  const implementation = await runImplementation(requirements, architecture, emit);
  const review = await runReview(requirements, implementation, emit);

  let finalImpl = implementation;
  let patch: VibePatch | undefined;
  if (!review.passed && review.issues.length > 0) {
    patch = await runPatch(requirements, implementation, review, emit);
    finalImpl = mergePatchIntoImpl(implementation, patch);
  }

  const docs = await runDocs(requirements, architecture, finalImpl, emit);

  return {
    requirements,
    architecture,
    implementation: finalImpl,
    review,
    patch,
    docs,
  };
}

export function renderWorkflowSummary(result: VibeWorkflowResult): string {
  const lines: string[] = [];
  lines.push(`## ${result.requirements.appName}`);
  lines.push(`_${result.requirements.oneLiner}_`);
  lines.push("");
  lines.push("### Requirements");
  for (const f of result.requirements.features) lines.push(`- ${f}`);
  lines.push("");
  lines.push("### Architecture");
  lines.push(result.architecture.coreInteraction);
  lines.push("");
  lines.push("### Files");
  for (const f of result.implementation.files) lines.push(`- \`${f.path}\``);
  lines.push("");
  lines.push("### Review");
  lines.push(
    result.review.passed
      ? `Passed (${result.review.issues.length} notes)`
      : `Failed — ${result.review.issues.length} issues`,
  );
  if (result.patch) {
    lines.push("");
    lines.push("### Patch");
    lines.push(result.patch.summary);
  }
  lines.push("");
  lines.push("### README");
  lines.push(result.docs);
  return lines.join("\n");
}
