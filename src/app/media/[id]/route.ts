import { servePlayback } from "@/server/media/playback";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Die abspielbare Datei einer Aufnahme (M4A bzw. MP4) mit Bereichsanfragen. Wer sie sehen darf,
 * steht in src/server/media/access.ts; alles andere ist 404.
 */
export async function GET(request: Request, { params }: RouteContext): Promise<Response> {
  return servePlayback(request, (await params).id, "file");
}

export async function HEAD(request: Request, { params }: RouteContext): Promise<Response> {
  return servePlayback(request, (await params).id, "file");
}
