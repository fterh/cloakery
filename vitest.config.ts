import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: [
      "src/backend/src/**/*.test.ts",
      "src/frontend/src/**/*.test.{ts,tsx}",
    ],
    setupFiles: ["src/frontend/src/testSetup.ts"],
    env: {
      TABLE_NAME: "test-table",
      DATABASE_URL: "postgres://user:pass@localhost:5432/db",
      RP_ID: process.env.RP_ID,
      RP_NAME: process.env.RP_NAME,
      JWT_SECRET: "test-secret",
      EMAIL_DOMAIN: "cloakery.io",
      INBOUND_BUCKET: "test-inbound-bucket",
      INBOUND_PREFIX: "inbound/",
    },
  },
});
