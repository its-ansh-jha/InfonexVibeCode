import { ssrHtmlShell } from "./ssrShell";

const SITE_URL = "https://infonex.tech";

interface Guide {
  slug: string;
  title: string;
  metaTitle: string;
  description: string;
  intro: string;
  steps: { title: string; content: string }[];
  conclusion: string;
  relatedGuides: string[];
  keywords: string;
}

export const GUIDES: Guide[] = [
  {
    slug: "build-react-app-with-ai",
    title: "How to Build a React App with InfonexAgent AI",
    metaTitle: "Build a React App with AI | InfonexAgent Guide",
    description: "Learn how to build a complete React application using InfonexAgent's AI coding agent. Step-by-step guide to creating React apps through natural conversation with Infonex AI.",
    intro: "Building a React application has never been easier. With InfonexAgent by Infonex, you can create a fully functional React app by simply describing what you want in natural language. This guide walks you through the entire process of using InfonexAgent to build, preview, and deploy a React application.",
    steps: [
      {
        title: "Sign in to InfonexAgent",
        content: "Go to InfonexAgent and sign in with your Google account. The authentication is handled by Firebase, ensuring your account is secure. Once signed in, you'll be taken to your project dashboard."
      },
      {
        title: "Create a new project",
        content: "Click 'New Project' on your dashboard and give your project a name (e.g., 'My React App'). InfonexAgent will automatically provision an isolated sandbox environment where your React application will run."
      },
      {
        title: "Describe your React app to the AI",
        content: "In the chat interface, describe your React application. Be specific about features, layout, and functionality. For example: 'Build a task management app with React and TypeScript. Include a dashboard with task lists, the ability to add/edit/delete tasks, drag-and-drop reordering, and a dark mode theme.' InfonexAgent's AI will plan the implementation and start building."
      },
      {
        title: "Watch InfonexAgent build your app",
        content: "InfonexAgent's AI agent will autonomously create your React project structure, install dependencies, write components, set up routing, and implement all the features you described. You can watch the progress in real-time as the AI creates files and executes commands."
      },
      {
        title: "Preview and iterate",
        content: "Once the AI finishes building, click the Preview tab to see your running React application. If you want changes, simply describe them in the chat: 'Add a search bar to filter tasks' or 'Change the color scheme to blue.' InfonexAgent will make the updates automatically."
      },
      {
        title: "Deploy your React app",
        content: "When you're satisfied with your React application, you can deploy it directly from InfonexAgent. Your app will be accessible via a public URL that you can share with others."
      }
    ],
    conclusion: "InfonexAgent by Infonex makes React development accessible to everyone. Whether you're a beginner learning React or an experienced developer looking to prototype quickly, InfonexAgent's AI agent handles the technical complexity while you focus on your vision.",
    relatedGuides: ["ai-code-generation-guide", "deploy-fullstack-app-with-ai"],
    keywords: "build React app with AI, InfonexAgent React, Infonex React tutorial, AI React development, create React app with InfonexAgent"
  },
  {
    slug: "ai-code-generation-guide",
    title: "Complete Guide to AI Code Generation with InfonexAgent",
    metaTitle: "AI Code Generation Guide | InfonexAgent by Infonex",
    description: "Master AI code generation with InfonexAgent. Learn how to use Infonex's AI agent to generate high-quality code in JavaScript, TypeScript, Python, and more.",
    intro: "AI code generation is transforming how software is built. InfonexAgent by Infonex provides one of the most powerful AI code generation experiences available, combining natural language understanding with autonomous code execution and debugging. This guide covers everything you need to know about generating code with InfonexAgent.",
    steps: [
      {
        title: "Understand how InfonexAgent generates code",
        content: "InfonexAgent uses advanced AI models to understand your natural language descriptions and translate them into working code. Unlike simple code completion tools, InfonexAgent operates as a full AI agent — it plans the architecture, creates file structures, writes implementation code, runs tests, and automatically fixes errors."
      },
      {
        title: "Write effective prompts for code generation",
        content: "The quality of generated code depends on your description. Include: the programming language/framework you want (React, Node.js, Python, etc.), specific features and functionality, UI/UX preferences, and any technical requirements. Example: 'Build a REST API with Express and TypeScript that has user authentication, CRUD operations for blog posts, and input validation with Zod.'"
      },
      {
        title: "Leverage InfonexAgent's multi-language support",
        content: "InfonexAgent supports code generation across multiple languages and frameworks: React + Vite for frontend apps, Node.js Express for backend APIs, Next.js for full-stack React, Python FastAPI for async APIs, Python Django for full-stack Python, and Svelte for lightweight reactive UIs. You can mix and match technologies within a single project."
      },
      {
        title: "Use boilerplate templates for faster starts",
        content: "InfonexAgent provides pre-configured boilerplate templates that include best-practice project structures. Choose from templates like Stripe Payment Integration, OpenAI Chat, Authentication System, Real-time WebSocket App, Email Service, and Database ORM Setup. These templates give you a production-ready foundation that the AI can build upon."
      },
      {
        title: "Iterate and refine with the AI",
        content: "After the initial code generation, use the chat to refine and extend your application. InfonexAgent maintains context of your entire project, so you can say things like 'Add error handling to all API routes' or 'Refactor the user component to use TypeScript interfaces' and the AI will make precise, context-aware changes."
      },
      {
        title: "Review and learn from generated code",
        content: "Use InfonexAgent's file editor to review the generated code. The AI produces well-structured, commented code that follows best practices for each language. This makes InfonexAgent not just a productivity tool but also a learning resource for understanding modern development patterns."
      }
    ],
    conclusion: "AI code generation with InfonexAgent removes the traditional barriers between ideas and working software. By combining powerful AI models with real-time code execution and an intuitive chat interface, Infonex has created a platform where anyone can build professional-quality applications.",
    relatedGuides: ["build-react-app-with-ai", "deploy-fullstack-app-with-ai"],
    keywords: "AI code generation, InfonexAgent code generator, Infonex AI coding, generate code with AI, AI programming tool, InfonexAgent guide"
  },
  {
    slug: "deploy-fullstack-app-with-ai",
    title: "How to Deploy a Full-Stack App with InfonexAgent",
    metaTitle: "Deploy Full-Stack Apps with AI | InfonexAgent by Infonex",
    description: "Learn how to build and deploy complete full-stack applications using InfonexAgent's AI agent. From idea to production with Infonex's AI-powered platform.",
    intro: "Deploying a full-stack application typically requires expertise in frontend frameworks, backend APIs, databases, and DevOps. InfonexAgent by Infonex simplifies this entire process — you describe your application, and the AI agent builds and deploys the entire stack. This guide shows you how.",
    steps: [
      {
        title: "Plan your full-stack application",
        content: "Before chatting with InfonexAgent, outline your application's requirements: What will the frontend look like? What data does the backend need to manage? Do you need user authentication? What API endpoints are needed? Having a clear vision helps InfonexAgent's AI generate better code from the start."
      },
      {
        title: "Describe the complete application",
        content: "In the InfonexAgent chat, describe your full-stack app comprehensively. Example: 'Build a full-stack e-commerce platform with React frontend featuring product listings, shopping cart, and checkout flow. The Node.js Express backend should have product CRUD, user authentication with JWT, and order management. Use PostgreSQL with Prisma ORM for the database.'"
      },
      {
        title: "Let InfonexAgent build both frontend and backend",
        content: "InfonexAgent's AI agent will create the entire application stack: React components for the UI, Express API routes for the backend, database schema and models, authentication middleware, and all the plumbing that connects everything together. The AI handles both client-side and server-side code in a single workflow."
      },
      {
        title: "Test with live preview",
        content: "Use InfonexAgent's live preview feature to test your full-stack application in real-time. The Preview tab shows your running application, while the Terminal tab gives you direct access to the sandbox environment for debugging. You can verify that API calls work, data persists, and the UI renders correctly."
      },
      {
        title: "Iterate on features",
        content: "Add features incrementally through the chat: 'Add image upload for product photos,' 'Implement search and filtering on the products page,' 'Add email notifications for new orders.' InfonexAgent maintains full context of your project and makes targeted changes without breaking existing functionality."
      },
      {
        title: "Deploy to production",
        content: "When your full-stack application is ready, deploy it directly from InfonexAgent. The platform handles the build process, environment configuration, and hosting. Your application will be accessible via a public URL, complete with both frontend and backend running in production."
      }
    ],
    conclusion: "InfonexAgent by Infonex eliminates the complexity of full-stack development. By handling everything from project setup to deployment, InfonexAgent lets you focus on what matters — building great products. The AI agent's ability to work across the entire stack means you get a cohesive, well-integrated application every time.",
    relatedGuides: ["build-react-app-with-ai", "ai-code-generation-guide"],
    keywords: "deploy full-stack app with AI, InfonexAgent deployment, Infonex full-stack, AI full-stack development, build and deploy with AI, InfonexAgent tutorial"
  },
];

