import { startTerm } from "../recorder/term.js";

export async function termCmd(args: string[]): Promise<number> {
  let rcFile: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--rc") rcFile = args[++i];
    else if (a === "-h" || a === "--help") {
      console.log("rdk term [--rc FILE]\nStarts ttyd on 127.0.0.1 (random free port) running bash, with FILE as --rcfile for this session only. Ctrl-C stops it.");
      return 0;
    } else {
      console.error(`rdk term: unknown option ${a}`);
      return 2;
    }
  }
  if (a_missing(rcFile, args)) {
    console.error("rdk term: --rc needs a file");
    return 2;
  }
  try {
    const t = await startTerm({ rcFile });
    console.log(t.url);
    await new Promise<void>((res) => {
      process.once("SIGINT", res);
      process.once("SIGTERM", res);
    });
    t.stop();
    return 0;
  } catch (e) {
    console.error(`rdk term: ${(e as Error).message}`);
    return 1;
  }
}

function a_missing(rc: string | undefined, args: string[]): boolean {
  return args.includes("--rc") && !rc;
}
