import { randomBytes, scryptSync } from "node:crypto";

import { eq } from "drizzle-orm";
import { ResponseCookies } from "next/dist/compiled/@edge-runtime/cookies";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { loginAction, requestPasswordResetAction, resendVerificationAction, verifyEmailAction } from "@/app/_actions/auth";
import { site } from "@/config/site";
import { db, schema } from "@/db";
import { initialFormState } from "@/lib/form-state";
import { newId, newSecret } from "@/lib/ids";
import { displayNameSchema, registerSchema, soundsOfficial, usernameFromName, usernameSchema } from "@/lib/validation/auth";
import {
  authenticate,
  changePassword,
  deleteAccount,
  isUsernameAvailable,
  registerAccount,
  requestPasswordReset,
  resetPassword,
  sendVerificationMail,
  signIn,
  suggestUsername,
  verifyEmail,
} from "@/server/auth/accounts";
import { hashPassword, needsRehash, verifyPassword } from "@/server/auth/password";
import { SESSION_TTL_MS, hashSecret, listSessions } from "@/server/auth/session";
import { consumeAuthToken, createAuthToken, peekAuthToken } from "@/server/auth/tokens";
import { firstLinkIn, lastMailFor, mailCanBeSent, sendMail } from "@/server/mail";
import { RATE, clearRateLimit, rateLimit, refundRateLimit, resetAllRateLimits } from "@/server/rate-limit";
import { appOrigin, mailOrigin, safeNextPath } from "@/server/request";

import { config as proxyConfig, proxy } from "@/proxy";

import { makeUser } from "../helpers/factories";

/**
 * Die Anfrage, wie sie Next.js den Actions und Fachfunktionen zeigt: Cookies und Kopfzeilen.
 * Jeder Test, der sie braucht, füllt sie selbst (siehe `fakeRequest`).
 */
type CookieJar = {
  get(name: string): { name: string; value: string } | undefined;
  set(name: string, value: string, options?: Record<string, unknown>): void;
  delete(name: string): void;
};
const request = vi.hoisted(() => ({ cookies: undefined as unknown, headers: new Headers() }));
vi.mock("next/headers", () => ({ cookies: async () => request.cookies, headers: async () => request.headers }));

/**
 * `after()` von Next.js: Arbeit, die erst läuft, wenn die Antwort hinaus ist. Im Test bleibt sie
 * liegen, bis `runAfterResponse()` sie ausführt – so lässt sich prüfen, was vor der Antwort geschieht.
 */
const afterResponse = vi.hoisted(() => ({ work: [] as Array<() => unknown> }));
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (work: () => unknown) => void afterResponse.work.push(work),
}));
async function runAfterResponse(): Promise<void> {
  for (const work of afterResponse.work.splice(0)) await work();
}

/** Ein Mailserver zum Schein: hält fest, wie er eingerichtet wurde, und antwortet, wie der Test es will. */
const smtp = vi.hoisted(() => ({ options: undefined as unknown, messages: [] as unknown[], deliver: (): Promise<unknown> => Promise.resolve({}) }));
vi.mock("nodemailer", () => ({
  createTransport: (options: unknown) => {
    smtp.options = options;
    return {
      sendMail: (message: unknown) => {
        smtp.messages.push(message);
        return smtp.deliver();
      },
    };
  },
}));

const ORIGIN = "http://localhost:3000";
const person = { displayName: "Jana Lindqvist", username: "jana", email: "jana@example.org", password: "ein-langes-passwort" };

function secretFromLastMail(email: string): string {
  const link = firstLinkIn(lastMailFor(email)!.text)!;
  return link.split("/").pop()!;
}

function userByName(username: string) {
  return db.select().from(schema.users).where(eq(schema.users.username, username)).get()!;
}

/** Legt eine Sitzung direkt in der Datenbank an und gibt Kennung und Cookie-Wert zurück. */
function makeSession(userId: string, overrides: Partial<typeof schema.sessions.$inferInsert> = {}) {
  const secret = newSecret();
  const now = Date.now();
  const id = newId();
  db.insert(schema.sessions)
    .values({ id, tokenHash: hashSecret(secret), userId, userAgent: "test", createdAt: now, lastUsedAt: now, expiresAt: now + SESSION_TTL_MS, ...overrides })
    .run();
  return { id, secret };
}
function sessionIds(userId: string): string[] {
  return db.select({ id: schema.sessions.id }).from(schema.sessions).where(eq(schema.sessions.userId, userId)).all().map((row) => row.id);
}

/**
 * Ein Passwort-Hash mit kleinen Parametern: die Prüfung dauert Millisekunden statt einer Fünftelsekunde.
 * Nur für Tests, die viele Anmeldeversuche brauchen.
 */
function quickHash(password: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(password.normalize("NFKC"), salt, 32, { N: 1024, r: 8, p: 1 });
  return ["scrypt", 1024, 8, 1, salt.toString("base64url"), key.toString("base64url")].join("$");
}

