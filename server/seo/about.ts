import { ssrHtmlShell } from "./ssrShell";

const SITE_URL = "https://infonex.tech";

export function getAboutHtml(): string {
  const schemaJsons = [
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "AboutPage",
      name: "About InfonexAgent",
      description: "Learn about InfonexAgent, the AI-powered development platform by Infonex",
      url: `${SITE_URL}/about`,
      mainEntity: {
        "@type": "Organization",
        name: "Infonex",
        brand: { "@type": "Brand", name: "InfonexAgent" },
        description: "Infonex is the company behind InfonexAgent, an AI-powered development platform that enables anyone to build full-stack applications through natural conversation with AI.",
        url: SITE_URL,
      },
    }),
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
        { "@type": "ListItem", position: 2, name: "About", item: `${SITE_URL}/about` },
      ],
    }),
  ];

  const body = `
  <main>
    <section style="padding:60px 0 40px;text-align:center;">
      <div class="container">
        <h1>About InfonexAgent</h1>
        <p class="text-muted" style="font-size:18px;margin-top:16px;max-width:640px;margin-left:auto;margin-right:auto;">
          The AI-powered development platform by Infonex that's changing how software is built.
        </p>
      </div>
    </section>
    <section style="padding:0 0 80px;">
      <div class="container" style="max-width:800px;">
        <nav class="breadcrumb" style="margin-bottom:32px;">
          <a href="/">Home</a> <span>/</span>
          <span style="color:#e2e8f0;">About</span>
        </nav>

        <div class="card" style="margin-bottom:32px;">
          <h2 style="margin-bottom:16px;">Our Mission</h2>
          <p style="color:#cbd5e1;line-height:1.8;margin-bottom:16px;">
            InfonexAgent was created by Infonex to democratize software development. We believe that building applications should be as simple as having a conversation. Our AI-powered platform removes the traditional barriers between ideas and working software.
          </p>
          <p style="color:#cbd5e1;line-height:1.8;">
            Whether you're an entrepreneur with a vision, a designer who wants to prototype, or a developer looking to move faster — InfonexAgent gives you the power to build professional-quality applications through natural language alone.
          </p>
        </div>

        <div class="card" style="margin-bottom:32px;">
          <h2 style="margin-bottom:16px;">What Makes InfonexAgent Different</h2>
          <p style="color:#cbd5e1;line-height:1.8;margin-bottom:16px;">
            InfonexAgent isn't just a code generator — it's a full autonomous AI development agent. Here's what sets it apart:
          </p>
          <ul style="list-style:none;display:flex;flex-direction:column;gap:12px;">
            <li style="display:flex;gap:12px;color:#cbd5e1;">
              <span style="color:#3b82f6;font-weight:600;">Autonomous Agent</span> — InfonexAgent plans, codes, tests, and debugs autonomously. It doesn't just write code; it executes it, checks for errors, and fixes them automatically.
            </li>
            <li style="display:flex;gap:12px;color:#cbd5e1;">
              <span style="color:#3b82f6;font-weight:600;">Full-Stack Support</span> — Build complete applications with frontend, backend, database, and authentication. InfonexAgent handles the entire stack.
            </li>
            <li style="display:flex;gap:12px;color:#cbd5e1;">
              <span style="color:#3b82f6;font-weight:600;">Live Preview</span> — See your application running in real-time as InfonexAgent builds it. Preview, interact, and iterate without leaving the platform.
            </li>
            <li style="display:flex;gap:12px;color:#cbd5e1;">
              <span style="color:#3b82f6;font-weight:600;">Isolated Sandboxes</span> — Every project runs in its own secure, isolated environment. Your code and data are completely separated from other users.
            </li>
          </ul>
        </div>

        <div class="card" style="margin-bottom:32px;">
          <h2 style="margin-bottom:16px;">Technology Behind InfonexAgent</h2>
          <p style="color:#cbd5e1;line-height:1.8;margin-bottom:16px;">
            InfonexAgent is built on cutting-edge technology:
          </p>
          <ul style="list-style:none;display:flex;flex-direction:column;gap:12px;">
            <li style="color:#cbd5e1;"><span style="font-weight:600;">Advanced AI Models</span> — Powered by state-of-the-art language models for intelligent code generation and natural language understanding.</li>
            <li style="color:#cbd5e1;"><span style="font-weight:600;">Cloud Sandboxes</span> — Secure, isolated execution environments for running and testing your applications.</li>
            <li style="color:#cbd5e1;"><span style="font-weight:600;">React + TypeScript</span> — Modern frontend built with industry-standard technologies.</li>
            <li style="color:#cbd5e1;"><span style="font-weight:600;">Express + PostgreSQL</span> — Robust backend with enterprise-grade database storage.</li>
            <li style="color:#cbd5e1;"><span style="font-weight:600;">Firebase Auth</span> — Secure user authentication with Google Sign-in.</li>
          </ul>
        </div>

        <div style="text-align:center;">
          <div class="card" style="padding:40px;border-color:rgba(59,130,246,0.3);">
            <h2 style="font-size:1.5rem;margin-bottom:12px;">Ready to Experience InfonexAgent?</h2>
            <p class="text-muted" style="margin-bottom:24px;">Join the next generation of AI-powered development with Infonex.</p>
            <a href="/login" class="btn-primary">Get Started Free</a>
          </div>
        </div>
      </div>
    </section>
  </main>`;

  return ssrHtmlShell({
    title: "About InfonexAgent | AI-Powered Development Platform by Infonex",
    description: "Learn about InfonexAgent by Infonex — the AI-powered development platform that lets you build full-stack applications through natural conversation. Discover our mission, technology, and what makes InfonexAgent different.",
    canonical: `${SITE_URL}/about`,
    keywords: "about InfonexAgent, about Infonex, InfonexAgent platform, Infonex AI, who made InfonexAgent, InfonexAgent company",
    schemaJsons,
    body,
  });
}
