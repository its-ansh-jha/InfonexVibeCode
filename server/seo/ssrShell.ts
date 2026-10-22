interface SsrShellOptions {
  title: string;
  description: string;
  canonical: string;
  ogType?: string;
  schemaJsons?: string[];
  body: string;
  keywords?: string;
}

const SITE_NAME = "InfonexAgent";
const SITE_URL = "https://infonex.tech";
const TWITTER_HANDLE = "@infonexagent";

function sharedCss(): string {
  return `
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background: #0a0f1a;
      color: #e2e8f0;
      line-height: 1.6;
      -webkit-font-smoothing: antialiased;
    }
    a { color: #3b82f6; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .container { max-width: 1200px; margin: 0 auto; padding: 0 24px; }
    .btn-primary {
      display: inline-flex; align-items: center; gap: 8px;
      background: #3b82f6; color: #fff; padding: 12px 28px;
      border-radius: 8px; font-weight: 600; font-size: 16px;
      border: none; cursor: pointer; transition: background 0.2s;
    }
    .btn-primary:hover { background: #2563eb; text-decoration: none; }
    .btn-outline {
      display: inline-flex; align-items: center; gap: 8px;
      background: transparent; color: #e2e8f0; padding: 12px 28px;
      border-radius: 8px; font-weight: 600; font-size: 16px;
      border: 1px solid #334155; cursor: pointer; transition: all 0.2s;
    }
    .btn-outline:hover { border-color: #3b82f6; color: #3b82f6; text-decoration: none; }
    .card {
      background: #111827; border: 1px solid #1e293b;
      border-radius: 12px; padding: 24px;
    }
    .card:hover { border-color: rgba(59,130,246,0.3); }
    .text-muted { color: #94a3b8; }
    .text-primary { color: #3b82f6; }
    .grid-2 { display: grid; grid-template-columns: 1fr; gap: 24px; }
    .grid-3 { display: grid; grid-template-columns: 1fr; gap: 24px; }
    @media (min-width: 768px) {
      .grid-2 { grid-template-columns: 1fr 1fr; }
      .grid-3 { grid-template-columns: 1fr 1fr 1fr; }
    }
    h1 { font-size: 2.5rem; font-weight: 800; line-height: 1.1; }
    h2 { font-size: 2rem; font-weight: 700; line-height: 1.2; }
    h3 { font-size: 1.25rem; font-weight: 600; }
    @media (min-width: 768px) {
      h1 { font-size: 3.5rem; }
      h2 { font-size: 2.5rem; }
    }
    .breadcrumb { display: flex; gap: 8px; font-size: 14px; color: #94a3b8; flex-wrap: wrap; }
    .breadcrumb a { color: #3b82f6; }
    .breadcrumb span { color: #64748b; }
  `;
}

function header(): string {
  return `
  <header style="position:sticky;top:0;z-index:50;width:100%;border-bottom:1px solid #1e293b;background:rgba(10,15,26,0.95);backdrop-filter:blur(10px);">
    <div class="container" style="display:flex;align-items:center;height:64px;justify-content:space-between;">
      <a href="/" style="display:flex;align-items:center;gap:8px;text-decoration:none;">
        <div style="width:32px;height:32px;border-radius:8px;background:#3b82f6;display:flex;align-items:center;justify-content:center;">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
        </div>
        <span style="font-size:20px;font-weight:700;background:linear-gradient(to right,#3b82f6,#2563eb);-webkit-background-clip:text;-webkit-text-fill-color:transparent;">InfonexAgent</span>
      </a>
      <nav style="display:flex;align-items:center;gap:24px;">
        <a href="/#features" style="font-size:14px;font-weight:500;color:#e2e8f0;">Features</a>
        <a href="/guides" style="font-size:14px;font-weight:500;color:#e2e8f0;">Guides</a>
        <a href="/glossary" style="font-size:14px;font-weight:500;color:#e2e8f0;">Glossary</a>
        <a href="/about" style="font-size:14px;font-weight:500;color:#e2e8f0;">About</a>
        <a href="/login" class="btn-primary" style="padding:8px 20px;font-size:14px;">Get Started</a>
      </nav>
    </div>
  </header>`;
}