/** Stellt eine Anfrage nach: Kopfzeilen und ein Cookie-Behälter, optional mit der Sitzung eines Kontos. */
function fakeRequest(options: { client?: string; host?: string; forwardedHost?: string; sessionSecret?: string; cookieName?: string } = {}) {
  const values = new Map<string, string>();
  if (options.sessionSecret) values.set(options.cookieName ?? "sid", options.sessionSecret);
  const written: { name: string; value: string; options?: Record<string, unknown> }[] = [];
  const jar: CookieJar = {
    get: (name) => (values.has(name) ? { name, value: values.get(name)! } : undefined),
    set: (name, value, cookieOptions) => {
      values.set(name, value);
      written.push({ name, value, options: cookieOptions });
    },
    delete: (name) => {
      values.delete(name);
      written.push({ name, value: "" });
    },
  };
  request.cookies = jar;
  request.headers = new Headers({
    host: options.host ?? "localhost:3000",
    ...(options.forwardedHost ? { "x-forwarded-host": options.forwardedHost } : {}),
    ...(options.client ? { "x-forwarded-for": options.client } : {}),
  });
  return { written };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

/**
 * Lädt die Module neu, als liefe der Server mit diesen Einstellungen (z. B. im Betrieb mit
 * NODE_ENV=production). Die Datenbank bleibt dieselbe; innerhalb von `run` müssen die Module
 * frisch importiert werden (`await import(…)`), sonst gelten die Einstellungen der Testdatei.
 */
async function withEnv<T>(vars: Record<string, string | undefined>, run: () => Promise<T>): Promise<T> {
  const globals = globalThis as { __thinkleMail?: unknown };
  vi.resetModules();
  delete globals.__thinkleMail;
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
  try {
    return await run();
  } finally {
    vi.unstubAllEnvs();
    vi.resetModules();
    delete globals.__thinkleMail;
  }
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

  it("reinigt den Anzeigenamen: keine unsichtbaren Zeichen, keine umgedrehte Schrift", () => {
    const parse = (name: string) => {
      const result = displayNameSchema.safeParse(name);
      return result.success ? result.data : null;
    };
    expect(parse("  Jana   Lindqvist ")).toBe("Jana Lindqvist");
    // U+202E dreht die Anzeige um: aus „nitsuA adA“ würde „Ada Austin“. Das Zeichen fällt weg.
    expect(parse("\u202enitsuA adA")).toBe("nitsuA adA");
    expect(parse("Ada\u200b \u2066Austin\u2069\u200d")).toBe("Ada Austin");
    expect(parse(`Z${"\u0335".repeat(40)}oe`)).toBe(`Z${"\u0335".repeat(6)}oe`);
    // Nur Unsichtbares oder nur Satzzeichen ist kein Name.
    for (const name of ["\u3164\u3164", "\u200b\u200b\u200b", "\u2060\u2060", "\u2800\u2800", "\u00ad\u00ad", "\u2028\u2028", "\u202e\u202c", "A\u3164", "--", "\u{1F642}\u{1F642}", "<b>Jana</b>"]) {
      expect(parse(name), JSON.stringify(name)).toBeNull();
    }
    // Namen in anderen Schriften, auch von rechts nach links, gehen durch.
    for (const name of ["مريم الخطيب", "דוד לוי", "李 娜", "Zoë Müller-Lüdenscheidt", "Nguyễn Thị Minh", "Ana \u{1F33B}", "R2 D2", "Jean-Luc d’Arc"]) {
      expect(parse(name), name).toBe(name);
    }
    expect(displayNameSchema.safeParse("x".repeat(51)).success).toBe(false);
    // Die Länge wird geprüft, bevor gereinigt wird.
    const started = performance.now();
    expect(displayNameSchema.safeParse(`A${" ".repeat(1_000_000)}B`).success).toBe(false);
    expect(performance.now() - started).toBeLessThan(300);
  });

  it("vergibt keine Namen, die nach der Plattform klingen", () => {
    // Der Name der Plattform kommt aus site.name – so gilt der Test auch nach dem Umbenennen.
    for (const name of [
      `${site.name} Moderation`, "Moderation", "moderator", "Die Moderatorin", "Admin", "Administrator", site.name, `${site.name.toUpperCase()}-Team`, "KI-Agent", "KI Agent",
      "Ki‑Agent Rückfrage", "Ｍｏｄｅｒａｔｉｏｎ", "Mod-eration", "Mod\u200beration", "Anna (Admin)", `${site.name.toLowerCase()}.de`, `Team ${site.name}`, "Modératíon",
    ]) {
      expect(soundsOfficial(name), name).toBe(true);
      expect(displayNameSchema.safeParse(name).success, name).toBe(false);
    }
    // Echte Namen bleiben möglich – die Liste ist bewusst kurz.
    for (const name of ["Konrad Minkowski", "Niki Agentur", "Vlad Minsk", "Modesta Ration", "Ada Min", "Thea Winkler", "Kira Gentner", "Team Blau", "Jana Lindqvist", "Agentin 7", "Ad Minkowski", "Jörg Weiß", "Zoë Müller-Lüdenscheidt"]) {
      expect(soundsOfficial(name), name).toBe(false);
      expect(displayNameSchema.safeParse(name).success, name).toBe(true);
    }
  });

  it("vergibt keine Benutzernamen ohne Buchstaben oder mit offiziellem Anfang", () => {
    // so stünde der Name der Plattform in einem Benutzernamen: „Thinkle“ → „thinkle“, „Denk Werk Köpfe“ → „denk_werk_koepfe“
    const platform = usernameFromName(site.name);
    for (const name of ["___", "____", "admin", "admin_", "admin2", "ad_min", "moderation1", "moderator_x", platform, `${platform}_`, `${platform}_fan`, "ki_agent", "kiagent7", "du"]) {
      expect(usernameSchema.safeParse(name).success, name).toBe(false);
    }
    for (const name of ["jana", "j_1", "dustin", "kim", "kira_agentin", "teamgeist", "nadmin", "der_moderator", "7_7", "a__"]) {
      expect(usernameSchema.safeParse(name).success, name).toBe(true);
    }
    // Über Unterstriche hinweg buchstabiert, allein oder mit Ziffern dahinter, bleibt es gesperrt …
    for (const name of ["a_d_m_i_n", "ad_min_team", "ad_min1", "_admin", "admin_istrator", "administrator", "mod_erator", "moderat_or_7", "ki_agent_2", "k_i_agent"]) {
      expect(usernameSchema.safeParse(name).success, name).toBe(false);
    }
    // … echte Namen, die nur zusammengeschoben so beginnen, sind frei – und der Vorschlag beim Registrieren nennt sie.
    for (const [displayName, username] of [["Admi Nguyen", "admi_nguyen"], ["Ad Minh", "ad_minh"], ["Thin Kleber", "thin_kleber"], ["Moderato Rossi", "moderato_rossi"], ["Ki Agenturow", "ki_agenturow"]] as const) {
      expect(usernameFromName(displayName)).toBe(username);
      expect(usernameSchema.safeParse(username).success, username).toBe(true);
      expect(suggestUsername(displayName), displayName).toBe(username);
    }
    expect(isUsernameAvailable("admin_")).toBe(false);
    expect(suggestUsername("Admin")).toBe("");
    expect(registerSchema.safeParse({ ...person, consent: "on", displayName: `${site.name} Moderation`, username: "admin_" }).success).toBe(false);
  });

  it("leitet die gesperrten Namen und Passwörter aus dem Namen der Plattform ab (site.name)", async () => {
    // So, wie die Plattform heute heißt …
    const today = usernameFromName(site.name);
    const { passwordSchema } = await import("@/lib/validation/auth");
    expect(usernameSchema.safeParse(today).success).toBe(false);
    expect(passwordSchema.safeParse(`${today}12345`).success).toBe(false);
    expect(passwordSchema.safeParse(`${site.name}12345`).success).toBe(false);
    expect(passwordSchema.safeParse(`${site.name.toLowerCase()} 123456`).success).toBe(false);
    // ein Passwort, das den Namen nur enthält, bleibt möglich
    expect(passwordSchema.safeParse(`${today}-und-ein-ganzer-satz`).success).toBe(true);

    // „Der alte Name ist wieder frei“ lässt sich nur prüfen, solange die Plattform nicht selbst heißt wie die Namen unten.
    const oldNameIsAnother = !today.replace(/_/g, "").startsWith("denkwerk");
    /** Lädt die Prüfregeln so, als hieße die Plattform `name` – geändert an genau einer Stelle. */
    const renamedTo = async (name: string) => {
      vi.resetModules();
      vi.doMock("@/config/site", async (original) => {
        const actual = await original<typeof import("@/config/site")>();
        return { ...actual, site: { ...actual.site, name } };
      });
      return import("@/lib/validation/auth");
    };
    try {
      // … nach einem Umbenennen ziehen die Listen mit, der alte Name ist frei.
      const renamed = await renamedTo("Denk-Werk");
      expect(renamed.usernameSchema.safeParse("denkwerk").success).toBe(false);
      expect(renamed.usernameSchema.safeParse("denkwerk_team").success).toBe(false);
      expect(renamed.passwordSchema.safeParse("denkwerk12345").success).toBe(false);
      expect(renamed.passwordSchema.safeParse("Denkwerk12345").success).toBe(false);
      expect(renamed.displayNameSchema.safeParse("Denk-Werk Moderation").success).toBe(false);
      if (oldNameIsAnother) {
        expect(renamed.usernameSchema.safeParse(`${today}_fan`).success).toBe(true);
        expect(renamed.passwordSchema.safeParse(`${today}12345`).success).toBe(true);
        expect(renamed.displayNameSchema.safeParse(site.name).success).toBe(true);
      }

      // Ein Name aus drei Wörtern mit Umlaut: gesperrt in jeder Schreibweise – zusammen, getrennt, umschrieben, ohne Punkte.
      const words = await renamedTo("Denk Werk Köpfe");
      for (const name of ["Denk Werk Köpfe", "Denk Werk Köpfe Team", "Denk Werk Köpfe Support", "Team Denk Werk Köpfe", "DenkWerkKöpfe", "Denk-Werk-Köpfe Team", "DENK WERK KÖPFE", "Denk Werk Koepfe", "Denk Werk Kopfe", "Dénk Wérk Köpfe", "denk werk köpfe.de"]) {
        expect(words.soundsOfficial(name), name).toBe(true);
        expect(words.displayNameSchema.safeParse(name).success, name).toBe(false);
      }
      for (const name of ["denkwerkkoepfe", "denk_werk_koepfe", "denkwerkkopfe", "denkwerkkoepfe_team", "denk_werk_kopfe_1"]) {
        expect(words.usernameSchema.safeParse(name).success, name).toBe(false);
      }
      for (const password of ["denk werk köpfe12345", "denkwerkköpfe12345", "denkwerkkoepfe12345", "Denk Werk Köpfe 123456", "Denk-Werk-Koepfe", "DENKWERKKOPFE1"]) {
        expect(words.passwordSchema.safeParse(password).success, password).toBe(false);
      }
      // Echte Namen bleiben möglich: einzelne Wörter des Namens und alles, was nur ähnlich anfängt.
      for (const name of ["Werk Köpfe", "Denkmal Werkstatt", "Gedenk Werk Köpfer", "Jana Denk", "Köpfe Werk Denk"]) {
        expect(words.displayNameSchema.safeParse(name).success, name).toBe(true);
      }
      for (const name of ["denker", "werk_koepfe", "denk_werk", "koepfe_denk_werk"]) {
        expect(words.usernameSchema.safeParse(name).success, name).toBe(true);
      }
      expect(words.passwordSchema.safeParse("denk werk köpfe und noch viel mehr").success).toBe(true);
      if (oldNameIsAnother) expect(words.usernameSchema.safeParse(`${today}_fan`).success).toBe(true);
    } finally {
      vi.doUnmock("@/config/site");
      vi.resetModules();
    }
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
    const jana = userByName("jana");
    expect(verifyEmail(secret, { userId: jana.id })).toBe("confirmed");
    expect(verifyEmail(secret, { userId: jana.id })).toBe("invalid");
    const user = db.select().from(schema.users).where(eq(schema.users.email, "jana@example.org")).get()!;
    expect(user.emailVerifiedAt).not.toBeNull();
    expect(user.role).toBe("member");
  });

  it("gibt Moderationsrechte erst nach bestätigter Adresse – und nur aus einer Sitzung genau dieses Kontos", async () => {
    // Jemand registriert sich mit der Adresse der Betreiberin und ist damit sofort angemeldet.
    await registerAccount({ displayName: "Nicht die Chefin", username: "chefin", email: "chefin@example.org", password: "noch-ein-langes-passwort" }, ORIGIN);
    const before = userByName("chefin");
    expect(before.role).toBe("member");
    const stranger = makeSession(before.id);
    const secret = secretFromLastMail("chefin@example.org");

    // Der Link allein bestätigt nichts: weder ohne Sitzung noch aus der Sitzung eines anderen Kontos.
    expect(verifyEmail(secret, null)).toBe("wrong-account");
    expect(verifyEmail(secret, { userId: userByName("jana").id })).toBe("wrong-account");
    expect(userByName("chefin")).toMatchObject({ role: "member", emailVerifiedAt: null });
    // Der Link bleibt dabei gültig.
    expect(peekAuthToken(secret, "verify_email")).toEqual({ userId: before.id });

    // Aus einer Sitzung des Kontos klappt es. Mit den Rechten enden alle anderen Sitzungen des Kontos.
    const own = makeSession(before.id);
    expect(verifyEmail(secret, { userId: before.id, sessionId: own.id })).toBe("confirmed");
    const after = userByName("chefin");
    expect(after.role).toBe("admin");
    expect(after.emailVerifiedAt).not.toBeNull();
    expect(sessionIds(before.id)).toEqual([own.id]);
    expect(sessionIds(before.id)).not.toContain(stranger.id);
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
  it("beantwortet eine Adresse mit kaputter Prozentkodierung mit 400 statt mit einem Serverfehler", async () => {
    for (const path of ["/t/%ff", "/koepfe/%E0%A4%A", "/essay/%E0%A4%A", "/themen/%ff", "/api/media/%ff", "/media/%ff/poster", "/t/%", "/%zz"]) {
      const response = proxy(new NextRequest(`https://thinkle.example${path}`));
      expect(response.status, path).toBe(400);
      expect(response.headers.get("Content-Type")).toBe("text/html; charset=utf-8");
      expect(response.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
      const html = await response.text();
      expect(html).toContain("Diese Adresse gibt es nicht");
      // Im dunklen Modus zeichnet der Browser die Seite dunkel; ihr kleines Stylesheet (44 px Tippfläche am Link) ist
      // das Einzige, was die Policy erlaubt – über einen Zufallswert, der in keiner zweiten Antwort wieder vorkommt.
      expect(html).toContain('<meta name="color-scheme" content="light dark">');
      const nonce = /<style nonce="([A-Za-z0-9+/=]{24})">a\{display:inline-block;min-height:44px;line-height:44px\}<\/style>/.exec(html)?.[1];
      expect(nonce, path).toBeTruthy();
      expect(response.headers.get("Content-Security-Policy")).toBe(`default-src 'none'; style-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
      expect(proxy(new NextRequest(`https://thinkle.example${path}`)).headers.get("Content-Security-Policy")).not.toContain(nonce!);
    }
    // Gültige Adressen laufen weiter: Seiten mit Nonce, Route Handler ohne.
    const page = proxy(new NextRequest("https://thinkle.example/koepfe/J%C3%B6rg"));
    expect(page.status).toBe(200);
    expect(page.headers.get("Content-Security-Policy")).toMatch(/script-src 'self' 'nonce-[^']+'/);
    const handler = proxy(new NextRequest("https://thinkle.example/api/media/abc%20def"));
    expect(handler.status).toBe(200);
    expect(handler.headers.get("Content-Security-Policy")).toBeNull();
    expect(handler.headers.get("x-middleware-next")).toBe("1");

    // Der Matcher schickt jede Adresse mit Prozentzeichen hierher – auch Route Handler –, sonst nur Seiten.
    const sources = proxyConfig.matcher.map((entry) => new RegExp(`^${entry.source}$`));
    const reaches = (path: string) => sources.some((source) => source.test(path));
    expect(reaches("/api/media/%ff")).toBe(true);
    expect(reaches("/media/%ff")).toBe(true);
    expect(reaches("/t/%ff")).toBe(true);
    expect(reaches("/api/media/abc123")).toBe(false);
    expect(reaches("/media/abc123/poster")).toBe(false);
    expect(reaches("/_next/static/chunks/%5Bid%5D.js")).toBe(false);
  });

  it("begrenzt Versuche pro Zeitfenster", () => {
    const now = 1_000_000;
    expect(rateLimit("t:a", 2, 1000, now).ok).toBe(true);
    expect(rateLimit("t:a", 2, 1000, now + 1).ok).toBe(true);
    expect(rateLimit("t:a", 2, 1000, now + 2)).toEqual({ ok: false, retryAfterSeconds: 1 });
    expect(rateLimit("t:b", 2, 1000, now + 2).ok).toBe(true);
    expect(rateLimit("t:a", 2, 1000, now + 1001).ok).toBe(true);
  });

  it("nimmt einen gezählten Versuch zurück", () => {
    const now = 2_000_000;
    expect(rateLimit("t:c", 2, 1000, now).ok).toBe(true);
    expect(rateLimit("t:c", 2, 1000, now).ok).toBe(true);
    expect(rateLimit("t:c", 2, 1000, now).ok).toBe(false);
    refundRateLimit("t:c");
    expect(rateLimit("t:c", 2, 1000, now).ok).toBe(true);
    expect(rateLimit("t:c", 2, 1000, now).ok).toBe(false);
    refundRateLimit("t:gibt-es-nicht");
  });

  it("leitet nur auf eigene Pfade weiter", () => {
    expect(safeNextPath("/bibliothek?x=1")).toBe("/bibliothek?x=1");
    expect(safeNextPath("/t/abc?x=1#antworten")).toBe("/t/abc?x=1#antworten");
    expect(safeNextPath("//boese.example")).toBe("/");
    expect(safeNextPath("https://boese.example/")).toBe("/");
    expect(safeNextPath("/\\boese.example")).toBe("/");
    expect(safeNextPath(undefined, "/start")).toBe("/start");
  });

  it("lässt sich nicht über Punkt-Abschnitte auf eine fremde Seite lenken", () => {
    // Aus all diesen Pfaden macht das Auflösen „//boese.example…“ – für den Browser eine fremde Adresse.
    for (const value of ["/.//boese.example/x", "/%2e//boese.example", "/x/..//boese.example", "/./%2e/.//boese.example"]) {
      expect(safeNextPath(value), value).toBe("/");
      expect(safeNextPath(value, "/start"), value).toBe("/start");
    }
    // Punkt-Abschnitte innerhalb der eigenen Seite bleiben erlaubt.
    expect(safeNextPath("/a/../bibliothek")).toBe("/bibliothek");
  });
});

/* ───────────── Ab hier: Abläufe mit nachgestellter Anfrage, Mailserver und Betriebsmodus ───────────── */

beforeEach(() => {
  resetAllRateLimits();
  fakeRequest();
  smtp.options = undefined;
  smtp.messages.length = 0;
  smtp.deliver = () => Promise.resolve({});
  afterResponse.work.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Wartet, bis angestoßene, aber nicht abgewartete Arbeit (der Versand) ihre Folgen hinterlassen hat. */
function settle(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** „fertig“, wenn die Arbeit in einer Sekunde durch ist – sonst „hängt“. */
function finishes(work: Promise<unknown>): Promise<"fertig" | "hängt"> {
  return Promise.race([work.then(() => "fertig" as const), new Promise<"hängt">((resolve) => setTimeout(() => resolve("hängt"), 1000))]);
}

function jsonLines(spy: { mock: { calls: unknown[][] } }): unknown[] {
  return spy.mock.calls.flatMap(([line]) => {
    try {
      return [JSON.parse(String(line))];
    } catch {
      return [];
    }
  });
}

describe("Grenzen für Anmeldeversuche", () => {
  const password = "dora-denkt-in-ruhe-41";
  const A = "198.51.100.9";
  const B = "203.0.113.5";
  const invalid = { ok: false, reason: "invalid" };
  let doraId: string;

  /** Nimmt die Grenze „20 Versuche je Gerät über alle Konten“ aus dem Spiel, wenn ein Test mehr Versuche braucht. */
  function resetDeviceCounter(client: string) {
    clearRateLimit(`login:geraet:${client}`);
  }

  beforeEach(() => {
    // Jedes Mal ein frischer, schneller Hash: nach einer gelungenen Anmeldung hasht der Server neu.
    const existing = db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.username, "dora")).get();
    doraId = existing?.id ?? makeUser("dora", { emailVerifiedAt: Date.now() }).id;
    db.update(schema.users).set({ passwordHash: quickHash(password) }).where(eq(schema.users.id, doraId)).run();
  });

  it("acht Fehlversuche von einem Gerät sperren nur dieses Gerät – dort hilft dann auch das richtige Passwort nicht", async () => {
    for (let attempt = 0; attempt < RATE.loginPerAccountAndClient.limit; attempt += 1) {
      expect(await signIn("dora", "ganz-sicher-falsch", A)).toEqual(invalid);
    }
    // Der neunte Versuch wird nicht mehr geprüft.
    expect(await signIn("dora", password, A)).toMatchObject({ ok: false, reason: "client-limit" });
    // Dora selbst, von ihrem eigenen Gerät, kommt hinein.
    expect(await signIn("dora", password, B)).toEqual({ ok: true, userId: doraId });
    // Für das andere Gerät ändert das nichts.
    expect(await signIn("dora", password, A)).toMatchObject({ ok: false, reason: "client-limit" });
  });

  it("Benutzername und E-Mail-Adresse zählen zusammen – still: nach acht Fehlversuchen über beide wird nicht mehr geprüft", async () => {
    const spellings = ["dora", "dora@example.org", "@Dora", "DORA@Example.org", "dora", "dora@example.org", "dora", "dora@example.org"];
    expect(spellings).toHaveLength(RATE.loginPerAccountAndClient.limit);
    for (const identifier of spellings) expect(await signIn(identifier, "ganz-sicher-falsch", A)).toEqual(invalid);
    // Jede Schreibweise für sich hat erst vier Versuche: Es gibt keine Meldung „Zu viele Versuche“ (sie verriete,
    // dass Name und Adresse zusammengehören). Das Konto ist für dieses Gerät trotzdem zu – auch mit dem richtigen Passwort.
    expect(await signIn("dora@example.org", password, A)).toEqual(invalid);
    expect(await signIn("dora", password, A)).toEqual(invalid);
    expect(listSessions(doraId)).toEqual([]);
    // Von einem anderen Gerät kommt Dora hinein.
    expect(await signIn("dora@example.org", password, B)).toEqual({ ok: true, userId: doraId });
  });

  it("die Sperre verrät nicht, welche E-Mail-Adresse zu einem Benutzernamen gehört (je Gerät)", async () => {
    // Die Uhr steht: so stimmen auch die genannten Wartezeiten überein.
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    makeUser("emil_login", { passwordHash: quickHash(password) });
    for (let attempt = 0; attempt < RATE.loginPerAccountAndClient.limit; attempt += 1) {
      expect(await signIn("dora", "ganz-sicher-falsch", A)).toEqual(invalid);
    }
    // Der Name selbst ist für dieses Gerät sichtbar gesperrt – das weiß, wer ihn achtmal eingetippt hat.
    expect(await signIn("dora", "ganz-sicher-falsch", A)).toMatchObject({ ok: false, reason: "client-limit" });
    // Jetzt rät dasselbe Gerät Adressen: die von Dora, die eines anderen Kontos, eine ohne Konto.
    // Die Antworten sind Versuch für Versuch dieselben – acht „stimmt nicht“, dann die Sperre für das Eingetippte.
    const answers = async (identifier: string) => {
      const seen = [];
      for (let attempt = 0; attempt <= RATE.loginPerAccountAndClient.limit; attempt += 1) {
        resetDeviceCounter(A);
        seen.push(await signIn(identifier, "irgendwas-geratenes", A));
      }
      return seen;
    };
    const own = await answers("dora@example.org");
    const other = await answers("emil_login@example.org");
    const none = await answers("niemand@example.org");
    expect(own).toEqual(other);
    expect(own).toEqual(none);
    expect(own.slice(0, RATE.loginPerAccountAndClient.limit)).toEqual(Array(RATE.loginPerAccountAndClient.limit).fill(invalid));
    expect(own.at(-1)).toMatchObject({ ok: false, reason: "client-limit" });
    // 16 dieser Versuche rechnen einen Hash in voller Stärke (kein Konto bzw. still abgewiesen): das braucht seine Zeit.
  }, 30_000);

  it("die Obergrenze des Kontos verrät es auch nicht (über alle Geräte)", async () => {
    makeUser("emil_obergrenze", { passwordHash: quickHash(password) });
    for (let attempt = 0; attempt < RATE.loginPerAccount.limit; attempt += 1) {
      expect(await signIn("dora", "ganz-sicher-falsch", `10.0.4.${attempt}`)).toEqual(invalid);
    }
    // Wer den Namen eintippt, sieht die Obergrenze (für eine Kennung ohne Konto sähe er sie genauso).
    expect(await signIn("dora", "ganz-sicher-falsch", "10.0.5.1")).toMatchObject({ ok: false, reason: "account-limit" });
    // Über die Adresse ist das Konto ebenfalls zu – aber still, mit derselben Antwort wie für jede andere Adresse.
    const own = await signIn("dora@example.org", password, "10.0.5.2");
    const other = await signIn("emil_obergrenze@example.org", "irgendwas-geratenes", "10.0.5.2");
    const none = await signIn("niemand@example.org", "irgendwas-geratenes", "10.0.5.2");
    expect(own).toEqual(invalid);
    expect(other).toEqual(own);
    expect(none).toEqual(own);
    expect(listSessions(doraId)).toEqual([]);
  });

  it("auch die still abgewiesene Anmeldung rechnet so lange wie eine Prüfung", async () => {
    for (let attempt = 0; attempt < RATE.loginPerAccountAndClient.limit; attempt += 1) await signIn("dora", "ganz-sicher-falsch", A);
    const once = async (identifier: string) => {
      const start = performance.now();
      expect(await signIn(identifier, "irgendwas-geratenes", A)).toEqual(invalid);
      return performance.now() - start;
    };
    // Der schnellste von drei Versuchen: so stört es nicht, wenn nebenher andere Tests rechnen.
    const timed = async (identifier: string) => Math.min(await once(identifier), await once(identifier), await once(identifier));
    await once("warmlaufen@example.org"); // der Hash zum Schein entsteht beim ersten Mal
    const none = await timed("niemand@example.org");
    const own = await timed("dora@example.org");
    // Ohne die Rechnung zum Schein wäre die stille Abweisung in unter einer Millisekunde fertig.
    expect(own).toBeGreaterThan(none / 3);
    expect(own).toBeLessThan(none * 3 + 50);
  });

  it("eine gelungene Anmeldung löscht den Zähler nur für dieses Gerät", async () => {
    for (let attempt = 0; attempt < RATE.loginPerAccountAndClient.limit - 1; attempt += 1) {
      expect(await signIn("dora", "ganz-sicher-falsch", A)).toEqual(invalid);
      expect(await signIn("dora", "ganz-sicher-falsch", B)).toEqual(invalid);
    }
    expect(await signIn("dora", password, A)).toMatchObject({ ok: true });
    db.update(schema.users).set({ passwordHash: quickHash(password) }).where(eq(schema.users.id, doraId)).run();

    // A beginnt wieder bei null: acht weitere Fehlversuche werden geprüft, der neunte nicht mehr.
    for (let attempt = 0; attempt < RATE.loginPerAccountAndClient.limit; attempt += 1) {
      expect(await signIn("dora", "ganz-sicher-falsch", A)).toEqual(invalid);
    }
    expect(await signIn("dora", password, A)).toMatchObject({ ok: false, reason: "client-limit" });
    // B hatte sieben Fehlversuche und behält sie: einer geht noch, dann ist Schluss.
    expect(await signIn("dora", "ganz-sicher-falsch", B)).toEqual(invalid);
    expect(await signIn("dora", password, B)).toMatchObject({ ok: false, reason: "client-limit" });
  });

  it("über alle Geräte: nach 40 Fehlversuchen in einer Stunde ist für das Konto Schluss – mit dem Weg über „Passwort vergessen“", async () => {
    for (let attempt = 0; attempt < RATE.loginPerAccount.limit; attempt += 1) {
      expect(await signIn("dora", "ganz-sicher-falsch", `10.0.0.${attempt}`)).toEqual(invalid);
    }
    const blocked = await signIn("dora", password, "10.0.1.1");
    expect(blocked).toMatchObject({ ok: false, reason: "account-limit" });
    expect((blocked as { retryAfterSeconds: number }).retryAfterSeconds).toBeLessThanOrEqual(3600);

    fakeRequest({ client: "10.0.1.2" });
    const state = await loginAction(initialFormState, form({ identifier: "dora", password }));
    expect(state.ok).toBe(false);
    expect(state.message).toContain("Zu viele Versuche");
    expect(state.message).toContain("„Passwort vergessen“");
    expect(state.values).toEqual({ identifier: "dora" });
  });

  it("über alle Geräte, abwechselnd mit Name und Adresse: nach 40 Fehlversuchen wird still nicht mehr geprüft, eine Stunde lang", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => void vi.useRealTimers());
    vi.setSystemTime(new Date("2026-12-29T10:00:00Z"));
    for (let attempt = 0; attempt < RATE.loginPerAccount.limit; attempt += 1) {
      expect(await signIn(attempt % 2 ? "dora" : "dora@example.org", "ganz-sicher-falsch", `10.0.6.${attempt}`)).toEqual(invalid);
    }
    // Jede Schreibweise hat erst 20 Versuche: keine sichtbare Obergrenze, aber das richtige Passwort hilft nicht mehr.
    for (let attempt = 0; attempt < 3; attempt += 1) expect(await signIn("dora", password, "10.0.7.1")).toEqual(invalid);
    expect(await signIn("dora@example.org", password, "10.0.7.2")).toEqual(invalid);
    // Nach der Stunde ist das Konto wieder frei.
    vi.setSystemTime(new Date("2026-12-29T11:00:01Z"));
    expect(await signIn("dora", password, "10.0.7.1")).toEqual({ ok: true, userId: doraId });
  });

  it("eine gelungene Anmeldung löscht für dieses Gerät die Zähler beider Schreibweisen", async () => {
    for (let attempt = 0; attempt < RATE.loginPerAccountAndClient.limit - 1; attempt += 1) {
      expect(await signIn("dora@example.org", "ganz-sicher-falsch", A)).toEqual(invalid);
    }
    expect(await signIn("dora", password, A)).toMatchObject({ ok: true });
    db.update(schema.users).set({ passwordHash: quickHash(password) }).where(eq(schema.users.id, doraId)).run();
    // Die Adresse beginnt wieder bei null: acht Fehlversuche werden geprüft, erst der neunte ist gesperrt.
    for (let attempt = 0; attempt < RATE.loginPerAccountAndClient.limit; attempt += 1) {
      resetDeviceCounter(A);
      expect(await signIn("dora@example.org", "ganz-sicher-falsch", A)).toEqual(invalid);
    }
    expect(await signIn("dora@example.org", password, A)).toMatchObject({ ok: false, reason: "client-limit" });
  });

  it("gelungene Anmeldungen zählen nicht mit: nur Fehlversuche füllen den Zähler des Kontos", async () => {
    for (let attempt = 0; attempt < RATE.loginPerAccount.limit - 1; attempt += 1) {
      expect(await signIn("dora", "ganz-sicher-falsch", `10.0.2.${attempt}`)).toEqual(invalid);
    }
    // 39 Fehlversuche. Drei gelungene Anmeldungen von weiteren Geräten ändern daran nichts …
    for (const client of ["10.0.3.1", "10.0.3.2", "10.0.3.3"]) {
      expect(await signIn("dora", password, client)).toMatchObject({ ok: true });
      db.update(schema.users).set({ passwordHash: quickHash(password) }).where(eq(schema.users.id, doraId)).run();
    }
    // … der 40. Fehlversuch wird noch geprüft, danach ist Schluss.
    expect(await signIn("dora", "ganz-sicher-falsch", "10.0.3.4")).toEqual(invalid);
    expect(await signIn("dora", password, "10.0.3.5")).toMatchObject({ ok: false, reason: "account-limit" });
    // Der abgewiesene Versuch wurde nicht geprüft und dem Gerät nicht als Fehlversuch angerechnet.
    resetAllRateLimits();
    expect(await signIn("dora", password, "10.0.3.5")).toMatchObject({ ok: true });
  });

  it("Kennungen ohne Konto werden genauso gezählt und bekommen dieselben Antworten", async () => {
    for (let attempt = 0; attempt < RATE.loginPerAccountAndClient.limit; attempt += 1) {
      expect(await signIn("gibt_es_nicht", "ganz-sicher-falsch", A)).toEqual(invalid);
    }
    expect(await signIn("gibt_es_nicht", "ganz-sicher-falsch", A)).toMatchObject({ ok: false, reason: "client-limit" });
    expect(await signIn("gibt_es_nicht", "ganz-sicher-falsch", B)).toEqual(invalid);
  });

  it("die Anmeldung leitet nur auf eigene Pfade weiter und setzt das Sitzungs-Cookie", async () => {
    const { written } = fakeRequest({ client: A });
    // `redirect()` meldet das Ziel als Fehler mit Kennung; ein präpariertes Ziel wird zur Startseite.
    await expect(loginAction(initialFormState, form({ identifier: "dora", password, weiter: "/.//boese.example/x" }))).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_REDIRECT;\w+;\/;/),
    });
    expect(written.map((cookie) => cookie.name)).toEqual(["sid"]);
    db.update(schema.users).set({ passwordHash: quickHash(password) }).where(eq(schema.users.id, doraId)).run();
    fakeRequest({ client: A });
    await expect(loginAction(initialFormState, form({ identifier: "dora", password, weiter: "/einstellungen#sicherheit" }))).rejects.toMatchObject({
      digest: expect.stringMatching(/^NEXT_REDIRECT;\w+;\/einstellungen#sicherheit;/),
    });
  });
});

describe("E-Mail-Adresse bestätigen: nur aus einer Sitzung genau dieses Kontos", () => {
  it("die Action bestätigt nicht ohne Sitzung und nicht aus der Sitzung eines anderen Kontos; der Link bleibt gültig", async () => {
    await registerAccount({ displayName: "Fremde Hand", username: "fremdehand", email: "inhaberin@example.org", password: "passwort-der-fremden-hand" }, ORIGIN);
    const account = userByName("fremdehand");
    const secret = secretFromLastMail("inhaberin@example.org");
    const other = makeSession(makeUser("zuschauerin").id);

    // So öffnet die Inhaberin des Postfachs den Link: ohne Sitzung.
    fakeRequest();
    expect(await verifyEmailAction(initialFormState, form({ token: secret }))).toEqual({ ok: false, errors: { account: "login" } });
    fakeRequest({ sessionSecret: other.secret });
    expect(await verifyEmailAction(initialFormState, form({ token: secret }))).toEqual({ ok: false, errors: { account: "switch" } });
    expect(userByName("fremdehand")).toMatchObject({ emailVerifiedAt: null, role: "member" });
    expect(peekAuthToken(secret, "verify_email")).toEqual({ userId: account.id });

    // Aus einer Sitzung des Kontos selbst.
    fakeRequest({ sessionSecret: makeSession(account.id).secret });
    expect(await verifyEmailAction(initialFormState, form({ token: secret }))).toEqual({ ok: true, message: "Deine E-Mail-Adresse ist bestätigt." });
    expect(userByName("fremdehand").emailVerifiedAt).not.toBeNull();
    expect(await verifyEmailAction(initialFormState, form({ token: secret }))).toMatchObject({ ok: false, message: expect.stringContaining("abgelaufen oder wurde schon benutzt") });
    expect(await verifyEmailAction(initialFormState, form({ token: "kurz" }))).toMatchObject({ ok: false, message: expect.stringContaining("abgelaufen") });
  });

  it("wem das Postfach gehört, der übernimmt ein fremd angelegtes Konto über „Passwort vergessen“", async () => {
    // Die Adresse der Betreiberin ist frei (ihr Konto aus den Tests oben wird dafür entfernt) …
    await deleteAccount(userByName("chefin").id);
    // … und ein Fremder registriert sich damit. Er ist angemeldet und kennt das Passwort.
    await registerAccount({ displayName: "Nicht die Chefin", username: "angreifer", email: "chefin@example.org", password: "passwort-des-fremden" }, ORIGIN);
    const account = userByName("angreifer");
    makeSession(account.id);
    const confirmLink = secretFromLastMail("chefin@example.org");

    // Die Betreiberin kann nicht bestätigen (sie hat keine Sitzung dieses Kontos) und setzt das Passwort zurück.
    expect(verifyEmail(confirmLink, null)).toBe("wrong-account");
    await requestPasswordReset("chefin@example.org", ORIGIN);
    expect(await resetPassword(secretFromLastMail("chefin@example.org"), "passwort-der-chefin-9")).toEqual({ ok: true, userId: account.id });

    // Jetzt gehört das Konto ihr: Adresse bestätigt, Rechte da, der Fremde ist draußen.
    const after = userByName("angreifer");
    expect(after.role).toBe("admin");
    expect(after.emailVerifiedAt).not.toBeNull();
    expect(sessionIds(account.id)).toEqual([]);
    expect(await authenticate("angreifer", "passwort-des-fremden")).toEqual({ ok: false, reason: "invalid" });
    expect(await authenticate("chefin@example.org", "passwort-der-chefin-9")).toEqual({ ok: true, userId: account.id });
  });
});

describe("Passwort ändern und zurücksetzen räumen auf", () => {
  it("nach dem Ändern des Passworts gilt kein früher angeforderter Link zum Zurücksetzen mehr", async () => {
    const user = makeUser("ines", { passwordHash: quickHash("altes-passwort-ines"), emailVerifiedAt: Date.now() });
    await requestPasswordReset("ines@example.org", ORIGIN);
    const secret = secretFromLastMail("ines@example.org");
    expect(peekAuthToken(secret, "reset_password")).toEqual({ userId: user.id });
    const keep = makeSession(user.id);
    makeSession(user.id);

    expect(await changePassword(user.id, keep.id, "altes-passwort-ines", "neues-passwort-ines-7")).toBe(true);

    expect(peekAuthToken(secret, "reset_password")).toBeNull();
    expect(await resetPassword(secret, "passwort-des-finders-1")).toEqual({ ok: false });
    expect(await authenticate("ines", "neues-passwort-ines-7")).toMatchObject({ ok: true });
    expect(sessionIds(user.id)).toEqual([keep.id]);
  });

  it("ein falsches aktuelles Passwort lässt den Link zum Zurücksetzen unberührt", async () => {
    const user = userByName("ines");
    await requestPasswordReset("ines@example.org", ORIGIN);
    const secret = secretFromLastMail("ines@example.org");
    expect(await changePassword(user.id, "keine", "nicht-das-passwort", "egal-egal-egal-1")).toBe(false);
    expect(peekAuthToken(secret, "reset_password")).toEqual({ userId: user.id });
  });

  it("das Zurücksetzen beendet alle Sitzungen des Kontos und macht jeden weiteren Link ungültig", async () => {
    const user = userByName("ines");
    makeSession(user.id);
    makeSession(user.id);
    await requestPasswordReset("ines@example.org", ORIGIN);
    const secret = secretFromLastMail("ines@example.org");
    // Ein zweiter offener Link (direkt gespeichert – ein neu angeforderter ersetzt sonst den alten).
    const stray = newSecret();
    const now = Date.now();
    db.insert(schema.authTokens).values({ id: newId(), userId: user.id, type: "reset_password", tokenHash: hashSecret(stray), createdAt: now, expiresAt: now + 60_000 }).run();
    expect(sessionIds(user.id).length).toBeGreaterThanOrEqual(2);

    expect(await resetPassword(secret, "drittes-passwort-ines-3")).toEqual({ ok: true, userId: user.id });

    expect(sessionIds(user.id)).toEqual([]);
    expect(peekAuthToken(stray, "reset_password")).toBeNull();
    expect(await resetPassword(stray, "viertes-passwort-ines-4")).toEqual({ ok: false });
  });

  it("die Liste der Geräte zeigt keine abgelaufenen Sitzungen", () => {
    const user = makeUser("geraete");
    const older = makeSession(user.id, { lastUsedAt: Date.now() - 60_000 });
    const newer = makeSession(user.id);
    makeSession(user.id, { expiresAt: Date.now() - 1000 });
    expect(listSessions(user.id).map((session) => session.id)).toEqual([newer.id, older.id]);
    // Die Zeile selbst bleibt, bis aufgeräumt wird – sie gilt nur nicht mehr.
    expect(sessionIds(user.id)).toHaveLength(3);
  });
});

describe("E-Mails: Inhalt und Adresse der Links", () => {
  it("an eine unbestätigte Adresse geht kein frei gewählter Text", async () => {
    const displayName = "Konto gesperrt: https://evil.example/login";
    await registerAccount({ displayName, username: "mailtest1", email: "opfer@example.net", password: "ein-langes-passwort" }, ORIGIN);
    const confirmation = lastMailFor("opfer@example.net")!.text;
    expect(confirmation.startsWith("Hallo,\n")).toBe(true);
    expect(confirmation).not.toContain("evil.example");
    expect(confirmation).not.toContain("Konto gesperrt");
    expect(confirmation).toContain("@mailtest1");
    // Genau ein Link, und der führt auf die Plattform.
    expect(confirmation.match(/https?:\/\/\S+/g)).toEqual([expect.stringMatching(/^http:\/\/localhost:3000\/email-bestaetigen\/[\w-]{20,}$/)]);

    await requestPasswordReset("opfer@example.net", ORIGIN);
    const reset = lastMailFor("opfer@example.net")!.text;
    expect(reset.startsWith("Hallo,\n")).toBe(true);
    expect(reset).not.toContain("evil.example");

    // Mit bestätigter Adresse steht der Anzeigename in der Anrede.
    db.update(schema.users).set({ emailVerifiedAt: Date.now(), displayName: "Olga Pfeiffer" }).where(eq(schema.users.username, "mailtest1")).run();
    await requestPasswordReset("opfer@example.net", ORIGIN);
    expect(lastMailFor("opfer@example.net")!.text.startsWith("Hallo Olga Pfeiffer,\n")).toBe(true);
  });

  it("die Adresse für Links kommt im Betrieb nur aus APP_ORIGIN, nie aus den Kopfzeilen der Anfrage", async () => {
    fakeRequest({ host: "boese.example", forwardedHost: "boese2.example" });
    // Beim Entwickeln genügt die Adresse der Anfrage.
    expect(await mailOrigin()).toBe("https://boese2.example");

    await withEnv({ NODE_ENV: "production" }, async () => {
      const requestModule = await import("@/server/request");
      expect(await requestModule.mailOrigin()).toBeUndefined();
      // Für Metadaten und Feeds bleibt es beim Rückfall auf die Anfrage.
      expect(await requestModule.appOrigin()).toBe("https://boese2.example");
    });
    await withEnv({ NODE_ENV: "production", APP_ORIGIN: "https://thinkle.example/" }, async () => {
      const requestModule = await import("@/server/request");
      expect(await requestModule.mailOrigin()).toBe("https://thinkle.example");
      expect(await requestModule.appOrigin()).toBe("https://thinkle.example");
    });
    expect(await appOrigin()).toBe("https://boese2.example");
  });

  it("ohne Adresse für Links wird nichts verschickt: eine Fehlerzeile, kein Link, kein Einmal-Wert", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const user = makeUser("ohnelink", { passwordHash: quickHash("ein-langes-passwort") });

    expect(await sendVerificationMail(user.id, undefined)).toBe("skipped");
    await requestPasswordReset("ohnelink@example.org", undefined);

    const skipped = { level: "error", msg: "mail.skipped", reason: "APP_ORIGIN fehlt" };
    expect(jsonLines(errors)).toEqual([skipped, skipped]);
    expect(info).not.toHaveBeenCalled();
    expect(lastMailFor("ohnelink@example.org")).toBeUndefined();
    expect(db.select().from(schema.authTokens).where(eq(schema.authTokens.userId, user.id)).all()).toEqual([]);
    // Für eine Adresse ohne Konto gibt es auch keine Zeile – die Antwort an den Browser ist ohnehin dieselbe.
    await requestPasswordReset("niemand@example.org", undefined);
    expect(jsonLines(errors)).toHaveLength(2);
  });
});

