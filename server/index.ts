import express, { type Request, Response, NextFunction } from "express";
import { clerkMiddleware } from "@clerk/express";
import { registerRoutes } from "./routes";
import { deploymentProxyMiddleware } from "./middleware/deploymentProxy";
import { sandboxProxyMiddleware, setupSandboxWebSocketProxy } from "./middleware/sandboxProxy";
import { setupVite, serveStatic, log } from "./vite";

const app = express();
// Behind nginx in production: trust the first proxy hop so req.ip reflects the
// real client address for rate limiting. Scoped to 1 hop to avoid spoofing.
app.set("trust proxy", 1);
app.use(sandboxProxyMiddleware);
app.use(deploymentProxyMiddleware);
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: false, limit: '50mb' }));
// Clerk populates req.auth for all subsequent handlers when a session cookie
// or Authorization: Bearer <token> is present. Route-level auth is enforced
// by requireAuth in server/middleware/auth.ts.
app.use(clerkMiddleware());


app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    }
  });

  next();
});

(async () => {
  const server = await registerRoutes(app);
  setupSandboxWebSocketProxy(server);

  // Mid-run sandbox recreation must restore project files and relaunch the
  // workflow — wire e2b's getOrCreateSandbox to the full restore path.
  // (Registered here to avoid a sandboxLifecycle → e2b circular import.)
  try {
    const { setRecreateHandler } = await import("./lib/e2b");
    const { recreateAndRestoreSandbox } = await import("./lib/sandboxLifecycle");
    setRecreateHandler(async (projectId) => {
      await recreateAndRestoreSandbox(projectId);
    });
  } catch (e) {
    console.error("Failed to register sandbox recreate handler:", e);
  }

  // Recover any zombie streaming messages left over from a previous crash
  // so the chat UI doesn't show a perpetual "Working..." indicator.
  try {
    const { storage } = await import("./storage");
    const recovered = await storage.recoverStuckStreamingMessages(120);
    if (recovered > 0) {
      log(`recovered ${recovered} stuck streaming message(s)`);
    }
  } catch (e) {
    console.error("recoverStuckStreamingMessages failed:", e);
  }

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    res.status(status).json({ message });
    throw err;
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (app.get("env") === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || '5000', 10);
  server.listen({
    port,
    host: "0.0.0.0",
    reusePort: true,
  }, () => {
    log(`serving on port ${port}`);
  });
})();
