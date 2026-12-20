import { defineConfig } from "drizzle-kit";

// `npm run db:generate` vergleicht src/db/schema.ts mit drizzle/meta und schreibt eine neue
// Migration. Es wird dabei keine Datenbank geöffnet.
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
