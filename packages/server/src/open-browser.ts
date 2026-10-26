export function browserOpenCommand(platform: NodeJS.Platform, url: string): string[] {
  if (platform === "win32") {
    return ["cmd", "/c", "start", "", url];
  }
  if (platform === "darwin") {
    return ["open", url];
  }
  return ["xdg-open", url];
}

/** Open the default browser. Failures are ignored (headless CI, missing xdg-open). */
export function openBrowser(url: string, platform: NodeJS.Platform = process.platform): void {
  const cmd = browserOpenCommand(platform, url);
  const [bin, ...args] = cmd;
  if (bin === undefined) {
    return;
  }
  try {
    const proc = Bun.spawn([bin, ...args], {
      stdout: "ignore",
      stderr: "ignore",
      stdin: "ignore",
    });
    proc.unref();
  } catch {
    // ignore
  }
}
