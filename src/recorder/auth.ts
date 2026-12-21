import { chmodSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

export const DEFAULT_STATE_FILE = "recording/.auth/state.json";

export interface LoginOptions {
  /** Login page URL (env RDK_LOGIN_URL). */
  url?: string;
  /** User name (env RDK_LOGIN_USER). */
  user?: string;
  /** Name of the environment variable that holds the password (env RDK_LOGIN_PASSWORD_ENV). */
  passwordEnv?: string;
  /** Text of an identity-provider link to click first, for example on the OpenShift OAuth chooser (env RDK_LOGIN_IDP). */
  idpLink?: string;
  userSelector?: string;
  passwordSelector?: string;
  submitSelector?: string;
  stateFile?: string;
  headless?: boolean;
  timeoutMs?: number;
}

export const DEFAULT_SELECTORS = {
  user: "#username, input[name=username], input[name=user], input[name=login]",
  password: "#password, input[name=password], input[type=password]",
  submit: "#kc-login, button[type=submit], input[type=submit]",
};

/**
 * Generic OIDC / Keycloak form login. The password is read from the environment variable named
 * by `passwordEnv` and is never logged or put in an error message. The resulting Playwright
 * storageState is written (mode 0600) to `stateFile`, which must stay gitignored.
 * Resolves with the final page URL path-only (no query string).
 */
export async function login(opts: LoginOptions = {}): Promise<void> {
  const env = process.env;
  const url = opts.url ?? env.RDK_LOGIN_URL;
  const user = opts.user ?? env.RDK_LOGIN_USER;
  const passwordEnv = opts.passwordEnv ?? env.RDK_LOGIN_PASSWORD_ENV;
  if (!url) throw new Error("login: RDK_LOGIN_URL is not set");
  if (!user) throw new Error("login: RDK_LOGIN_USER is not set");
  if (!passwordEnv) throw new Error("login: RDK_LOGIN_PASSWORD_ENV (the NAME of the variable holding the password) is not set");
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(passwordEnv)) throw new Error("login: RDK_LOGIN_PASSWORD_ENV must be a variable name, not the password itself");
  const secret = env[passwordEnv];
  if (!secret) throw new Error(`login: environment variable ${passwordEnv} is empty or not set`);

  const sel = {
    user: opts.userSelector ?? env.RDK_LOGIN_USER_SELECTOR ?? DEFAULT_SELECTORS.user,
    password: opts.passwordSelector ?? env.RDK_LOGIN_PASSWORD_SELECTOR ?? DEFAULT_SELECTORS.password,
    submit: opts.submitSelector ?? env.RDK_LOGIN_SUBMIT_SELECTOR ?? DEFAULT_SELECTORS.submit,
  };
  const idp = opts.idpLink ?? env.RDK_LOGIN_IDP;
  const stateFile = opts.stateFile ?? env.RDK_AUTH_STATE ?? DEFAULT_STATE_FILE;
  const timeout = opts.timeoutMs ?? 30000;

  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch({ headless: opts.headless ?? true });
  try {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1920, height: 1080 } });
    const page = await ctx.newPage();
    page.setDefaultTimeout(timeout);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    if (idp) await page.getByText(idp, { exact: true }).first().click();
    const pw = page.locator(sel.password).first();
    await pw.waitFor({ state: "visible" });
    await page.locator(sel.user).first().fill(user);
    await pw.fill(secret);
    await page.locator(sel.submit).first().click();
    // Success means the password field is gone (redirected away from the login form).
    try {
      await page.locator(sel.password).first().waitFor({ state: "detached", timeout });
    } catch {
      throw new Error("login: still on the login form after submit (wrong credentials or selectors)");
    }
    await page.waitForLoadState("load").catch(() => undefined);
    mkdirSync(dirname(stateFile), { recursive: true });
    await ctx.storageState({ path: stateFile });
    chmodSync(stateFile, 0o600);
  } finally {
    await browser.close();
  }
}
