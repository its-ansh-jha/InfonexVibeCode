export interface ScreenshotMachineResult {
  screenshot: string | null;
  sourceUrl: string;
  requestUrl: string | null;
  error: string | null;
}

function getScreenshotMachineKey(): string {
  const key = process.env.SCREENSHOTMACHINE_API_KEY || "";
  if (!key) {
    throw new Error("SCREENSHOTMACHINE_API_KEY is not set");
  }
  return key;
}

export async function captureScreenshotMachine(
  url: string,
  options: { dimension?: string; cacheLimit?: number; delay?: number } = {},
): Promise<ScreenshotMachineResult> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("ScreenshotMachine requires a valid URL.");
  }
  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("ScreenshotMachine supports only http and https URLs.");
  }

  const params = new URLSearchParams({
    key: getScreenshotMachineKey(),
    url: parsed.toString(),
    dimension: options.dimension || "1024x768",
    cacheLimit: String(options.cacheLimit ?? 0),
    format: "png",
  });
  if (typeof options.delay === "number" && options.delay > 0) {
    params.set("delay", String(Math.min(Math.round(options.delay), 2000)));
  }

  const requestUrl = `https://api.screenshotmachine.com?${params.toString()}`;
  const response = await fetch(requestUrl, {
    headers: {
      Accept: "image/png,image/*;q=0.9,*/*;q=0.5",
    },
  });

  const contentType = response.headers.get("content-type") || "";
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`ScreenshotMachine failed (${response.status}): ${detail.slice(0, 240) || response.statusText}`);
  }

  if (!contentType.startsWith("image/")) {
    const detail = await response.text().catch(() => "");
    throw new Error(`ScreenshotMachine returned non-image response: ${detail.slice(0, 240) || contentType || "unknown response"}`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length < 200) {
    throw new Error("ScreenshotMachine returned an empty screenshot.");
  }

  return {
    screenshot: buffer.toString("base64"),
    sourceUrl: parsed.toString(),
    requestUrl,
    error: null,
  };
}
