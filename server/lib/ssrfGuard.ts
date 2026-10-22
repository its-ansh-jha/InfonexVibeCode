import dns from "dns";
import net from "net";

/**
 * SSRF protection helpers.
 *
 * Two attack surfaces call in here:
 *  - the deployment proxy (server/middleware/deploymentProxy.ts), which fetches
 *    a target URL derived from a user-controlled custom domain / provider URL
 *  - the agent `http_request` tool (server/lib/devTools.ts), which fetches an
 *    arbitrary user/AI-supplied URL
 *
 * We resolve the hostname to its actual IP(s) and reject anything that lands on
 * loopback, private, link-local (incl. cloud metadata 169.254.169.254), or ULA
 * ranges. Resolving first also defeats DNS-rebinding, which a hostname-only
 * regex check cannot.
 */

/** True if the given IP literal is loopback / private / link-local / ULA / unspecified. */
export function isPrivateIp(ip: string): boolean {
  if (!ip) return true;

  // Normalize IPv4-mapped IPv6 (e.g. "::ffff:127.0.0.1")
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  const addr = mapped ? mapped[1] : ip;

  if (net.isIPv4(addr)) {
    const parts = addr.split(".").map((n) => parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true; // malformed → treat as unsafe
    }
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local (metadata)
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a >= 224) return true; // 224.0.0.0/4 multicast + reserved
    return false;
  }

  const lower = addr.toLowerCase();
  if (lower === "::" || lower === "::1") return true; // unspecified / loopback
  if (lower.startsWith("fe80:")) return true; // link-local
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // fc00::/7 ULA
  if (lower.startsWith("ff")) return true; // multicast

  // Unknown / unparseable IPv6 → fail closed
  return !net.isIPv6(addr);
}

/**
 * Validate that a URL is safe to fetch server-side. Rejects non-http(s) schemes
 * and any hostname that resolves to a private/loopback/metadata address.
 * Throws an Error with a safe message on violation.
 */
export async function assertUrlAllowed(rawUrl: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("Invalid URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are allowed");
  }

  const hostname = url.hostname.replace(/^\[|\]$/g, ""); // strip IPv6 brackets

  // If the host is already an IP literal, check it directly.
  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new Error("URL resolves to a private or internal address");
    }
    return url;
  }

  // Otherwise resolve the hostname and reject if ANY resolved address is private.
  let addresses: { address: string }[];
  try {
    addresses = await dns.promises.lookup(hostname, { all: true });
  } catch {
    throw new Error("Could not resolve host");
  }

  if (!addresses.length) {
    throw new Error("Could not resolve host");
  }

  for (const { address } of addresses) {
    if (isPrivateIp(address)) {
      throw new Error("URL resolves to a private or internal address");
    }
  }

  return url;
}
