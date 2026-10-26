import { posix, win32 } from "node:path";

export type DataDirInput = {
  override: string | undefined;
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  home: string;
};

/**
 * Resolve the user data folder. The default is never relative to the exe or cwd.
 * --data-dir is an explicit override (tests pass an absolute path).
 */
export function resolveDataDir(input: DataDirInput): string {
  const path = input.platform === "win32" ? win32 : posix;
  if (input.override !== undefined && input.override.length > 0) {
    return path.normalize(input.override);
  }
  if (input.platform === "win32") {
    const appdata = input.env["APPDATA"];
    if (!appdata || appdata.length === 0) {
      throw new Error("APPDATA is not set; pass --data-dir");
    }
    return path.join(appdata, "gm-engine");
  }
  if (input.platform === "darwin") {
    return path.join(input.home, "Library", "Application Support", "gm-engine");
  }
  const xdg = input.env["XDG_DATA_HOME"];
  if (xdg && xdg.length > 0) {
    return path.join(xdg, "gm-engine");
  }
  return path.join(input.home, ".local", "share", "gm-engine");
}

export function campaignsDir(dataDir: string, platform: NodeJS.Platform = process.platform): string {
  const path = platform === "win32" ? win32 : posix;
  return path.join(dataDir, "campaigns");
}
