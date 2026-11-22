export type OriginPolicy = {
  allowAnyOrigin: boolean;
  allowedOrigins: readonly string[];
};

export function requestOrigin(req: Request): string {
  const url = new URL(req.url);
  const host = req.headers.get("host") ?? url.host;
  const forwarded = req.headers.get("x-forwarded-proto");
  const proto = forwarded?.split(",")[0]?.trim() || url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

export function isOriginAllowed(req: Request, policy: OriginPolicy): boolean {
  if (policy.allowAnyOrigin) {
    return true;
  }
  const origin = req.headers.get("origin");
  if (!origin) {
    return true;
  }
  if (policy.allowedOrigins.includes(origin)) {
    return true;
  }
  return origin === requestOrigin(req);
}
