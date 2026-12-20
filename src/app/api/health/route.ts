import { sql } from "drizzle-orm";

import { db } from "@/db";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

/** Lebenszeichen für Überwachung und Container: prüft nur, ob die Datenbank antwortet. Keine Einzelheiten. */
export async function GET(): Promise<Response> {
  try {
    db.get(sql`SELECT 1`);
    return Response.json({ ok: true }, { headers });
  } catch (error) {
    console.error("Lebenszeichen: Datenbank antwortet nicht", error);
    return Response.json({ ok: false }, { status: 503, headers });
  }
}
