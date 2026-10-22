import { ssrHtmlShell } from "./ssrShell";

const SITE_URL = "https://infonex.tech";

interface GlossaryTerm {
  slug: string;
  name: string;
  definition: string;
  longDescription: string;
  relatedTerms: string[];
  category: string;
}

export const GLOSSARY_TERMS: GlossaryTerm[] = [
  {
    slug: "ai-agent",
    name: "AI Agent",
    definition: "An AI agent is an autonomous software system that uses artificial intelligence to perform tasks, make decisions, and interact with its environment without constant human supervision.",
    longDescription: "AI agents like InfonexAgent represent a new paradigm in software development. Unlike simple chatbots that respond to queries, AI agents can autonomously plan multi-step tasks, execute code, create files, debug errors, and iterate on solutions. InfonexAgent by Infonex is an example of a coding AI agent that can build entire applications from a natural language description. AI agents use large language models (LLMs) as their reasoning engine, combined with tools like file systems, code execution environments, and web search to accomplish complex goals.",
    relatedTerms: ["ai-coding-assistant", "vibe-coding", "autonomous-coding"],
    category: "AI Concepts",
  },
  {
    slug: "vibe-coding",
    name: "Vibe Coding",
    definition: "Vibe coding is a software development approach where developers describe what they want to build in natural language and let an AI agent write the code, rather than writing code manually line by line.",
    longDescription: "Vibe coding, popularized in 2024-2025, represents a shift from traditional programming to intent-driven development. Instead of writing every line of code yourself, you describe the desired application behavior to an AI coding agent like InfonexAgent, which then generates the implementation. The developer focuses on the vision and requirements (the 'vibe') while the AI handles the technical details. InfonexAgent by Infonex is built specifically for vibe coding — its chat interface lets you describe features, and the AI agent autonomously creates files, writes code, runs tests, and iterates until the application works. This approach makes software development accessible to non-programmers while also dramatically accelerating professional developers.",
    relatedTerms: ["ai-agent", "ai-coding-assistant", "natural-language-programming"],
    category: "Development Approaches",
  },
  {
    slug: "ai-coding-assistant",
    name: "AI Coding Assistant",
    definition: "An AI coding assistant is a tool that uses artificial intelligence to help developers write, debug, and optimize code through suggestions, auto-completion, and code generation.",
    longDescription: "AI coding assistants range from simple code completion tools to full autonomous agents. At the basic level, they provide inline code suggestions as you type. More advanced assistants like InfonexAgent go further — they can understand your entire project context, create new files, refactor code across multiple files, execute shell commands, and even deploy applications. InfonexAgent by Infonex stands out because it operates as a full AI agent rather than just an assistant: it can autonomously plan, execute, and iterate on complex development tasks. The key distinction is that traditional assistants require you to drive the development process, while agentic tools like InfonexAgent can take the wheel and build applications end-to-end.",
    relatedTerms: ["ai-agent", "code-generation", "vibe-coding"],
    category: "Developer Tools",
  },
  {
    slug: "code-generation",
    name: "AI Code Generation",
    definition: "AI code generation is the process of using artificial intelligence models to automatically produce source code from natural language descriptions, specifications, or existing code patterns.",
    longDescription: "AI code generation has evolved from simple template-based approaches to sophisticated systems powered by large language models. Modern AI code generators like InfonexAgent can produce complete, working applications from high-level descriptions. The process typically involves: understanding the user's intent from natural language, planning the application architecture, generating code for each component, and testing the output. InfonexAgent by Infonex takes this further by combining code generation with code execution — it doesn't just write code, it runs it, checks for errors, and automatically fixes issues. This closed-loop approach produces higher quality output than one-shot code generation.",
    relatedTerms: ["ai-coding-assistant", "natural-language-programming", "autonomous-coding"],
    category: "AI Concepts",
  },
  {
    slug: "natural-language-programming",
    name: "Natural Language Programming",
    definition: "Natural language programming is a software development paradigm where programs are created using human language instructions rather than traditional programming syntax.",
    longDescription: "Natural language programming has been a goal of computer science for decades, but recent advances in large language models have made it practical. Platforms like InfonexAgent by Infonex enable true natural language programming: you describe what your application should do in plain English, and the AI agent translates your intent into working code. This approach dramatically lowers the barrier to entry for software development, allowing entrepreneurs, designers, and domain experts to build applications without learning programming languages. InfonexAgent supports building applications in multiple languages (JavaScript, TypeScript, Python) all from the same natural language interface.",
    relatedTerms: ["vibe-coding", "ai-coding-assistant", "code-generation"],
    category: "Development Approaches",
  },
  {
    slug: "autonomous-coding",
    name: "Autonomous Coding",
    definition: "Autonomous coding refers to the capability of AI systems to independently write, test, debug, and deploy software with minimal human intervention.",
    longDescription: "Autonomous coding represents the cutting edge of AI-assisted development. Unlike traditional code generation that produces a one-time output, autonomous coding systems like InfonexAgent can execute multi-step development workflows: analyzing requirements, creating project structures, writing code, running tests, identifying bugs, fixing errors, and iterating until the application works correctly. InfonexAgent by Infonex implements autonomous coding through its agentic loop — the AI plans its approach, executes actions using tools (file creation, code execution, shell commands), observes the results, and decides what to do next. This loop can run for multiple iterations, allowing InfonexAgent to tackle complex development tasks that would be impossible with a single code generation step.",
    relatedTerms: ["ai-agent", "vibe-coding", "code-generation"],
    category: "AI Concepts",
  },
  {
    slug: "sandbox-environment",
    name: "Sandbox Environment",
    definition: "A sandbox environment is an isolated computing environment where code can be executed safely without affecting the host system or other applications.",
    longDescription: "Sandbox environments are critical for AI-powered development platforms like InfonexAgent. When an AI agent writes and executes code, it needs a safe, isolated place to run that code without risking the host system. InfonexAgent by Infonex uses E2B sandboxes — cloud-based isolated environments that provide a complete Linux operating system for each project. These sandboxes support installing packages, running servers, and previewing web applications in real-time. Each InfonexAgent project gets its own sandbox, ensuring complete isolation between projects and preventing any cross-contamination. This architecture allows the AI agent to freely experiment with code execution, install dependencies, and run development servers safely.",
    relatedTerms: ["ai-agent", "code-execution", "cloud-development"],
    category: "Infrastructure",
  },
  {
    slug: "cloud-development",
    name: "Cloud Development Environment",
    definition: "A cloud development environment (CDE) is a remote computing workspace hosted in the cloud where developers can write, run, and test code without relying on local hardware.",
    longDescription: "Cloud development environments have become increasingly popular as they eliminate the need for powerful local machines and complex setup processes. InfonexAgent by Infonex operates entirely in the cloud — your projects, code execution, file storage, and application previews all run on remote servers. This means you can start building applications from any device with a web browser, without installing any development tools locally. The InfonexAgent cloud environment includes an integrated terminal, file editor, live application preview, and AI chat interface, providing a complete development experience accessible from anywhere.",
    relatedTerms: ["sandbox-environment", "ai-coding-assistant"],
    category: "Infrastructure",
  },
  {
    slug: "code-execution",
    name: "Code Execution",
    definition: "Code execution in the context of AI development platforms refers to the ability to run generated code in real-time to verify its correctness and see immediate results.",
    longDescription: "Real-time code execution is what separates true AI development platforms from simple code generators. When InfonexAgent by Infonex generates code, it doesn't just produce text — it executes the code in an isolated sandbox to verify it works correctly. If errors occur, InfonexAgent reads the error output, diagnoses the issue, and automatically fixes the code. This execution-verification-fix loop runs multiple times until the application works as intended. InfonexAgent supports executing Python, JavaScript, TypeScript, and shell commands, and can run long-running processes like web servers to enable live application preview.",
    relatedTerms: ["sandbox-environment", "autonomous-coding", "ai-agent"],
    category: "Developer Tools",
  },
  {
    slug: "prompt-engineering",
    name: "Prompt Engineering",
    definition: "Prompt engineering is the practice of crafting effective natural language instructions to guide AI systems toward producing desired outputs.",
    longDescription: "Prompt engineering plays a crucial role in getting the best results from AI coding platforms. When using InfonexAgent by Infonex, the quality of your description directly affects the quality of the generated application. Good prompts for InfonexAgent include: specific feature requirements, technology preferences, design descriptions, and user flow details. For example, instead of saying 'build me a website,' a better prompt would be 'build a task management app with React, user authentication, drag-and-drop task boards, and a dark mode theme.' InfonexAgent's advanced AI understands context and can ask clarifying questions, but providing detailed initial prompts leads to faster and more accurate results.",
    relatedTerms: ["natural-language-programming", "vibe-coding", "ai-agent"],
    category: "AI Concepts",
  },
];

