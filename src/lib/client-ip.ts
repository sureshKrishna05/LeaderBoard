/**
 * Single authoritative client-address helper (F-18).
 *
 * Trusts `cf-connecting-ip` ONLY behind verified Cloudflare Tunnel-only ingress
 * (when `TRUST_CF_HEADERS !== "false"` in production, or explicitly enabled).
 * Development forwarding overrides (`ALLOW_FORWARDED_FOR_DEV`) are ignored in production.
 */
export function getClientIp(headersList: Headers): string | null {
  const isProd = process.env.NODE_ENV === "production";
  const trustCf = isProd
    ? process.env.TRUST_CF_HEADERS !== "false"
    : process.env.TRUST_CF_HEADERS === "true";

  if (trustCf) {
    const cfIp = headersList.get("cf-connecting-ip");
    if (cfIp && isPlausibleIp(cfIp.trim())) {
      return normalizeIp(cfIp.trim());
    }
  }

  // Strictly disabled in production regardless of env overrides (F-18)
  if (!isProd && process.env.ALLOW_FORWARDED_FOR_DEV === "true") {
    const xff = headersList.get("x-forwarded-for");
    if (xff && xff.trim().length > 0) {
      const candidate = xff.split(",")[0].trim();
      if (isPlausibleIp(candidate)) return normalizeIp(candidate);
    }
    const realIp = headersList.get("x-real-ip");
    if (realIp && isPlausibleIp(realIp.trim())) {
      return normalizeIp(realIp.trim());
    }
  }

  return null;
}

function isPlausibleIp(value: string): boolean {
  if (!value || value.length > 64) return false;
  return /^[0-9a-fA-F:.]+$/.test(value);
}

/**
 * Normalize IPv6 addresses to /64 prefix for fair rate limiting without storing
 * excess host precision.
 */
function normalizeIp(ip: string): string {
  if (!ip.includes(":")) return ip;
  const parts = ip.split(":");
  if (parts.length >= 4) {
    return `${parts.slice(0, 4).join(":")}::/64`;
  }
  return ip;
}

export function getSafeRequestId(headersList: Headers): string {
  const cfRay = headersList.get("cf-ray");
  if (cfRay && /^[a-zA-Z0-9-]{6,64}$/.test(cfRay.trim())) {
    return cfRay.trim();
  }
  const reqId = headersList.get("x-request-id");
  if (reqId && /^[a-zA-Z0-9-]{6,64}$/.test(reqId.trim())) {
    return reqId.trim();
  }
  return crypto.randomUUID();
}
