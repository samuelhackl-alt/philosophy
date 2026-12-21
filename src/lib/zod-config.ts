import { z } from "zod";

/**
 * Im Browser verbietet unsere Content-Security-Policy `eval`. zod probiert beim Anlegen eines
 * Objekt-Schemas einmal aus, ob es Prüfungen zur Laufzeit übersetzen darf. Der Versuch scheitert
 * dort folgenlos, wird aber als Verstoß gegen die Richtlinie gemeldet. `jitless` überspringt ihn.
 * Auf dem Server bleibt die schnellere, übersetzte Prüfung an.
 *
 * Jedes Modul unter `src/lib`, das Schemas anlegt und auch im Browser läuft, importiert diese
 * Datei (nur für die Wirkung): `import "@/lib/zod-config";`
 */
if (typeof window !== "undefined") z.config({ jitless: true });