export function getGuidesIndexHtml(): string {
  const schemaJsons = [
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: "InfonexAgent Development Guides",
      description: "Step-by-step guides for building applications with InfonexAgent AI",
      url: `${SITE_URL}/guides`,
      numberOfItems: GUIDES.length,
      itemListElement: GUIDES.map((g, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: g.title,
        url: `${SITE_URL}/guides/${g.slug}`,
      })),
    }),
  ];

  const body = `
  <main>
    <section style="padding:60px 0 40px;text-align:center;">
      <div class="container">
        <h1>InfonexAgent Development Guides</h1>
        <p class="text-muted" style="font-size:18px;margin-top:16px;max-width:640px;margin-left:auto;margin-right:auto;">
          Step-by-step tutorials for building applications with InfonexAgent's AI-powered development platform by Infonex.
        </p>
      </div>
    </section>
    <section style="padding:0 0 80px;">
      <div class="container" style="max-width:800px;">
        <div style="display:flex;flex-direction:column;gap:16px;">
          ${GUIDES.map(
            (g) => `
            <a href="/guides/${g.slug}" class="card" style="text-decoration:none;display:block;">
              <h3 style="margin-bottom:8px;color:#e2e8f0;">${g.title}</h3>
              <p class="text-muted" style="font-size:14px;margin-bottom:12px;">${g.description}</p>
              <span class="text-primary" style="font-size:14px;font-weight:500;">Read guide &rarr;</span>
            </a>`
          ).join("")}
        </div>
      </div>
    </section>
  </main>`;

  return ssrHtmlShell({
    title: "Development Guides | InfonexAgent by Infonex",
    description: "Step-by-step guides for building applications with InfonexAgent. Learn AI code generation, React development, full-stack deployment, and more with Infonex's AI platform.",
    canonical: `${SITE_URL}/guides`,
    keywords: "InfonexAgent guides, Infonex tutorials, AI development guides, InfonexAgent tutorial, build apps with AI guide",
    schemaJsons,
    body,
  });
}