function footer(): string {
  return `
  <footer style="border-top:1px solid #1e293b;background:#0d1117;padding:48px 0 24px;">
    <div class="container">
      <div class="grid-3" style="margin-bottom:32px;">
        <div>
          <a href="/" style="display:flex;align-items:center;gap:8px;text-decoration:none;margin-bottom:16px;">
            <div style="width:24px;height:24px;border-radius:6px;background:#3b82f6;display:flex;align-items:center;justify-content:center;">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
            </div>
            <span style="font-weight:700;color:#e2e8f0;">InfonexAgent</span>
          </a>
          <p class="text-muted" style="font-size:14px;max-width:280px;">AI-powered development platform by Infonex. Build full-stack applications through natural conversation.</p>
        </div>
        <div>
          <h4 style="font-weight:600;margin-bottom:12px;font-size:14px;">Product</h4>
          <ul style="list-style:none;display:flex;flex-direction:column;gap:8px;">
            <li><a href="/#features" style="font-size:14px;color:#94a3b8;">Features</a></li>
            <li><a href="/guides" style="font-size:14px;color:#94a3b8;">Guides</a></li>
            <li><a href="/glossary" style="font-size:14px;color:#94a3b8;">Glossary</a></li>
            <li><a href="/about" style="font-size:14px;color:#94a3b8;">About InfonexAgent</a></li>
          </ul>
        </div>
        <div>
          <h4 style="font-weight:600;margin-bottom:12px;font-size:14px;">Resources</h4>
          <ul style="list-style:none;display:flex;flex-direction:column;gap:8px;">
            <li><a href="/guides/build-react-app-with-ai" style="font-size:14px;color:#94a3b8;">Build React Apps with AI</a></li>
            <li><a href="/guides/ai-code-generation-guide" style="font-size:14px;color:#94a3b8;">AI Code Generation</a></li>
            <li><a href="/glossary/ai-agent" style="font-size:14px;color:#94a3b8;">What is an AI Agent?</a></li>
            <li><a href="/glossary/vibe-coding" style="font-size:14px;color:#94a3b8;">What is Vibe Coding?</a></li>
          </ul>
        </div>
      </div>
      <div style="border-top:1px solid #1e293b;padding-top:24px;display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;">
        <p style="font-size:13px;color:#64748b;">&copy; ${new Date().getFullYear()} InfonexAgent by Infonex. All rights reserved.</p>
        <p style="font-size:13px;color:#64748b;">AI-Powered App Building Platform</p>
      </div>
    </div>
  </footer>`;
}

export function ssrHtmlShell(options: SsrShellOptions): string {
  const { title, description, canonical, ogType = "website", schemaJsons = [], body, keywords } = options;

  const websiteOrgSchema = JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "WebSite",
        "@id": `${SITE_URL}/#website`,
        url: SITE_URL,
        name: SITE_NAME,
        description: "AI-powered development platform that builds full-stack applications through natural conversation",
        publisher: { "@id": `${SITE_URL}/#organization` },
      },
      {
        "@type": "Organization",
        "@id": `${SITE_URL}/#organization`,
        name: "Infonex",
        url: SITE_URL,
        brand: { "@type": "Brand", name: "InfonexAgent" },
        sameAs: [],
      },
    ],
  });

  const allSchemas = [websiteOrgSchema, ...schemaJsons];

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}" />
  ${keywords ? `<meta name="keywords" content="${escapeHtml(keywords)}" />` : ""}
  <link rel="canonical" href="${canonical}" />
  <meta name="robots" content="index, follow" />
  <meta name="theme-color" content="#3b82f6" />

  <meta property="og:title" content="${escapeHtml(title)}" />
  <meta property="og:description" content="${escapeHtml(description)}" />
  <meta property="og:url" content="${canonical}" />
  <meta property="og:type" content="${ogType}" />
  <meta property="og:locale" content="en_US" />
  <meta property="og:site_name" content="${SITE_NAME}" />

  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(title)}" />
  <meta name="twitter:description" content="${escapeHtml(description)}" />
  <meta name="twitter:site" content="${TWITTER_HANDLE}" />

  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" />
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" media="print" onload="this.media='all'" />
  <noscript><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" /></noscript>

  ${allSchemas.map((s) => `<script type="application/ld+json">${s}</script>`).join("\n  ")}

  <style>${sharedCss()}</style>
</head>
<body>
  ${header()}
  ${body}
  ${footer()}
</body>
</html>`;
}

function escapeHtml(str: string): string {
  return str.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