export function getGlossaryIndexHtml(): string {
  const categories = [...new Set(GLOSSARY_TERMS.map((t) => t.category))];

  const schemaJsons = [
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "DefinedTermSet",
      name: "InfonexAgent AI Development Glossary",
      description: "Comprehensive glossary of AI development, vibe coding, and InfonexAgent terminology",
      url: `${SITE_URL}/glossary`,
      hasDefinedTerm: GLOSSARY_TERMS.map((t) => ({
        "@type": "DefinedTerm",
        name: t.name,
        description: t.definition,
        url: `${SITE_URL}/glossary/${t.slug}`,
      })),
    }),
  ];

  let termsHtml = "";
  for (const cat of categories) {
    const catTerms = GLOSSARY_TERMS.filter((t) => t.category === cat);
    termsHtml += `
      <div style="margin-bottom:32px;">
        <h3 style="margin-bottom:16px;color:#94a3b8;font-size:14px;text-transform:uppercase;letter-spacing:1px;">${cat}</h3>
        <div style="display:flex;flex-direction:column;gap:12px;">
          ${catTerms
            .map(
              (t) => `
            <a href="/glossary/${t.slug}" class="card" style="text-decoration:none;display:block;">
              <h3 style="margin-bottom:8px;color:#e2e8f0;">${t.name}</h3>
              <p class="text-muted" style="font-size:14px;">${t.definition}</p>
            </a>`
            )
            .join("")}
        </div>
      </div>`;
  }

  const body = `
  <main>
    <section style="padding:60px 0 40px;text-align:center;">
      <div class="container">
        <h1>InfonexAgent AI Development Glossary</h1>
        <p class="text-muted" style="font-size:18px;margin-top:16px;max-width:640px;margin-left:auto;margin-right:auto;">
          Learn key terms and concepts related to AI-powered development, vibe coding, and the InfonexAgent platform by Infonex.
        </p>
      </div>
    </section>
    <section style="padding:0 0 80px;">
      <div class="container" style="max-width:800px;">
        ${termsHtml}
      </div>
    </section>
  </main>`;

  return ssrHtmlShell({
    title: "AI Development Glossary | InfonexAgent by Infonex",
    description: "Comprehensive glossary of AI development terms including vibe coding, AI agents, code generation, and more. Learn the key concepts behind InfonexAgent's AI-powered development platform.",
    canonical: `${SITE_URL}/glossary`,
    keywords: "InfonexAgent glossary, Infonex AI terms, vibe coding definition, AI agent meaning, AI coding assistant, InfonexAgent",
    schemaJsons,
    body,
  });
}

