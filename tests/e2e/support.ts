import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import type { BrowserContext, Frame, Locator, Page, Request, Response, Route } from "@playwright/test";

/**
 * Gemeinsame Hilfen für die Browser-Tests. Jeder Test legt seine eigenen Konten an (eindeutige
 * Namen), damit Tests einander nicht stören und in beliebiger Reihenfolge laufen können.
 */

/** Ordner der Datenbank, gegen die der getestete Server läuft (siehe playwright.config.ts). */
export const dataDir = process.env.E2E_DATA_DIR ?? ".e2e-data";

let counter = 0;

/** Eindeutiger Benutzername, z. B. „helene_k3x9a1“ (höchstens 24 Zeichen, nur a–z, 0–9, _). */
export function uniqueName(prefix = "test"): string {
  counter += 1;
  const random = Math.random().toString(36).slice(2, 7);
  return `${prefix.slice(0, 12)}_${random}${counter}`.toLowerCase();
}

function runScript(script: string, args: string[]): string {
  return execFileSync("npx", ["tsx", "--conditions=react-server", script, ...args], {
    env: { ...process.env, DATA_DIR: dataDir, NODE_ENV: "development" },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/**
 * Meldet den Browser als Mitglied an, ohne durch das Anmeldeformular zu gehen: legt das Konto an
 * (falls nötig) und setzt das Sitzungs-Cookie. Für alles, was nicht die Anmeldung selbst prüft.
 */
export async function signInAs(context: BrowserContext, username: string, options: { admin?: boolean } = {}): Promise<void> {
  const output = runScript("scripts/dev-session.ts", [username, ...(options.admin ? ["--admin"] : [])]).trim();
  const [name, ...rest] = output.split("=");
  const value = rest.join("=");
  if (!name || !value) throw new Error(`Unerwartete Ausgabe von dev-session: ${output}`);
  const baseURL = process.env.E2E_BASE_URL ?? "http://127.0.0.1:4500";
  await context.addCookies([{ name, value, url: baseURL, httpOnly: true, sameSite: "Lax" }]);
}

/** Ein Herzschlag der Seite (POST /api/pulse) – nicht der Abschied, den die vorige Seite beim Verlassen schickt. */
function isHeartbeat(request: Request): boolean {
  if (request.method() !== "POST" || new URL(request.url()).pathname !== "/api/pulse") return false;
  return !(request.postData() ?? "").includes('"leave"');
}

/**
 * Führt `navigate` aus (eine Adresse laden, neu laden) und wartet, bis die Skripte der neuen Seite laufen.
 *
 * Eine Seite ist zu sehen, bevor sie „lebt“: Was der Server geschickt hat, steht schon da; Menüeinträge,
 * Blätter, Dialoge und Schalter reagieren erst, wenn React die Seite übernommen hat. Ein Test, der gleich
 * nach dem Laden klickt, trifft sonst manchmal ins Leere. Das Zeichen dafür ist der erste Herzschlag der
 * neuen Seite: Der Baustein dafür steht ganz außen im Layout, sein Effekt läuft nach allen anderen der Seite.
 * Kein Warten auf Zeit und kein Wiederholen von Klicks – beides verdeckte, wenn ein Bedienelement wirklich
 * nicht reagiert.
 *
 * Nur für ganze Seiten mit Skripten: nicht ohne JavaScript, nicht für Feeds oder Dateien und nicht nach einem
 * Klick auf einen Link der Seite (der lädt nichts neu). Ein Sprung innerhalb derselben Seite (`page.goto` mit
 * nur einem anderen `#anker`) lädt ebenfalls nichts neu – dafür `page.goto` direkt benutzen; hier gäbe es einen Fehler.
 */
export async function whenAlive<T>(page: Page, navigate: () => Promise<T>): Promise<T> {
  // Ein neues Dokument: erst die Anfrage danach, dann sein Einzug in den Rahmen. Ein Sprung zu einem Anker
  // meldet nur das zweite – und zählt darum nicht.
  let requested = false;
  let committed = false;
  const onRequest = (request: Request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) requested = true;
  };
  const onNavigated = (frame: Frame) => {
    if (requested && frame === page.mainFrame()) committed = true;
  };
  page.on("request", onRequest);
  page.on("framenavigated", onNavigated);
  // Erst ab dem neuen Dokument zählen: ein Herzschlag der alten Seite sagt nichts über die neue.
  const alive = page.waitForRequest((request) => committed && isHeartbeat(request));
  alive.catch(() => {});
  try {
    const result = await navigate();
    if (!committed) throw new Error("whenAlive: Es wurde keine neue Seite geladen (Sprung innerhalb derselben Seite?). Hier page.goto() direkt benutzen.");
    await alive;
    return result;
  } finally {
    page.off("request", onRequest);
    page.off("framenavigated", onNavigated);
  }
}

/** Lädt eine Seite und wartet, bis ihre Skripte laufen (siehe `whenAlive`). */
export function openPage(page: Page, path: string): Promise<Response | null> {
  return whenAlive(page, () => page.goto(path));
}

/** Lädt die Seite neu und wartet, bis ihre Skripte wieder laufen (siehe `whenAlive`). */
export function reloadPage(page: Page): Promise<Response | null> {
  return whenAlive(page, () => page.reload());
}

/**
 * Der Auslöser des Kontomenüs, der gerade zu sehen ist: am Telefon das Profilbild in der oberen
 * Leiste (heißt „Konto von <Name>“), am Mac die Zeile mit dem Namen unten in der Navigation (heißt
 * so, wie sie aussieht: „<Name> Konto und Darstellung“).
 */
export function accountMenu(page: Page): Locator {
  return page.locator("summary[aria-label^='Konto von']:visible, .rail__foot summary:visible").first();
}

/** Spielt die Beispielinhalte ein (fiktive Köpfe, Thinkles, Essays). Mehrfaches Aufrufen schadet nicht. */
export function seedDemoContent(): void {
  runScript("scripts/seed.ts", []);
}

/**
 * Legt ein langes Gespräch direkt in der Datenbank des getesteten Servers an: eine Thinkle von
 * `author` und `replies` Antworten von `replier` darauf („Antwort 1 von …“ ist die älteste). Die
 * Konten entstehen dabei, falls es sie noch nicht gibt.
 */
export function insertConversation(options: { author: string; replier: string; replies: number }): { rootId: string; replyIds: string[] } {
  return JSON.parse(runScript("tests/e2e/fixtures.ts", ["conversation", options.author, options.replier, String(options.replies)])) as { rootId: string; replyIds: string[] };
}

/**
 * Legt `count` neue Konten an, die `username` folgen (`folgende`) oder denen `username` folgt
 * (`folgt`). Gibt ihre Benutzernamen in der Reihenfolge der Liste zurück: wer zuletzt dazukam, zuerst.
 */
export function insertFollows(username: string, side: "folgende" | "folgt", count: number): string[] {
  return (JSON.parse(runScript("tests/e2e/fixtures.ts", ["follows", username, side, String(count)])) as { usernames: string[] }).usernames;
}

/**
 * Legt ein Gespräch für die Köpfe der Karten an: Antworten eines Kontos mit dem Anzeigenamen `displayName` als
 * Text und als Audio (fünf Tage alt), eine aus dem Vorjahr und einen freigegebenen KI-Beitrag (Gegenrede).
 * Jeder Beitrag trägt das Wort `word` – darüber findet ihn die Suche.
 */
export function insertCardHeads(displayName: string): { rootId: string; word: string; username: string; replies: { text: string; audio: string; lastYear: string; agent: string } } {
  return JSON.parse(runScript("tests/e2e/fixtures.ts", ["heads", displayName])) as ReturnType<typeof insertCardHeads>;
}

/**
 * Legt Inhalte aus langen Wörtern ohne Leerzeichen an, überall dort, wo ein Mitglied Text hinterlässt: ein Konto mit
 * einem Namen aus 50 Buchstaben (`username`, `name`), das `viewer` folgt, Resonanz gibt und antwortet (`replyId`), ein
 * Thema mit langem Namen (`topicSlug`) und darin Thinkles, die mit einer Adresse oder einem sehr langen Wort beginnen
 * (`fieldIds`), eine Thinkle aus einem einzigen Wort (`bubbleId`), einen ausgeblendeten Beitrag von `viewer` mit einem
 * Grund ohne Leerzeichen (`hiddenId`) und eine Meldung gegen das Konto. `admin` muss schon als Moderation angemeldet
 * worden sein (`signInAs(…, { admin: true })`).
 */
export function insertLongWords(options: { viewer: string; admin: string }): {
  username: string;
  name: string;
  topicSlug: string;
  topicName: string;
  bubbleId: string;
  replyId: string;
  hiddenId: string;
  fieldIds: string[];
  /** eine Thinkle und eine Antwort (unter `bubbleId`) mit 60 koreanischen Anlauten am Stück, am Reiniger vorbei gespeichert */
  chainIds: string[];
} {
  return JSON.parse(runScript("tests/e2e/fixtures.ts", ["longwords", options.viewer, options.admin])) as ReturnType<typeof insertLongWords>;
}

/**
 * Legt den Anfang des Stroms „Neu“ für die Tests zur gemerkten Liste an (die neuesten Beiträge, in dieser Reihenfolge):
 * 22 Thinkles von `stays`, ein Essay von `reader`, 3 Thinkles von `leaves`, 6 weitere von `stays`. Die erste Seite (20)
 * gehört so ganz `stays`; der Essay und die Beiträge von `leaves` kommen erst mit „Mehr laden“. Die 28 Thinkles von
 * `stays` (`stayIds`, in der Reihenfolge des Stroms) liegen außerdem in der Bibliothek von `reader`.
 */
export function insertStream(options: { stays: string; leaves: string; reader: string }): { stayIds: string[]; leaveIds: string[]; essay: { id: string; slug: string } } {
  return JSON.parse(runScript("tests/e2e/fixtures.ts", ["stream", options.stays, options.leaves, options.reader])) as ReturnType<typeof insertStream>;
}

/** Die Moderation greift ein, während der Test läuft: blendet einen Beitrag aus (`hide`, Kennung) oder sperrt ein Konto (`suspend`, Benutzername). */
export function moderate(what: "hide" | "suspend", target: string): void {
  runScript("tests/e2e/fixtures.ts", ["moderate", what, target]);
}

/**
 * Um wie viele Pixel ist die Seite breiter als das Fenster? 0 heißt: nichts rollt seitwärts.
 *
 * Gemessen wird gegen die feste Breite des Layouts – die Breite von `<body>`, höchstens die gesetzte Breite des
 * Fensters –, nie gegen `window.innerWidth`: Im Telefon-Profil wächst `innerWidth` mit dem Inhalt mit (der Browser
 * verkleinert die Seite), „scrollWidth <= innerWidth“ kann dort nie fehlschlagen.
 */
export async function sidewaysOverflow(page: Page): Promise<number> {
  const viewport = page.viewportSize()?.width ?? Number.MAX_SAFE_INTEGER;
  return page.evaluate((limit) => Math.max(0, Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - Math.min(limit, document.body.clientWidth)), viewport);
}

/** Was vom Kopf einer Karte (`.post__head`) zu sehen ist – gemessen im Browser, siehe `cardHeads()`. */
export type CardHead = {
  /** Kennung des Beitrags (aus `id="beitrag-…"`), bei Treffern der Suche leer */
  postId: string;
  name: string;
  /** wie viele Zeichen des Namens ganz zu sehen sind */
  nameShown: number;
  time: string;
  timeTitle: string | null;
  /** die Wörter des Kennzeichens (auch wenn sie gerade nicht zu sehen sind) */
  kind: string | null;
  kindLabel: string | null;
  /** „whole“: die Wörter stehen ganz da, „gone“: gar nicht, „cut“: angeschnitten (das darf nie sein) */
  kindText: "whole" | "gone" | "cut" | null;
  /** das Symbol des Kennzeichens liegt ganz im Kennzeichen */
  kindIcon: boolean | null;
  /** Abstand des Kennzeichens zum rechten Rand des Kopfes */
  kindRight: number | null;
  height: number;
  demo: boolean;
  moreTop: number | null;
  moreRight: number | null;
  /** Teile, die übereinander liegen, z. B. „zeit×kennzeichen 58px“ */
  overlaps: string[];
};

/** Misst die Köpfe der Karten, auf die `selector` passt (Name, Zeit, Kennzeichen, „Mehr“). */
export async function cardHeads(page: Page, selector: string): Promise<CardHead[]> {
  await page.evaluate(() => document.fonts.ready);
  return page.locator(selector).evaluateAll((nodes) =>
    nodes.map((head) => {
      const box = head.getBoundingClientRect();
      const who = head.querySelector(".who");
      const name = head.querySelector(".who__name");
      const age = head.querySelector(".post__age");
      const time = head.querySelector(".post__age time, time.post__age");
      const kind = head.querySelector(".post__kind");
      const more = head.querySelector(".post__more");
      const inside = (inner: DOMRect, outer: DOMRect) => inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5 && inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5;
      // Zeichen des Namens, die links vom rechten Rand seines Kastens enden
      let nameShown = 0;
      const letters = name?.firstChild;
      if (name && letters && letters.nodeType === Node.TEXT_NODE) {
        const edge = name.getBoundingClientRect().right + 0.5;
        const range = document.createRange();
        for (let index = 1; index <= (letters.textContent ?? "").length; index++) {
          range.setStart(letters, 0);
          range.setEnd(letters, index);
          if (range.getBoundingClientRect().right > edge) break;
          nameShown = index;
        }
      }
      let kindText: "whole" | "gone" | "cut" | null = null;
      let kindIcon: boolean | null = null;
      if (kind) {
        const kindBox = kind.getBoundingClientRect();
        const icon = kind.querySelector(".ico, .badge");
        kindIcon = icon ? inside(icon.getBoundingClientRect(), kindBox) : null;
        const words = kind.querySelector(".post__kindtext");
        if (words) {
          const wordsBox = words.getBoundingClientRect();
          const apart = wordsBox.width === 0 || wordsBox.right <= kindBox.left + 0.5 || wordsBox.left >= kindBox.right - 0.5 || wordsBox.bottom <= kindBox.top + 0.5 || wordsBox.top >= kindBox.bottom - 0.5;
          kindText = apart ? "gone" : inside(wordsBox, kindBox) ? "whole" : "cut";
        }
      }
      const parts: [string, DOMRect][] = [];
      if (who) parts.push(["name", who.getBoundingClientRect()]);
      if (age) parts.push(["zeit", age.getBoundingClientRect()]);
      if (kind) parts.push(["kennzeichen", kind.getBoundingClientRect()]);
      if (more) parts.push(["mehr", more.getBoundingClientRect()]);
      const overlaps: string[] = [];
      parts.forEach(([firstName, a], first) => {
        for (const [secondName, b] of parts.slice(first + 1)) {
          const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
          const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (across > 0.5 && down > 0.5) overlaps.push(`${firstName}×${secondName} ${Math.round(across)}px`);
        }
      });
      const moreBox = more?.getBoundingClientRect();
      return {
        postId: (head.closest("article")?.id ?? "").replace(/^beitrag-/, ""),
        name: name?.textContent ?? "",
        nameShown,
        time: time?.textContent ?? "",
        timeTitle: time?.getAttribute("title") ?? null,
        kind: kind ? (kind.querySelector(".post__kindtext")?.textContent ?? kind.textContent ?? "").trim() : null,
        kindLabel: kind?.getAttribute("aria-label") ?? null,
        kindText,
        kindIcon,
        kindRight: kind ? Math.round(box.right - kind.getBoundingClientRect().right) : null,
        height: Math.round(box.height),
        demo: head.querySelector(".post__demo") !== null,
        moreTop: moreBox ? Math.round(moreBox.top - box.top) : null,
        moreRight: moreBox ? Math.round(moreBox.right - box.right) : null,
        overlaps,
      };
    }),
  );
}

/**
 * Der Pfad des Links aus einer E-Mail der Plattform. Beim Entwickeln zeigt die Seite den Link als
 * Hilfe an (`data-testid="dev-link"`). Im Betrieb erscheint er dort nie; ohne Mailversand steht die
 * Nachricht dann nur im Protokoll des Servers. Läuft der Test gegen ein fertiges Paket, liest er
 * sie dort: `E2E_SERVER_LOG=<Datei mit der Ausgabe des Servers>`.
 *
 * `count`: die wievielte Nachricht mit einem solchen Link an diese Adresse gemeint ist (Standard 1).
 */
export async function mailLink(page: Page, options: { to: string; contains: string; count?: number }): Promise<string> {
  const logFile = process.env.E2E_SERVER_LOG;
  if (!logFile) {
    const href = await page.getByTestId("dev-link").getAttribute("href");
    if (!href?.includes(options.contains)) throw new Error(`Unerwarteter Link aus der E-Mail: ${href}`);
    return new URL(href, page.url()).pathname;
  }
  const wanted = options.count ?? 1;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const links = readFileSync(logFile, "utf8")
      .split("[E-Mail nicht versendet")
      .filter((mail) => mail.includes(`An: ${options.to}\n`))
      .flatMap((mail) => mail.match(/https?:\/\/\S+/g) ?? [])
      .filter((url) => url.includes(options.contains));
    const link = links[wanted - 1];
    if (link) return new URL(link).pathname;
    await page.waitForTimeout(250);
  }
  throw new Error(`Keine E-Mail an ${options.to} mit einem Link auf ${options.contains} im Protokoll gefunden.`);
}

/** Die Meldung eines Formulars, dessen Absenden den Server nicht erreicht hat. */
export const CONNECTION_FAILED = "Das hat gerade nicht geklappt. Prüf deine Verbindung und versuch es noch einmal.";

function isServerAction(request: { method(): string; headers(): Record<string, string> }): boolean {
  return request.method() === "POST" && Boolean(request.headers()["next-action"]);
}

/**
 * Tut so, als sei inzwischen eine neue Version eingespielt: Jede Server Action dieser Seite trägt
 * ab jetzt eine Kennung, die der Server nicht kennt – er antwortet wie nach einem Release mit 409.
 * Der Rückgabewert stellt den alten Zustand wieder her.
 */
export async function makeActionsStale(page: Page): Promise<() => Promise<void>> {
  const handler = async (route: Route) => {
    const request = route.request();
    if (!isServerAction(request)) return route.continue();
    return route.continue({ headers: { ...request.headers(), "next-action": `40${"ab".repeat(20)}` } });
  };
  await page.route("**/*", handler);
  return () => page.unroute("**/*", handler);
}

/**
 * Die Antwort der nächsten Server Action dieser Seite – vor dem Klick anlegen, danach abwarten:
 *
 *   const saved = actionAnswered(page);
 *   await button.click();
 *   await saved;
 *
 * Für Bedienelemente, die sofort umschalten und erst im Hintergrund speichern (Resonanz, Folgen): Wer
 * danach neu lädt, wartet so auf den Server statt auf die Uhr.
 */
export function actionAnswered(page: Page): Promise<Response> {
  return page.waitForResponse((response) => isServerAction(response.request()));
}

/** Hält jede Server Action dieser Seite `ms` Millisekunden auf – so lässt sich sehen, was währenddessen gilt. */
export async function slowActions(page: Page, ms: number): Promise<() => Promise<void>> {
  const handler = async (route: Route) => {
    if (isServerAction(route.request())) await new Promise((resolve) => setTimeout(resolve, ms));
    return route.continue();
  };
  await page.route("**/*", handler);
  return () => page.unroute("**/*", handler);
}

/** Fehler der Konsole ohne das, was ein Test ohne Netz und mit veralteter Seite selbst auslöst. */
export function withoutConnectionNoise(problems: string[]): string[] {
  return problems.filter((problem) => !/ERR_INTERNET_DISCONNECTED|ERR_FAILED|status of 409|Failed to fetch/.test(problem));
}

/** Sammelt Fehler aus der Browser-Konsole und Verstöße gegen die Content-Security-Policy. */
export function watchForProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`Fehler auf der Seite: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") problems.push(`Konsole: ${message.text()}`);
  });
  return problems;
}
