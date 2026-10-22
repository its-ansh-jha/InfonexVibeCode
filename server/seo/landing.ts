import { ssrHtmlShell } from "./ssrShell";

const SITE_URL = "https://infonex.tech";

export function getLandingHtml(): string {
  const schemaJsons = [
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: "InfonexAgent",
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Web",
      description: "InfonexAgent is an AI-powered development platform by Infonex that builds full-stack applications through natural conversation. Build, test, and deploy apps instantly with the InfonexAgent AI coding assistant.",
      url: SITE_URL,
      offers: {
        "@type": "Offer",
        price: "0",
        priceCurrency: "USD",
      },
      featureList: [
        "AI-powered code generation",
        "Real-time code execution in isolated sandboxes",
        "Multi-language support (React, Next.js, Python, Node.js)",
        "Live application preview",
        "Integrated terminal and file management",
        "Natural language to working application",
      ],
    }),
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: [
        {
          "@type": "Question",
          name: "What is InfonexAgent?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "InfonexAgent is an AI-powered development platform created by Infonex. It lets you build full-stack web applications through natural conversation with an AI coding agent. Simply describe what you want to build, and InfonexAgent writes the code, creates files, and deploys your application.",
          },
        },
        {
          "@type": "Question",
          name: "How does InfonexAgent work?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "InfonexAgent uses advanced AI to understand your requirements and autonomously write code. It creates files, executes shell commands, runs code in isolated sandboxes, and provides live preview of your application — all through a simple chat interface.",
          },
        },
        {
          "@type": "Question",
          name: "What programming languages does InfonexAgent support?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "InfonexAgent supports multiple languages and frameworks including React, Next.js, Svelte, Node.js Express, Python FastAPI, Python Django, and more. It can generate boilerplate projects and write code in JavaScript, TypeScript, Python, and other popular languages.",
          },
        },
        {
          "@type": "Question",
          name: "Is InfonexAgent free to use?",
          acceptedAnswer: {
            "@type": "Answer",
            text: "Yes, InfonexAgent offers a free tier that lets you create projects, chat with the AI coding agent, and build applications. Sign up with your Google account to get started instantly.",
          },
        },
      ],
    }),
  ];

  const body = `
  <main>
    <section style="padding:80px 0 60px;text-align:center;">
      <div class="container">
        <h1 style="margin-bottom:24px;">
          Build Apps with <span class="text-primary">InfonexAgent AI</span>
        </h1>
        <p class="text-muted" style="font-size:20px;max-width:640px;margin:0 auto 40px;">
          InfonexAgent is the AI-powered development platform by Infonex that turns your ideas into working applications through natural conversation. Build, test, and deploy instantly.
        </p>
        <div style="display:flex;gap:16px;justify-content:center;flex-wrap:wrap;">
          <a href="/login" class="btn-primary">Get Started Free</a>
          <a href="#features" class="btn-outline">Learn More</a>
        </div>
      </div>
    </section>

    <section id="features" style="padding:80px 0;background:rgba(17,24,39,0.5);">
      <div class="container">
        <div style="text-align:center;margin-bottom:48px;">
          <h2>Powerful Features of InfonexAgent</h2>
          <p class="text-muted" style="font-size:18px;margin-top:12px;">Everything you need to build modern applications with the Infonex AI assistant</p>
        </div>
        <div class="grid-3">
          <div class="card">
            <h3 style="margin-bottom:12px;">AI-Powered Development</h3>
            <p class="text-muted">Build applications through natural conversation with InfonexAgent's advanced AI coding agent. Describe what you want, and watch it come to life.</p>
          </div>
          <div class="card">
            <h3 style="margin-bottom:12px;">Intelligent File Management</h3>
            <p class="text-muted">Create, edit, and manage project files with AI assistance. InfonexAgent handles the entire file structure for your applications.</p>
          </div>
          <div class="card">
            <h3 style="margin-bottom:12px;">Real-Time Code Execution</h3>
            <p class="text-muted">Execute code instantly in isolated sandbox environments with live preview and debugging capabilities built into InfonexAgent.</p>
          </div>
          <div class="card">
            <h3 style="margin-bottom:12px;">Secure Cloud Infrastructure</h3>
            <p class="text-muted">Your projects run in isolated environments with enterprise-grade security. InfonexAgent keeps your code and data protected.</p>
          </div>
          <div class="card">
            <h3 style="margin-bottom:12px;">Instant Project Templates</h3>
            <p class="text-muted">Start quickly with pre-configured boilerplate templates including React, Next.js, Node.js, Python FastAPI, and more.</p>
          </div>
          <div class="card">
            <h3 style="margin-bottom:12px;">Multi-Language Support</h3>
            <p class="text-muted">Work with JavaScript, TypeScript, Python, and more. InfonexAgent provides intelligent code generation across all major languages.</p>
          </div>
        </div>
      </div>
    </section>

    <section style="padding:80px 0;">
      <div class="container">
        <div style="text-align:center;margin-bottom:48px;">
          <h2>How InfonexAgent Works</h2>
          <p class="text-muted" style="font-size:18px;margin-top:12px;">Get started building with Infonex AI in minutes</p>
        </div>
        <div class="grid-2">
          <div class="card">
            <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px;">
              <div style="width:32px;height:32px;border-radius:50%;background:#3b82f6;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;">1</div>
              <h3>Sign In</h3>
            </div>
            <p class="text-muted">Sign in securely with your Google account. InfonexAgent uses Firebase authentication for enterprise-grade security.</p>
          </div>
          <div class="card">
            <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px;">
              <div style="width:32px;height:32px;border-radius:50%;background:#3b82f6;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;">2</div>
              <h3>Create Project</h3>
            </div>
            <p class="text-muted">Create a new project and InfonexAgent automatically provisions an isolated sandbox environment for your application.</p>
          </div>
          <div class="card">
            <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px;">
              <div style="width:32px;height:32px;border-radius:50%;background:#3b82f6;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;">3</div>
              <h3>Chat with InfonexAgent AI</h3>
            </div>
            <p class="text-muted">Describe your application in natural language. The InfonexAgent AI creates files, writes code, and builds your entire app autonomously.</p>
          </div>
          <div class="card">
            <div style="display:flex;align-items:center;gap:12px;margin-bottom:12px;">
              <div style="width:32px;height:32px;border-radius:50%;background:#3b82f6;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;">4</div>
              <h3>Preview and Deploy</h3>
            </div>
            <p class="text-muted">See your app running in real-time with live preview. Iterate and refine with the InfonexAgent AI until it's perfect, then deploy.</p>
          </div>
        </div>
      </div>
    </section>

    <section style="padding:80px 0;background:rgba(17,24,39,0.5);">
      <div class="container">
        <div style="text-align:center;margin-bottom:48px;">
          <h2>Frequently Asked Questions about InfonexAgent</h2>
        </div>
        <div style="max-width:800px;margin:0 auto;display:flex;flex-direction:column;gap:24px;">
          <div class="card">
            <h3 style="margin-bottom:8px;">What is InfonexAgent?</h3>
            <p class="text-muted">InfonexAgent is an AI-powered development platform created by Infonex. It lets you build full-stack web applications through natural conversation with an AI coding agent. Simply describe what you want to build, and InfonexAgent writes the code, creates files, and deploys your application.</p>
          </div>
          <div class="card">
            <h3 style="margin-bottom:8px;">How does InfonexAgent work?</h3>
            <p class="text-muted">InfonexAgent uses advanced AI to understand your requirements and autonomously write code. It creates files, executes shell commands, runs code in isolated sandboxes, and provides live preview of your application — all through a simple chat interface.</p>
          </div>
          <div class="card">
            <h3 style="margin-bottom:8px;">What programming languages does InfonexAgent support?</h3>
            <p class="text-muted">InfonexAgent supports multiple languages and frameworks including React, Next.js, Svelte, Node.js Express, Python FastAPI, Python Django, and more. It can generate boilerplate projects and write code in JavaScript, TypeScript, Python, and other popular languages.</p>
          </div>
          <div class="card">
            <h3 style="margin-bottom:8px;">Is InfonexAgent free to use?</h3>
            <p class="text-muted">Yes, InfonexAgent offers a free tier that lets you create projects, chat with the AI coding agent, and build applications. Sign up with your Google account to get started instantly.</p>
          </div>
        </div>
      </div>
    </section>

    <section style="padding:80px 0;text-align:center;">
      <div class="container">
        <div class="card" style="border-color:rgba(59,130,246,0.3);background:linear-gradient(135deg,rgba(59,130,246,0.05),rgba(37,99,235,0.05));padding:60px 24px;">
          <h2 style="margin-bottom:16px;">Ready to Start Building with InfonexAgent?</h2>
          <p class="text-muted" style="font-size:18px;margin-bottom:32px;max-width:600px;margin-left:auto;margin-right:auto;">Join thousands of developers using InfonexAgent by Infonex to build applications with AI</p>
          <a href="/login" class="btn-primary">Get Started Now</a>
        </div>
      </div>
    </section>
  </main>`;

  return ssrHtmlShell({
    title: "InfonexAgent | AI-Powered App Builder by Infonex | Build Apps with AI",
    description: "InfonexAgent by Infonex is an AI-powered development platform that builds full-stack applications through natural conversation. Create React, Node.js, Python apps instantly with the InfonexAgent AI coding assistant. Get started free.",
    canonical: SITE_URL,
    keywords: "InfonexAgent, Infonex, infonexagent, AI app builder, AI coding platform, AI code generator, vibe coding, build apps with AI, AI development platform, InfonexAgent AI, Infonex AI agent",
    schemaJsons,
    body,
  });
}
