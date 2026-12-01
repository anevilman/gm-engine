import cellarJpgPath from "../../web/assets/placeholder-battlemap-cellar.jpg" with { type: "file" };
import icon192Path from "../../web/assets/icons/icon-192.png" with { type: "file" };
import icon512Path from "../../web/assets/icons/icon-512.png" with { type: "file" };
import iconMaskablePath from "../../web/assets/icons/icon-maskable-512.png" with { type: "file" };

const BUNDLED_ASSETS: Record<string, { path: string; type: string }> = {
  "/assets/placeholder-battlemap-cellar.jpg": { path: cellarJpgPath, type: "image/jpeg" },
  "/icons/icon-192.png": { path: icon192Path, type: "image/png" },
  "/icons/icon-512.png": { path: icon512Path, type: "image/png" },
  "/icons/icon-maskable-512.png": { path: iconMaskablePath, type: "image/png" },
};

const bundledBodies = new Map<string, ArrayBuffer>();

export async function bundledAssetResponse(pathname: string): Promise<Response | undefined> {
  const asset = BUNDLED_ASSETS[pathname];
  if (!asset) {
    return undefined;
  }
  let body = bundledBodies.get(pathname);
  if (!body) {
    body = await Bun.file(asset.path).arrayBuffer();
    bundledBodies.set(pathname, body);
  }
  return new Response(body, {
    headers: {
      "content-type": asset.type,
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
}
