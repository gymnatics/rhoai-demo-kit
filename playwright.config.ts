import { defineConfig } from "@playwright/test";

// Used only for the kit's own recorder test. Demo repos have their own config.
export default defineConfig({
  testDir: "tests",
  testMatch: /recorder\.spec\.ts/,
  workers: 1,
  reporter: "list",
});
