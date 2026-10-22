function basePage(title: string, heading: string, message: string, opts: { refreshSeconds?: number; spinner?: boolean } = {}): string {
  const { refreshSeconds, spinner = true } = opts;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${refreshSeconds ? `<meta http-equiv="refresh" content="${refreshSeconds}">` : ""}
<title>${title}</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: #0d1117;
    color: #e6edf3;
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 24px;
  }
  .card {
    max-width: 420px;
    width: 100%;
    text-align: center;
    background: #161b22;
    border: 1px solid #30363d;
    border-radius: 16px;
    padding: 48px 32px;
  }
  .spinner {
    width: 40px;
    height: 40px;
    margin: 0 auto 24px;
    border: 3px solid #30363d;
    border-top-color: #2f81f7;
    border-radius: 50%;
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }
  .dot {
    width: 40px;
    height: 40px;
    margin: 0 auto 24px;
    border-radius: 50%;
    background: #21262d;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 20px;
  }
  h1 { font-size: 20px; font-weight: 600; margin-bottom: 12px; }
  p { font-size: 14px; color: #8b949e; line-height: 1.6; }
  .brand {
    margin-top: 32px;
    font-size: 12px;
    color: #484f58;
    letter-spacing: 0.04em;
  }
</style>
</head>
<body>
  <div class="card">
    ${spinner ? '<div class="spinner"></div>' : '<div class="dot">&#9679;</div>'}
    <h1>${heading}</h1>
    <p>${message}</p>
    <div class="brand">Powered by InfonexAgent</div>
  </div>
</body>
</html>`;
}

export function workflowNotStartedPage(): string {
  return basePage(
    "Workflow Not Started Yet",
    "Workflow Not Started Yet",
    "Your app isn't serving on its port yet. Start the workflow (or ask the agent to run your app) and this page will update automatically.",
    { refreshSeconds: 5 },
  );
}

export function restartingPage(): string {
  return basePage(
    "Restarting Your App",
    "Restarting your app\u2026",
    "Your workspace is being brought back online and your files restored. This usually takes under a minute \u2014 the page will refresh on its own.",
    { refreshSeconds: 4 },
  );
}

export function unknownProjectPage(): string {
  return basePage(
    "Preview Not Found",
    "Preview Not Found",
    "There's no project connected to this address. Check the preview URL from your InfonexAgent workspace.",
    { spinner: false },
  );
}
