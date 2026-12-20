import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// Eigener, leerer Datenordner pro Testdatei – die echte Datenbank wird nie berührt.
process.env.DATA_DIR = mkdtempSync(path.join(tmpdir(), "thinkle-test-"));
process.env.ADMIN_EMAILS = "chefin@example.org";
delete process.env.SMTP_URL;
delete process.env.APP_ORIGIN;
