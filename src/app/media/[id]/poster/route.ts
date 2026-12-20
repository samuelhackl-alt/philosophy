import { servePlayback } from "@/server/media/playback";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

/** Das Standbild eines Videos (JPEG). Gleiche Zugriffsregeln wie die Aufnahme selbst. */
export async function GET(request: Request, { params }: RouteContext): Promise<Response> {
  return servePlayback(request, (await params).id, "poster");
}

export async function HEAD(request: Request, { params }: RouteContext): Promise<Response> {
  return servePlayback(request, (await params).id, "poster");
}
