import path from "node:path";

import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      // `server-only` wirft außerhalb von Next.js; in Tests ist es ein leeres Modul.
      "server-only": path.resolve(import.meta.dirname, "tests/helpers/empty.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/unit/**/*.test.ts"],
    setupFiles: ["tests/helpers/setup.ts"],
    // Jede Testdatei bekommt einen eigenen Prozess und damit eine eigene, leere Datenbank.
    pool: "forks",
    isolate: true,
  },
});
