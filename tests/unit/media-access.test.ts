import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { db, schema } from "@/db";
import { findPlayableMedia } from "@/server/media/access";
import { getOwnMedia } from "@/server/media/store";
import { createThinkle, deletePost, hidePost, unhidePost } from "@/server/posts/mutations";
import { getPost } from "@/server/posts/queries";

import { makeMedia, makeUser } from "../helpers/factories";

type Person = { id: string; isAdmin: boolean };
let helene: Person, tariq: Person, admin: Person;

beforeAll(() => {
  helene = makeUser("helene");
  tariq = makeUser("tariq");
  admin = makeUser("leitung", { role: "admin" });
});

const ref = (person: Person) => ({ id: person.id, isAdmin: person.isAdmin });

function share(owner: Person, mediaId: string): string {
  const result = createThinkle({ authorId: owner.id, kind: "audio", body: "Über das Zögern", mediaId });
  if (!result.ok) throw new Error(result.error);
  return result.id;
}

describe("Wer eine Aufnahme abspielen darf", () => {
  it("vor dem Teilen: nur die Person, der sie gehört", () => {
    const id = makeMedia(helene.id);
    expect(findPlayableMedia(id, ref(helene))).toMatchObject({ isPublic: false, media: { id } });
    expect(findPlayableMedia(id, null)).toBeNull();
    expect(findPlayableMedia(id, ref(tariq))).toBeNull();
    // Auch die Moderation sieht keine Aufnahmen, die nie geteilt wurden.
    expect(findPlayableMedia(id, ref(admin))).toBeNull();
    expect(getOwnMedia(id, helene.id)?.id).toBe(id);
    expect(getOwnMedia(id, tariq.id)).toBeNull();
  });

  it("nach dem Teilen: alle", () => {
    const id = makeMedia(helene.id);
    share(helene, id);
    expect(findPlayableMedia(id, null)).toMatchObject({ isPublic: true });
    expect(findPlayableMedia(id, ref(tariq))).toMatchObject({ isPublic: true });
    expect(findPlayableMedia(id, ref(helene))).toMatchObject({ isPublic: true });
  });

  it("ausgeblendet: nur noch die Besitzerin und die Moderation", () => {
    const id = makeMedia(helene.id);
    const postId = share(helene, id);
    expect(hidePost(postId, "Verstoß gegen die Richtlinien")).toMatchObject({ ok: true });
    expect(findPlayableMedia(id, null)).toBeNull();
    expect(findPlayableMedia(id, ref(tariq))).toBeNull();
    expect(findPlayableMedia(id, ref(helene))).toMatchObject({ isPublic: false });
    expect(findPlayableMedia(id, ref(admin))).toMatchObject({ isPublic: false });
    expect(unhidePost(postId)).toMatchObject({ ok: true });
    expect(findPlayableMedia(id, null)).toMatchObject({ isPublic: true });
  });

  it("gesperrtes Konto: nicht mehr öffentlich", () => {
    const blocked = makeUser("gesperrt");
    const id = makeMedia(blocked.id);
    share(blocked, id);
    expect(findPlayableMedia(id, null)).toMatchObject({ isPublic: true });
    db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, blocked.id)).run();
    expect(findPlayableMedia(id, null)).toBeNull();
    expect(findPlayableMedia(id, ref(tariq))).toBeNull();
    expect(findPlayableMedia(id, ref(admin))).toMatchObject({ isPublic: false });
  });

  it("nur fertige Aufnahmen, nur gültige Kennungen", () => {
    const id = makeMedia(helene.id);
    for (const status of ["uploaded", "processing", "failed"] as const) {
      db.update(schema.media).set({ status }).where(eq(schema.media.id, id)).run();
      expect(findPlayableMedia(id, ref(helene))).toBeNull();
    }
    expect(findPlayableMedia("gibtesnicht1234", null)).toBeNull();
    expect(findPlayableMedia("../../etc/passwd", ref(admin))).toBeNull();
    expect(findPlayableMedia("", null)).toBeNull();
  });

  it("nach dem Löschen des Beitrags ist auch die Aufnahme weg", async () => {
    const id = makeMedia(helene.id);
    const postId = share(helene, id);
    expect(await deletePost(postId, ref(helene))).toMatchObject({ ok: true });
    expect(findPlayableMedia(id, ref(helene))).toBeNull();
    expect(findPlayableMedia(id, null)).toBeNull();
  });
});

describe("Aufnahme im Beitrag", () => {
  it("kommt als MediaView mit Stand, Dauer und Wellenform an", () => {
    const id = makeMedia(helene.id);
    db.update(schema.media).set({ peaks: [0.1, 0.5, 1], posterKey: null }).where(eq(schema.media.id, id)).run();
    const postId = share(helene, id);
    const post = getPost(postId, null);
    expect(post?.media).toEqual({ id, kind: "audio", durationMs: 42_000, width: null, height: null, peaks: [0.1, 0.5, 1], hasPoster: false, status: "ready" });
  });
});