export function getGuideHtml(slug: string): string | null {
  const guide = GUIDES.find((g) => g.slug === slug);
  if (!guide) return null;

  const relatedGuides = guide.relatedGuides
    .map((rs) => GUIDES.find((g) => g.slug === rs))
    .filter(Boolean) as Guide[];

  const schemaJsons = [
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "HowTo",
      name: guide.title,
      description: guide.description,
      url: `${SITE_URL}/guides/${guide.slug}`,
      step: guide.steps.map((s, i) => ({
        "@type": "HowToStep",
        position: i + 1,
        name: s.title,
        text: s.content,
      })),
      datePublished: "2025-01-15",
      dateModified: "2026-03-15",
    }),
    JSON.stringify({
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
        { "@type": "ListItem", position: 2, name: "Guides", item: `${SITE_URL}/guides` },
        { "@type": "ListItem", position: 3, name: guide.title, item: `${SITE_URL}/guides/${guide.slug}` },
      ],
    }),
  ];

  const body = `
  <main>
    <section style="padding:40px 0 60px;">
      <div class="container" style="max-width:800px;">
        <nav class="breadcrumb" style="margin-bottom:32px;">
          <a href="/">Home</a> <span>/</span>
          <a href="/guides">Guides</a> <span>/</span>
          <span style="color:#e2e8f0;">${guide.title}</span>
        </nav>
        <h1 style="margin-bottom:20px;">${guide.title}</h1>
        <p class="text-muted" style="font-size:18px;margin-bottom:40px;line-height:1.7;">${guide.intro}</p>

        <div style="display:flex;flex-direction:column;gap:32px;margin-bottom:48px;">
          ${guide.steps
            .map(
              (s, i) => `
            <div class="card">
              <div style="display:flex;align-items:center;gap:12px;margin-bottom:16px;">
                <div style="width:36px;height:36px;border-radius:50%;background:#3b82f6;display:flex;align-items:center;justify-content:center;color:#fff;font-weight:700;flex-shrink:0;">
                  ${i + 1}
                </div>
                <h2 style="font-size:1.25rem;">${s.title}</h2>
              </div>
              <p style="color:#cbd5e1;line-height:1.8;">${s.content}</p>
            </div>`
            )
            .join("")}
        </div>

        <div style="margin-bottom:48px;">
          <h2 style="margin-bottom:16px;">Conclusion</h2>
          <p style="color:#cbd5e1;line-height:1.8;">${guide.conclusion}</p>
        </div>

        ${
          relatedGuides.length > 0
            ? `<div style="margin-bottom:48px;">
          <h2 style="margin-bottom:16px;">Related Guides</h2>
          <div style="display:flex;flex-direction:column;gap:12px;">
            ${relatedGuides
              .map(
                (rg) => `
              <a href="/guides/${rg.slug}" class="card" style="text-decoration:none;display:block;">
                <h3 style="margin-bottom:4px;color:#e2e8f0;">${rg.title}</h3>
                <p class="text-muted" style="font-size:14px;">${rg.description.substring(0, 120)}...</p>
              </a>`
              )
              .join("")}
          </div>
        </div>`
            : ""
        }

        <div style="text-align:center;">
          <div class="card" style="padding:40px;">
            <h2 style="font-size:1.5rem;margin-bottom:12px;">Ready to Try InfonexAgent?</h2>
            <p class="text-muted" style="margin-bottom:24px;">Start building your own applications with InfonexAgent's AI-powered development platform.</p>
            <a href="/login" class="btn-primary">Get Started Free</a>
          </div>
        </div>
      </div>
    </section>
  </main>`;

  return ssrHtmlShell({
    title: guide.metaTitle,
    description: guide.description,
    canonical: `${SITE_URL}/guides/${guide.slug}`,
    keywords: guide.keywords,
    schemaJsons,
    body,
  });
}