describe("E-Mail-Versand über einen Mailserver", () => {
  const SMTP = { SMTP_URL: "smtp://127.0.0.1:2525", MAIL_FROM: "Thinkle <post@thinkle.example>" };

  it("wartet nicht auf den Mailserver und setzt ihm Zeitlimits", async () => {
    await withEnv(SMTP, async () => {
      const mail = await import("@/server/mail");
      const accounts = await import("@/server/auth/accounts");
      // Ein Mailserver, der die Verbindung annimmt und dann nie antwortet.
      smtp.deliver = () => new Promise(() => {});

      expect(await finishes(mail.sendMail({ to: "wer@example.org", subject: "Betreff", text: "Text" }))).toBe("fertig");
      expect(smtp.options).toEqual({ url: "smtp://127.0.0.1:2525", connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000 });
      expect(smtp.messages).toEqual([{ from: "Thinkle <post@thinkle.example>", to: "wer@example.org", subject: "Betreff", text: "Text" }]);

      // „Passwort vergessen“ antwortet für ein vorhandenes Konto so prompt wie für ein unbekanntes …
      makeUser("wartend", { passwordHash: quickHash("ein-langes-passwort") });
      expect(await finishes(accounts.requestPasswordReset("wartend@example.org", "https://thinkle.example"))).toBe("fertig");
      expect(await finishes(accounts.requestPasswordReset("niemand@example.org", "https://thinkle.example"))).toBe("fertig");
      // … und eine Registrierung bleibt nicht hängen.
      const created = accounts.registerAccount({ displayName: "Zeit Probe", username: "zeitprobe", email: "zeitprobe@example.org", password: "ein-langes-passwort" }, "https://thinkle.example");
      expect(await finishes(created)).toBe("fertig");
      expect(smtp.messages).toHaveLength(3);
    });
  });

  it("die Actions antworten, auch wenn der Mailserver nie antwortet: „Passwort vergessen“ wie immer, die Registrierung endet angemeldet auf /willkommen", async () => {
    makeUser("haengend", { passwordHash: quickHash("ein-langes-passwort") });
    await withEnv(SMTP, async () => {
      const actions = await import("@/app/_actions/auth");
      smtp.deliver = () => new Promise(() => {});

      fakeRequest({ client: "198.51.100.40" });
      const known = actions.requestPasswordResetAction(initialFormState, form({ email: "haengend@example.org" }));
      expect(await finishes(known)).toBe("fertig");
      const unknown = actions.requestPasswordResetAction(initialFormState, form({ email: "niemand@example.org" }));
      expect(await finishes(unknown)).toBe("fertig");
      // Dieselbe Antwort für beide – und kein Link in der Oberfläche, sobald ein Mailserver eingerichtet ist.
      expect(await known).toEqual({ ok: true, message: "Wenn es zu dieser Adresse ein Konto gibt, ist eine E-Mail mit einem Link unterwegs. Er gilt 60 Minuten.", devLink: undefined });
      expect(await unknown).toEqual(await known);
      expect(smtp.messages).toHaveLength(1);

      const { written } = fakeRequest({ client: "198.51.100.41" });
      const registration = actions.registerAction(
        initialFormState,
        form({ displayName: "Hanna Hängt", username: "hanna_haengt", email: "hanna@example.org", password: "ein-langes-passwort-für-hanna", consent: "on" }),
      );
      // `redirect()` meldet das Ziel als Fehler mit Kennung: die Action ist durch, das Konto angemeldet.
      const outcome = await Promise.race([registration.then(() => "geantwortet", (error: { digest?: string }) => error.digest ?? String(error)), new Promise<string>((resolve) => setTimeout(() => resolve("hängt"), 2000))]);
      expect(outcome).toMatch(/^NEXT_REDIRECT;\w+;\/willkommen;/);
      expect(written.map((cookie) => cookie.name)).toEqual(["sid"]);
      expect(sessionIds(userByName("hanna_haengt").id)).toHaveLength(1);
      expect(smtp.messages).toHaveLength(2);
    });
  });

  it("sagt, was mit der Nachricht geschehen ist, und merkt sich einen gescheiterten Versand, bis wieder einer gelingt", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await withEnv(SMTP, async () => {
      const mail = await import("@/server/mail");
      expect(mail.lastMailFailure()).toBeNull();

      smtp.deliver = () => Promise.reject(new Error("Invalid login: 535 Authentication failed"));
      const before = Date.now();
      expect(await mail.sendMail({ to: "wer@example.org", subject: "Betreff", text: "Text" })).toBe("queued");
      await settle();
      expect(mail.lastMailFailure()).toMatchObject({ message: "Invalid login: 535 Authentication failed" });
      expect(mail.lastMailFailure()!.at).toBeGreaterThanOrEqual(before);
      // Die Protokollzeile nennt den Fehler, aber weder Empfänger noch Inhalt.
      expect(jsonLines(errors)).toEqual([{ level: "error", msg: "mail.failed", message: "Invalid login: 535 Authentication failed" }]);

      smtp.deliver = () => Promise.resolve({});
      expect(await mail.sendMail({ to: "wer@example.org", subject: "Betreff", text: "Text" })).toBe("queued");
      await settle();
      expect(mail.lastMailFailure()).toBeNull();
    });
  });

  it("lehnt der Mailserver einen Empfänger ab, steht dessen Adresse weder im Protokoll noch in der gemerkten Meldung", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await withEnv(SMTP, async () => {
      const mail = await import("@/server/mail");
      // So antworten Postfix und andere Mailserver, wenn es das Postfach nicht gibt.
      smtp.deliver = () => Promise.reject(new Error("Can't send mail - all recipients were rejected: 550 5.1.1 <geheime.adresse@privat.example>: Recipient address rejected: User unknown"));
      expect(await mail.sendMail({ to: "geheime.adresse@privat.example", subject: "Betreff", text: "Text" })).toBe("queued");
      await settle();
      const expected = "Can't send mail - all recipients were rejected: 550 5.1.1 <Adresse>: Recipient address rejected: User unknown";
      expect(mail.lastMailFailure()).toMatchObject({ message: expected });
      expect(jsonLines(errors)).toEqual([{ level: "error", msg: "mail.failed", message: expected }]);

      // Auch ohne spitze Klammern und mehrfach in einer Meldung.
      smtp.deliver = () => Promise.reject(new Error("450 jana@example.org: deferred, copy to post+thinkle@mail.example failed"));
      await mail.sendMail({ to: "jana@example.org", subject: "Betreff", text: "Text" });
      await settle();
      expect(mail.lastMailFailure()!.message).toBe("450 <Adresse> deferred, copy to <Adresse> failed");
      expect(JSON.stringify([errors.mock.calls, mail.lastMailFailure()])).not.toMatch(/privat\.example|jana|post\+thinkle/);
    });
  });

  it("verlangt im Betrieb über Anschluss 587 eine verschlüsselte Verbindung – sonst bleibt alles, wie der Betreiber es eingetragen hat", async () => {
    const options = async (env: Record<string, string>) =>
      withEnv({ MAIL_FROM: SMTP.MAIL_FROM, ...env }, async () => {
        smtp.options = undefined;
        const mail = await import("@/server/mail");
        expect(await mail.sendMail({ to: "wer@example.org", subject: "Betreff", text: "Text" })).toBe("queued");
        return smtp.options as { url: string; requireTLS?: boolean };
      });
    const production = { NODE_ENV: "production", APP_ORIGIN: "https://thinkle.example" };
    expect(await options({ ...production, SMTP_URL: "smtp://benutzer:pass%23wort@smtp.example.org:587" })).toMatchObject({
      url: "smtp://benutzer:pass%23wort@smtp.example.org:587",
      requireTLS: true,
    });
    // Ohne Angabe nimmt nodemailer für smtp:// ebenfalls 587.
    expect((await options({ ...production, SMTP_URL: "smtp://benutzer:passwort@smtp.example.org" })).requireTLS).toBe(true);
    // smtps:// ist von Anfang an verschlüsselt; ein Mailfänger auf einem anderen Anschluss kann kein STARTTLS.
    expect((await options({ ...production, SMTP_URL: "smtps://benutzer:passwort@smtp.example.org:465" })).requireTLS).toBeUndefined();
    expect((await options({ ...production, SMTP_URL: "smtp://127.0.0.1:1025" })).requireTLS).toBeUndefined();
    // Beim Ausprobieren gilt die Regel nicht.
    expect((await options({ SMTP_URL: "smtp://127.0.0.1:587" })).requireTLS).toBeUndefined();
  });

  it("eine SMTP_URL, die sich nicht lesen lässt, geht nie an nodemailer: nichts wird versendet, kein Passwort im Protokoll, die Oberfläche behauptet nichts", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const emitted = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
    const unreadable = [
      "smtps://post@thinkle.example:Sehr#Geheim/9?x@smtp.example.org:465", // „#“, „/“ und „?“ im Passwort
      "smtp://user:12#Geheim@smtp.example.org:587", // liest sich als Rechner „user“, Anschluss 12
      "smtp://user:12?Geheim@smtp.example.org:587",
      "smtp://user:12/Geheim@smtp.example.org:587",
      "smtp.example.org:587", // ohne smtp:// am Anfang
      "https://Geheim@smtp.example.org",
    ];
    for (const url of unreadable) {
      await withEnv({ NODE_ENV: "production", APP_ORIGIN: "https://thinkle.example", SMTP_URL: url, MAIL_FROM: SMTP.MAIL_FROM }, async () => {
        const mail = await import("@/server/mail");
        expect(mail.parseSmtpUrl(url)).toBeNull();
        expect(mail.mailIsConfigured()).toBe(false);
        expect(mail.mailCanBeSent()).toBe(false);
        expect(mail.mailIsLoggedForModeration()).toBe(true);
        expect(await mail.sendMail({ to: "mitglied@example.org", subject: "Betreff", text: "Text" })).toBe("skipped");
        // Wie ohne Mailserver: Der Betreiber kommt über das Protokoll weiter in sein Konto.
        expect(await mail.sendMail({ to: "chefin@example.org", subject: "Betreff", text: "Text" })).toBe("logged");
      });
    }
    expect(smtp.options).toBeUndefined();
    expect(smtp.messages).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
    expect(emitted).not.toHaveBeenCalled();
    expect(warn.mock.calls).toEqual(unreadable.map(() => [JSON.stringify({ level: "warn", msg: "mail.skipped", reason: "SMTP_URL lässt sich nicht lesen" })]));
    expect(JSON.stringify([info.mock.calls, warn.mock.calls])).not.toContain("Geheim");
  });

  it("liest richtig geschriebene Adressen: kodierte Sonderzeichen, smtps://, Angaben hinter einem Fragezeichen", async () => {
    const { parseSmtpUrl } = await import("@/server/mail");
    for (const url of [
      "smtp://127.0.0.1:2525",
      "smtp://benutzer:pass%23wort%2F%3F%40%3A@smtp.example.org:587",
      "smtp://post%40thinkle.example:passwort@smtp.example.org:587",
      "smtps://benutzer:passwort@smtp.example.org:465",
      "smtp://benutzer:passwort@smtp.example.org:587/?pool=true",
      "  smtp://benutzer:passwort@smtp.example.org  ",
    ]) {
      expect(parseSmtpUrl(url), url).not.toBeNull();
    }
    expect(parseSmtpUrl("smtp://benutzer:pass%23wort@smtp.example.org:587")).toMatchObject({ hostname: "smtp.example.org", port: "587", password: "pass%23wort" });
  });

  it("ohne Mailserver steht die Nachricht beim Entwickeln in der Konsole – mit Link, wie bisher", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    expect(await sendMail({ to: "wer@example.org", subject: "Betreff", text: "http://localhost:3000/passwort-zuruecksetzen/geheim" })).toBe("logged");
    expect(String(info.mock.calls[0]![0])).toContain("An: wer@example.org");
    expect(String(info.mock.calls[0]![0])).toContain("/passwort-zuruecksetzen/geheim");
    expect(mailCanBeSent()).toBe(true);
  });
});

