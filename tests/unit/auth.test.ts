import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { db, schema } from "@/db";
import { registerSchema, usernameFromName } from "@/lib/validation/auth";
import {
  authenticate,
  changePassword,
  deleteAccount,
  isUsernameAvailable,
  registerAccount,
  requestPasswordReset,
  resetPassword,
  suggestUsername,
  verifyEmail,
} from "@/server/auth/accounts";
import { hashPassword, needsRehash, verifyPassword } from "@/server/auth/password";
import { consumeAuthToken, createAuthToken, peekAuthToken } from "@/server/auth/tokens";
import { firstLinkIn, lastMailFor } from "@/server/mail";
import { rateLimit } from "@/server/rate-limit";
import { safeNextPath } from "@/server/request";

const ORIGIN = "http://localhost:3000";
const person = { displayName: "Jana Lindqvist", username: "jana", email: "jana@example.org", password: "ein-langes-passwort" };

function secretFromLastMail(email: string): string {
  const link = firstLinkIn(lastMailFor(email)!.text)!;
  return link.split("/").pop()!;
}

describe("Passwörter", () => {
  it("hasht mit Salz und prüft richtig", async () => {
    const first = await hashPassword("korrekt-pferd-batterie");
    const second = await hashPassword("korrekt-pferd-batterie");
    expect(first).not.toBe(second);
    expect(first.startsWith("scrypt$")).toBe(true);
    expect(await verifyPassword(first, "korrekt-pferd-batterie")).toBe(true);
    expect(await verifyPassword(first, "korrekt-pferd-batteriE")).toBe(false);
    expect(await verifyPassword("!", "egal")).toBe(false);
    expect(needsRehash(first)).toBe(false);
    expect(needsRehash("scrypt$1024$8$1$c2FsdA$aGFzaA")).toBe(true);
  });
});

describe("Registrierung und Anmeldung", () => {
  it("prüft die Eingaben", () => {
    const ok = registerSchema.safeParse({ ...person, consent: "on" });
    expect(ok.success).toBe(true);
    expect(registerSchema.safeParse({ ...person, consent: undefined }).success).toBe(false);
    expect(registerSchema.safeParse({ ...person, consent: "on", password: "kurz" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...person, consent: "on", password: "1234567890" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...person, consent: "on", password: "jana@example.org" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...person, consent: "on", username: "Admin" }).success).toBe(false);
    expect(registerSchema.safeParse({ ...person, consent: "on", username: "mit leer" }).success).toBe(false);
    expect(usernameFromName("Jörg Weiß")).toBe("joerg_weiss");
  });

  it("legt ein Konto an und meldet an", async () => {
    const created = await registerAccount(person, ORIGIN);
    expect(created.ok).toBe(true);
    expect(isUsernameAvailable("jana")).toBe(false);
    expect(suggestUsername("Jana")).toBe("jana2");

    const again = await registerAccount({ ...person, username: "andere" }, ORIGIN);
    expect(again).toMatchObject({ ok: false, field: "email" });
    const sameName = await registerAccount({ ...person, email: "zweite@example.org" }, ORIGIN);
    expect(sameName).toMatchObject({ ok: false, field: "username" });

    expect(await authenticate("jana@example.org", person.password)).toMatchObject({ ok: true });
    expect(await authenticate("@Jana", person.password)).toMatchObject({ ok: true });
    expect(await authenticate("jana", "falsches-passwort")).toEqual({ ok: false, reason: "invalid" });
    expect(await authenticate("niemand@example.org", person.password)).toEqual({ ok: false, reason: "invalid" });
  });

  it("bestätigt die E-Mail-Adresse nur einmal", async () => {
    const secret = secretFromLastMail("jana@example.org");
    expect(verifyEmail(secret)).toBe(true);
    expect(verifyEmail(secret)).toBe(false);
    const user = db.select().from(schema.users).where(eq(schema.users.email, "jana@example.org")).get()!;
    expect(user.emailVerifiedAt).not.toBeNull();
    expect(user.role).toBe("member");
  });

  it("gibt Moderationsrechte erst nach bestätigter Adresse", async () => {
    await registerAccount({ displayName: "Chefin", username: "chefin", email: "chefin@example.org", password: "noch-ein-langes-passwort" }, ORIGIN);
    const before = db.select().from(schema.users).where(eq(schema.users.username, "chefin")).get()!;
    expect(before.role).toBe("member");
    expect(verifyEmail(secretFromLastMail("chefin@example.org"))).toBe(true);
    const after = db.select().from(schema.users).where(eq(schema.users.username, "chefin")).get()!;
    expect(after.role).toBe("admin");
  });

  it("setzt das Passwort über einen einmaligen Link zurück", async () => {
    await requestPasswordReset("niemand@example.org", ORIGIN);
    expect(lastMailFor("niemand@example.org")).toBeUndefined();

    await requestPasswordReset("jana@example.org", ORIGIN);
    const secret = secretFromLastMail("jana@example.org");
    expect(peekAuthToken(secret, "reset_password")).not.toBeNull();
    expect(await resetPassword(secret, "ein-ganz-neues-passwort")).toMatchObject({ ok: true });
    expect(await resetPassword(secret, "noch-ein-anderes-passwort")).toEqual({ ok: false });
    expect(await authenticate("jana", person.password)).toEqual({ ok: false, reason: "invalid" });
    expect(await authenticate("jana", "ein-ganz-neues-passwort")).toMatchObject({ ok: true });
  });

  it("ändert das Passwort nur mit dem aktuellen", async () => {
    const user = db.select().from(schema.users).where(eq(schema.users.username, "jana")).get()!;
    expect(await changePassword(user.id, "keine", "falsch", "drittes-langes-passwort")).toBe(false);
    expect(await changePassword(user.id, "keine", "ein-ganz-neues-passwort", "drittes-langes-passwort")).toBe(true);
    expect(await authenticate("jana", "drittes-langes-passwort")).toMatchObject({ ok: true });
  });

  it("sperrt gesperrte Konten aus und löscht Konten vollständig", async () => {
    const user = db.select().from(schema.users).where(eq(schema.users.username, "jana")).get()!;
    db.update(schema.users).set({ status: "suspended" }).where(eq(schema.users.id, user.id)).run();
    expect(await authenticate("jana", "drittes-langes-passwort")).toEqual({ ok: false, reason: "suspended" });
    await deleteAccount(user.id);
    expect(db.select().from(schema.users).where(eq(schema.users.id, user.id)).get()).toBeUndefined();
    expect(isUsernameAvailable("jana")).toBe(true);
  });
});

