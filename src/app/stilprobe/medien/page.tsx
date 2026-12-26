import { desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AudioPlayer } from "@/components/media/audio-player";
import { VideoPlayer } from "@/components/media/video-player";
import { Page } from "@/components/shell/page";
import { LoginPrompt } from "@/components/ui/login-prompt";
import { db, schema } from "@/db";
import { formatDateTime } from "@/lib/format";
import { toMediaView } from "@/lib/media/api";
import { getViewer } from "@/server/auth/viewer";
import { toMediaStatus } from "@/server/media/store";

import { MediaProbe } from "./media-probe";

/** Im Betrieb gibt es diese Adresse nicht: dann trägt sie auch den Titel der Seite „Nicht gefunden“. */
export function generateMetadata(): Metadata {
  if (process.env.NODE_ENV === "production") return { title: "Nicht gefunden", robots: { index: false, follow: false } };
  return { title: "Stilprobe Aufnahmen", robots: { index: false } };
}

/**
 * Probe der Aufnahme-Bausteine: Audio und Video aufnehmen, hochladen, vorbereiten, abspielen.
 * Gehört zur Entwicklung; im Betrieb gibt es diese Adresse nicht.
 */
export default async function StilprobeMedien() {
  if (process.env.NODE_ENV === "production") notFound();

  const viewer = await getViewer();
  const recordings = viewer
    ? db
        .select()
        .from(schema.media)
        .where(eq(schema.media.ownerId, viewer.id))
        .orderBy(desc(schema.media.createdAt))
        .limit(8)
        .all()
        .filter((row) => row.status === "ready")
    : [];

  return (
    <Page
      title="Stilprobe Aufnahmen"
      lead="Audio und Video aufnehmen, hochladen, vorbereiten und abspielen – die Bausteine für den Composer und den Strom."
      back={{ href: "/stilprobe", label: "Stilprobe" }}
    >
      {viewer ? (
        <div className="mprobe">
          <MediaProbe />

          <section className="mprobe__block" aria-labelledby="mprobe-fertig">
            <h2 id="mprobe-fertig">Deine letzten Aufnahmen</h2>
            {recordings.length === 0 ? (
              <p className="sp__note">Noch keine fertige Aufnahme. Nimm oben eine auf und lade die Seite neu.</p>
            ) : (
              <ul className="mprobe__list">
                {recordings.map((row) => {
                  const view = toMediaView(toMediaStatus(row));
                  const caption = `${row.kind === "audio" ? "Audio" : "Video"} vom ${formatDateTime(row.createdAt)}`;
                  return (
                    <li key={row.id} className="mprobe__item" data-media-id={row.id} data-kind={row.kind}>
                      <p className="mprobe__caption">{caption}</p>
                      {row.kind === "audio" ? <AudioPlayer media={view} description={caption} /> : <VideoPlayer media={view} description={caption} />}
                      {row.kind === "audio" ? <AudioPlayer media={view} description={caption} compact /> : <VideoPlayer media={view} description={caption} compact />}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      ) : (
        <LoginPrompt next="/stilprobe/medien" title="Zum Aufnehmen anmelden" text="Aufnahmen gehören immer zu einem Konto. Melde dich an, um die Bausteine auszuprobieren." />
      )}
    </Page>
  );
}