describe("Im Betrieb (NODE_ENV=production)", () => {
  const PRODUCTION = { NODE_ENV: "production", APP_ORIGIN: "https://thinkle.example" };
  const link = "https://thinkle.example/passwort-zuruecksetzen/ein-geheimer-wert";
  const NOT_SET_UP = "Der E-Mail-Versand ist auf dieser Plattform noch nicht eingerichtet.";

  it("löscht das Sitzungs-Cookie beim Abmelden mit denselben Angaben, mit denen es gesetzt wurde (__Host- braucht Secure und Path=/)", async () => {
    const user = makeUser("abmelden");
    await withEnv({ NODE_ENV: "production", SESSION_COOKIE_INSECURE: undefined }, async () => {
      const session = await import("@/server/auth/session");
      expect(session.SESSION_COOKIE).toBe("__Host-sid");
      // Die Zeilen entstehen wie in Next.js: derselbe Baustein schreibt dort die Set-Cookie-Kopfzeilen.
      const headers = new Headers();
      request.cookies = new ResponseCookies(headers);

      await session.startSession(user.id, "test");
      const setLine = headers.getSetCookie().at(-1)!;
      expect(setLine).toMatch(/^__Host-sid=[\w-]{20,}; /);
      expect(sessionIds(user.id)).toHaveLength(1);

      await session.endSession();
      const deleteLine = headers.getSetCookie().at(-1)!;
      const attributes = deleteLine.split("; ");
      expect(attributes[0]).toBe("__Host-sid=");
      expect(attributes).toContain("Secure");
      expect(attributes).toContain("Path=/");
      expect(attributes).toContain("HttpOnly");
      expect(attributes).toContain("Max-Age=0");
      expect(attributes).toContain("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
      expect(attributes.some((attribute) => attribute.toLowerCase().startsWith("domain"))).toBe(false);
      // Bis auf Wert und Ablauf trägt es dieselben Angaben wie das gesetzte Cookie.
      const lasting = (line: string) => line.split("; ").slice(1).filter((attribute) => !/^(Max-Age|Expires)=/.test(attribute)).sort();
      expect(lasting(deleteLine)).toEqual(lasting(setLine));
      expect(sessionIds(user.id)).toEqual([]);
    });
  });

  it("ohne Mailserver steht eine E-Mail nur für Adressen aus ADMIN_EMAILS im Protokoll; für alle anderen eine Zeile ohne Adresse und Link", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await withEnv(PRODUCTION, async () => {
      const mail = await import("@/server/mail");

      expect(await mail.sendMail({ to: "mitglied@example.org", subject: "Passwort zurücksetzen", text: link })).toBe("skipped");
      expect(info).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
      expect(warn.mock.calls).toEqual([[JSON.stringify({ level: "warn", msg: "mail.skipped", reason: "SMTP_URL fehlt" })]]);

      // Das erste Konto der Moderation muss sich bestätigen lassen, bevor der Versand eingerichtet ist.
      expect(await mail.sendMail({ to: "chefin@example.org", subject: "Passwort zurücksetzen", text: link })).toBe("logged");
      expect(info).toHaveBeenCalledTimes(1);
      expect(String(info.mock.calls[0]![0])).toContain("An: chefin@example.org");
      expect(String(info.mock.calls[0]![0])).toContain(link);

      expect(mail.mailCanBeSent()).toBe(false);
      expect(mail.mailIsLoggedForModeration()).toBe(true);
      // Die Hilfe für die Entwicklung (Link in der Oberfläche) gibt es im Betrieb nie.
      expect(mail.lastMailFor("chefin@example.org")).toBeUndefined();
    });
  });

  it("mit MAIL_LOG_LINKS=1 (nur für Tests) steht jede Nachricht im Protokoll, und die Oberfläche verhält sich wie mit Versand", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    await withEnv({ ...PRODUCTION, MAIL_LOG_LINKS: "1" }, async () => {
      const mail = await import("@/server/mail");
      expect(await mail.sendMail({ to: "mitglied@example.org", subject: "Passwort zurücksetzen", text: link })).toBe("logged");
      expect(String(info.mock.calls[0]![0])).toContain(`An: mitglied@example.org\n`);
      expect(String(info.mock.calls[0]![0])).toContain(link);
      expect(mail.mailCanBeSent()).toBe(true);
      expect(mail.mailIsLoggedForModeration()).toBe(false);
    });
    // Ohne die öffentliche Adresse entsteht auch damit kein Link.
    await withEnv({ NODE_ENV: "production", MAIL_LOG_LINKS: "1" }, async () => {
      expect((await import("@/server/mail")).mailCanBeSent()).toBe(false);
    });
    await withEnv({ ...PRODUCTION, SMTP_URL: "smtp://127.0.0.1:2525" }, async () => {
      expect((await import("@/server/mail")).mailCanBeSent()).toBe(true);
    });
    await withEnv({ NODE_ENV: "production", SMTP_URL: "smtp://127.0.0.1:2525" }, async () => {
      expect((await import("@/server/mail")).mailCanBeSent()).toBe(false);
    });
  });

  it("„Passwort vergessen“ behauptet ohne Versand keine E-Mail – und sagt allen dasselbe", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    makeUser("vergesslich", { passwordHash: quickHash("ein-langes-passwort") });
    await withEnv(PRODUCTION, async () => {
      const actions = await import("@/app/_actions/auth");
      fakeRequest({ client: "198.51.100.20" });
      const known = await actions.requestPasswordResetAction(initialFormState, form({ email: "vergesslich@example.org" }));
      const unknown = await actions.requestPasswordResetAction(initialFormState, form({ email: "niemand@example.org" }));
      // Kurz und für alle gleich: Was es mit dem Protokoll auf sich hat, steht schon über dem Formular
      // (dieselben Sätze stünden sonst nach dem Absenden dreimal auf der Seite).
      expect(known).toEqual({ ok: false, message: "Es wurde keine E-Mail verschickt.", values: { email: "vergesslich@example.org" } });
      expect({ ...unknown, values: undefined }).toEqual({ ...known, values: undefined });
    });
    // Ohne Adressen der Moderation zeigt die Seite kein Formular; wer die Action trotzdem erreicht, liest den ganzen Satz.
    await withEnv({ ...PRODUCTION, ADMIN_EMAILS: "" }, async () => {
      const actions = await import("@/app/_actions/auth");
      fakeRequest({ client: "198.51.100.22" });
      expect(await actions.requestPasswordResetAction(initialFormState, form({ email: "vergesslich@example.org" }))).toEqual({ ok: false, message: NOT_SET_UP, values: { email: "vergesslich@example.org" } });
    });
  });

  it("„Passwort vergessen“ arbeitet im Betrieb erst nach der Antwort: bis dahin geschieht mit und ohne Konto dasselbe", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const member = makeUser("nach_der_antwort", { passwordHash: quickHash("ein-langes-passwort") });
    const tokens = () => db.select().from(schema.authTokens).where(eq(schema.authTokens.userId, member.id)).all();
    await withEnv({ ...PRODUCTION, SMTP_URL: "smtp://127.0.0.1:2525", MAIL_FROM: "Thinkle <post@thinkle.example>" }, async () => {
      const actions = await import("@/app/_actions/auth");
      const expected = { ok: true, message: "Wenn es zu dieser Adresse ein Konto gibt, ist eine E-Mail mit einem Link unterwegs. Er gilt 60 Minuten.", devLink: undefined };

      fakeRequest({ client: "198.51.100.30" });
      expect(await actions.requestPasswordResetAction(initialFormState, form({ email: "nach_der_antwort@example.org" }))).toEqual(expected);
      // Die Antwort ist da – und noch ist weder ein Einmal-Wert gespeichert noch eine Nachricht gebaut.
      expect(afterResponse.work).toHaveLength(1);
      expect(tokens()).toEqual([]);
      expect(smtp.messages).toEqual([]);
      await runAfterResponse();
      expect(tokens()).toHaveLength(1);
      expect(smtp.messages).toMatchObject([{ to: "nach_der_antwort@example.org", text: expect.stringContaining("https://thinkle.example/passwort-zuruecksetzen/") }]);

      // Für eine Adresse ohne Konto: dieselbe Antwort, dieselbe aufgeschobene Arbeit – nur ohne Folgen.
      expect(await actions.requestPasswordResetAction(initialFormState, form({ email: "niemand@example.org" }))).toEqual(expected);
      expect(afterResponse.work).toHaveLength(1);
      await runAfterResponse();
      expect(smtp.messages).toHaveLength(1);

      // An der Grenze je Konto wird nichts mehr aufgeschoben; die Antwort bleibt dieselbe.
      for (let attempt = 2; attempt <= RATE.passwordResetPerAccount.limit; attempt += 1) {
        fakeRequest({ client: `198.51.100.${30 + attempt}` });
        await actions.requestPasswordResetAction(initialFormState, form({ email: "nach_der_antwort@example.org" }));
      }
      await runAfterResponse();
      fakeRequest({ client: "198.51.100.39" });
      expect(await actions.requestPasswordResetAction(initialFormState, form({ email: "nach_der_antwort@example.org" }))).toEqual(expected);
      expect(afterResponse.work).toEqual([]);
    });
    // Tests gegen das fertige Paket lesen den Link aus dem Protokoll (MAIL_LOG_LINKS): er steht dort, sobald die Arbeit lief.
    resetAllRateLimits();
    await withEnv({ ...PRODUCTION, MAIL_LOG_LINKS: "1" }, async () => {
      const actions = await import("@/app/_actions/auth");
      fakeRequest({ client: "198.51.100.40" });
      await actions.requestPasswordResetAction(initialFormState, form({ email: "nach_der_antwort@example.org" }));
      expect(info).not.toHaveBeenCalled();
      await runAfterResponse();
      expect(String(info.mock.calls[0]![0])).toMatch(/An: nach_der_antwort@example\.org[\s\S]*https:\/\/thinkle\.example\/passwort-zuruecksetzen\//);
    });
  });

  it("außerhalb des Betriebs wartet „Passwort vergessen“ auf den Link – die Oberfläche zeigt ihn gleich an", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    makeUser("gleich_da", { passwordHash: quickHash("ein-langes-passwort") });
    fakeRequest({ client: "198.51.100.45" });
    const state = await requestPasswordResetAction(initialFormState, form({ email: "gleich_da@example.org" }));
    expect(afterResponse.work).toEqual([]);
    expect(state.devLink).toMatch(/^http:\/\/localhost:3000\/passwort-zuruecksetzen\//);
  });

  it("ohne APP_ORIGIN entsteht im Betrieb aus einer gefälschten Anfrage kein Link: nichts geht hinaus, die Antwort bleibt für alle gleich", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const victim = makeUser("zielperson", { passwordHash: quickHash("ein-langes-passwort"), emailVerifiedAt: Date.now() });
    await withEnv({ NODE_ENV: "production", SMTP_URL: "smtp://127.0.0.1:2525", MAIL_FROM: "Thinkle <post@thinkle.example>" }, async () => {
      const actions = await import("@/app/_actions/auth");
      fakeRequest({ client: "198.51.100.21", host: "boese.example", forwardedHost: "boese2.example" });
      const known = await actions.requestPasswordResetAction(initialFormState, form({ email: "zielperson@example.org" }));
      const unknown = await actions.requestPasswordResetAction(initialFormState, form({ email: "niemand@example.org" }));
      expect(known).toEqual({ ok: false, message: NOT_SET_UP, values: { email: "zielperson@example.org" } });
      expect(unknown.message).toBe(known.message);
      await runAfterResponse();
    });
    expect(smtp.messages).toEqual([]);
    expect(info).not.toHaveBeenCalled();
    expect(jsonLines(errors)).toEqual([{ level: "error", msg: "mail.skipped", reason: "APP_ORIGIN fehlt" }]);
    expect(db.select().from(schema.authTokens).where(eq(schema.authTokens.userId, victim.id)).all()).toEqual([]);
  });

  it("„Erneut senden“ sagt ohne Versand ehrlich, dass keine E-Mail kommt", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const user = makeUser("unbestaetigt");
    const session = makeSession(user.id);
    await withEnv(PRODUCTION, async () => {
      const actions = await import("@/app/_actions/auth");
      fakeRequest({ sessionSecret: session.secret, cookieName: "__Host-sid" });
      const state = await actions.resendVerificationAction();
      expect(state.ok).toBe(false);
      expect(state.message).toContain(NOT_SET_UP);
      expect(state.devLink).toBeUndefined();
    });
  });
});