describe("Einmal-Links", () => {
  it("laufen ab und werden durch neuere ersetzt", async () => {
    await registerAccount({ displayName: "Emil Varga", username: "emil", email: "emil@example.org", password: "ein-langes-passwort" }, ORIGIN);
    const user = db.select().from(schema.users).where(eq(schema.users.username, "emil")).get()!;
    const first = createAuthToken(user.id, "reset_password");
    const second = createAuthToken(user.id, "reset_password");
    expect(consumeAuthToken(first, "reset_password")).toBeNull();
    expect(consumeAuthToken(second, "verify_email")).toBeNull();
    db.update(schema.authTokens).set({ expiresAt: Date.now() - 1 }).where(eq(schema.authTokens.userId, user.id)).run();
    expect(consumeAuthToken(second, "reset_password")).toBeNull();
  });
});

describe("Schutzfunktionen", () => {
  it("begrenzt Versuche pro Zeitfenster", () => {
    const now = 1_000_000;
    expect(rateLimit("t:a", 2, 1000, now).ok).toBe(true);
    expect(rateLimit("t:a", 2, 1000, now + 1).ok).toBe(true);
    expect(rateLimit("t:a", 2, 1000, now + 2)).toEqual({ ok: false, retryAfterSeconds: 1 });
    expect(rateLimit("t:b", 2, 1000, now + 2).ok).toBe(true);
    expect(rateLimit("t:a", 2, 1000, now + 1001).ok).toBe(true);
  });

  it("leitet nur auf eigene Pfade weiter", () => {
    expect(safeNextPath("/bibliothek?x=1")).toBe("/bibliothek?x=1");
    expect(safeNextPath("//boese.example")).toBe("/");
    expect(safeNextPath("https://boese.example/")).toBe("/");
    expect(safeNextPath("/\\boese.example")).toBe("/");
    expect(safeNextPath(undefined, "/start")).toBe("/start");
  });
});
