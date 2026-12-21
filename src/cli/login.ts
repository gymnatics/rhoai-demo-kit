import { login } from "../recorder/auth.js";

export async function loginCmd(args: string[]): Promise<number> {
  let headless = true;
  for (const a of args) {
    if (a === "--headed") headless = false;
    else if (a === "-h" || a === "--help") {
      console.log(`rdk login [--headed]
Env: RDK_LOGIN_URL, RDK_LOGIN_USER, RDK_LOGIN_PASSWORD_ENV (name of the variable holding the password),
optional RDK_LOGIN_IDP, RDK_LOGIN_{USER,PASSWORD,SUBMIT}_SELECTOR, RDK_AUTH_STATE.
Writes the Playwright storageState to recording/.auth/state.json (gitignored). Prints only "login ok" or "login failed".`);
      return 0;
    } else {
      console.error(`rdk login: unknown option ${a}`);
      return 2;
    }
  }
  try {
    await login({ headless });
    console.log("login ok");
    return 0;
  } catch (e) {
    // The message is built by auth.ts and never contains the password; keep the output minimal anyway.
    console.error("login failed");
    if (process.env.RDK_DEBUG === "1") console.error((e as Error).message);
    return 1;
  }
}