describe("Außerhalb des Betriebs bleibt alles wie bisher", () => {
  it("„Passwort vergessen“ und „Erneut senden“ zeigen den Link als Entwicklungshilfe", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const user = makeUser("entwicklung", { passwordHash: quickHash("ein-langes-passwort") });

    fakeRequest({ client: "198.51.100.30" });
    const reset = await requestPasswordResetAction(initialFormState, form({ email: "entwicklung@example.org" }));
    expect(reset).toMatchObject({ ok: true, message: "Wenn es zu dieser Adresse ein Konto gibt, ist eine E-Mail mit einem Link unterwegs. Er gilt 60 Minuten." });
    expect(reset.devLink).toMatch(/^http:\/\/localhost:3000\/passwort-zuruecksetzen\//);
    const nobody = await requestPasswordResetAction(initialFormState, form({ email: "niemand@example.org" }));
    expect(nobody).toEqual({ ok: true, message: reset.message, devLink: undefined });

    fakeRequest({ client: "198.51.100.30", sessionSecret: makeSession(user.id).secret });
    const resend = await resendVerificationAction();
    expect(resend).toMatchObject({ ok: true, message: "Die E-Mail mit dem Bestätigungslink ist unterwegs." });
    expect(resend.devLink).toMatch(/^http:\/\/localhost:3000\/email-bestaetigen\//);
  });
});