export function getGlossaryTermHtml(slug: string): string | null {
  const term = GLOSSARY_TERMS.find((t) => t.slug === slug);
  if (!term) return null;

  const relatedTerms = term.relatedTerms
    .map((rs) => GLOSSARY_TERMS.find((t) => t.slug === rs))
    .filter(Boolean) as GlossaryTerm[];

  const schemaJsons = [
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "DefinedTerm",
      name: term.name,
      description: term.definition,
      url: `${SITE_URL}/glossary/${term.slug}`,
      inDefinedTermSet: {
        "@type": "DefinedTermSet",
        name: "InfonexAgent AI Development Glossary",
        url: `${SITE_URL}/glossary`,
      },
    }),
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
        { "@type": "ListItem", position: 2, name: "Glossary", item: `${SITE_URL}/glossary` },
        { "@type": "ListItem", position: 3, name: term.name, item: `${SITE_URL}/glossary/${term.slug}` },
      ],
    }),
  ];

  const body = `
  <main>
    <section style="padding:40px 0 60px;">
      <div class="container" style="max-width:800px;">
        <nav class="breadcrumb" style="margin-bottom:32px;">
          <a href="/">Home</a> <span>/</span>
          <a href="/glossary">Glossary</a> <span>/</span>
          <span style="color:#e2e8f0;">${term.name}</span>
        </nav>
        <div style="margin-bottom:8px;font-size:13px;color:#64748b;text-transform:uppercase;letter-spacing:1px;">${term.category}</div>
        <h1 style="margin-bottom:24px;">What is ${term.name}?</h1>
        <div class="card" style="margin-bottom:32px;border-left:3px solid #3b82f6;">
          <p style="font-size:18px;line-height:1.7;">${term.definition}</p>
        </div>
        <div style="margin-bottom:48px;">
          <h2 style="margin-bottom:16px;font-size:1.5rem;">Understanding ${term.name}</h2>
          <p style="line-height:1.8;color:#cbd5e1;">${term.longDescription}</p>
        </div>
        ${
          relatedTerms.length > 0
            ? `<div>
          <h2 style="margin-bottom:16px;font-size:1.5rem;">Related Terms</h2>
          <div style="display:flex;flex-direction:column;gap:12px;">
            ${relatedTerms
              .map(
                (rt) => `
              <a href="/glossary/${rt.slug}" class="card" style="text-decoration:none;display:block;">
                <h3 style="margin-bottom:4px;color:#e2e8f0;">${rt.name}</h3>
                <p class="text-muted" style="font-size:14px;">${rt.definition.substring(0, 120)}...</p>
              </a>`
              )
              .join("")}
          </div>
        </div>`
            : ""
        }
      </div>
    </section>
    <section style="padding:40px 0 80px;text-align:center;">
      <div class="container">
        <div class="card" style="padding:40px;">
          <h2 style="font-size:1.5rem;margin-bottom:12px;">Try InfonexAgent Today</h2>
          <p class="text-muted" style="margin-bottom:24px;">Experience ${term.name.toLowerCase()} in action with InfonexAgent's AI-powered development platform.</p>
          <a href="/login" class="btn-primary">Get Started Free</a>
        </div>
      </div>
    </section>
  </main>`;

  return ssrHtmlShell({
    title: `${term.name} | What is ${term.name}? | InfonexAgent Glossary`,
    description: `${term.definition} Learn more about ${term.name.toLowerCase()} and how InfonexAgent by Infonex uses it for AI-powered development.`,
    canonical: `${SITE_URL}/glossary/${term.slug}`,
    keywords: `${term.name}, ${term.name} definition, ${term.name} meaning, InfonexAgent, Infonex, AI development`,
    schemaJsons,
    body,
  });
}
