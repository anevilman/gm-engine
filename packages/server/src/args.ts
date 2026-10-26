export const DEFAULT_PORT = 7777;

export type CliOptions = {
  port: number;
  portExplicit: boolean;
  noBrowser: boolean;
  dataDir: string | undefined;
  lan: boolean;
  help: boolean;
};

/**
 * Drop the runtime/exe path and, when running via bun, the script path.
 * Compiled exe: [exe, ...flags]
 * bun script:   [bun, script.ts, ...flags]
 */
export function flagsFromArgv(argv: readonly string[]): string[] {
  const withoutExec = argv.slice(1);
  const first = withoutExec[0];
  if (first !== undefined && !first.startsWith("-")) {
    return withoutExec.slice(1);
  }
  return [...withoutExec];
}

function takeValue(flags: readonly string[], i: number, name: string): { value: string; next: number } {
  const current = flags[i];
  if (current !== undefined && current.startsWith(`${name}=`)) {
    return { value: current.slice(name.length + 1), next: i + 1 };
  }
  const next = flags[i + 1];
  if (next === undefined || next.startsWith("-")) {
    throw new Error(`${name} requires a value`);
  }
  return { value: next, next: i + 2 };
}

export function parseArgs(argv: readonly string[]): CliOptions {
  const flags = flagsFromArgv(argv);
  const opts: CliOptions = {
    port: DEFAULT_PORT,
    portExplicit: false,
    noBrowser: false,
    dataDir: undefined,
    lan: false,
    help: false,
  };

  let i = 0;
  while (i < flags.length) {
    const flag = flags[i];
    if (flag === undefined) {
      break;
    }
    if (flag === "--help" || flag === "-h") {
      opts.help = true;
      i += 1;
      continue;
    }
    if (flag === "--no-browser") {
      opts.noBrowser = true;
      i += 1;
      continue;
    }
    if (flag === "--lan") {
      opts.lan = true;
      i += 1;
      continue;
    }
    if (flag === "--port" || flag.startsWith("--port=")) {
      const { value, next } = takeValue(flags, i, "--port");
      const port = Number(value);
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error(`invalid --port ${value}`);
      }
      opts.port = port;
      opts.portExplicit = true;
      i = next;
      continue;
    }
    if (flag === "--data-dir" || flag.startsWith("--data-dir=")) {
      const { value, next } = takeValue(flags, i, "--data-dir");
      opts.dataDir = value;
      i = next;
      continue;
    }
    throw new Error(`unknown argument: ${flag}`);
  }

  return opts;
}

export const USAGE = `gm-engine
  --port N        listen port (default ${DEFAULT_PORT}; 0 = random free)
  --no-browser    do not open the default browser
  --data-dir PATH user data folder override
  --lan           bind 0.0.0.0 instead of 127.0.0.1
`;
