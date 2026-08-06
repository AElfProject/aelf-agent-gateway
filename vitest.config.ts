import { defineConfig } from "vitest/config";

export const coverageIncludes = ["src/**/*.ts", "provider-worker/**/*.ts", "scripts/**/*.ts"];

export const coverageExcludes = [
  "coverage/**",
  "dist/**",
  "kitty-specs/**",
  "provider-skills/**",
  "scripts/provider-skill-entrypoints/**"
];

export const coverageThresholds = {
  statements: 85,
  functions: 85,
  branches: 80,
  lines: 85,
  "src/services/dispatch-service.ts": {
    lines: 95,
    branches: 90
  },
  "src/plugins/auth.ts": {
    lines: 95,
    branches: 90
  },
  "src/domain/secret-redaction.ts": {
    lines: 95,
    branches: 90
  },
  "scripts/live-acceptance.ts": {
    lines: 95,
    branches: 90
  },
  "scripts/publish-live-evidence.ts": {
    lines: 95,
    branches: 90
  },
  "src/domain/live-acceptance.ts": {
    lines: 95,
    branches: 90
  }
};

export const vitestConfig = defineConfig({
  test: {
    environment: "node",
    globals: true,
    include: ["tests/**/*.test.ts"],
    restoreMocks: true,
    testTimeout: 10_000,
    env: {
      GATEWAY_ADMIN_NYX_USER_IDS: [
        "nyx_admin",
        "nyx_contract_admin",
        "nyx_metrics_admin",
        "nyx_operator_admin",
        "nyx_portfolio_admin",
        "user_admin"
      ].join(",")
    },
    coverage: {
      provider: "v8",
      include: coverageIncludes,
      exclude: coverageExcludes,
      reporter: ["text", "json-summary"],
      thresholds: coverageThresholds
    }
  }
});

export default vitestConfig;
