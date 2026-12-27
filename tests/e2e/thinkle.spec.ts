import { expect, test, type Page } from "@playwright/test";

import { CONNECTION_FAILED, accountMenu, makeActionsStale, signInAs, uniqueName, watchForProblems, withoutConnectionNoise } from "./support";

/**
 * Eine Thinkle erstellen: als Text aus dem Blatt, als Audio und Video auf /neu, als Antwort –
 * und was Gäste stattdessen erleben. Mikrofon und Kamera sind im Test-Browser Attrappen
 * (playwright.config.ts).
 */

/** Vorab geladene Seiten anderer Bereiche zählen nicht. */
function expectNoProblems(problems: string[]): void {
  expect(problems.filter((problem) => !problem.includes("_rsc=") && !problem.includes("404"))).toEqual([]);
}

/** Das Bedienelement, das den Composer öffnet: am iPhone das „+“ der Tab-Leiste, am Mac „Neue Thinkle“ links. */
function createLink(page: Page) {
  return page.getByRole("navigation", { name: "Hauptnavigation" }).or(page.getByRole("banner")).getByRole("link", { name: "Neue Thinkle" }).first();
}

/**
 * Lädt eine Seite und wartet, bis ihre Skripte laufen. Davor ist „+“ ein gewöhnlicher Link auf /neu
 * (so bleibt er ohne JavaScript bedienbar); erst danach öffnet er das Blatt. Das Zeichen dafür ist
 * der erste Herzschlag (POST /api/pulse): Er geht hinaus, sobald die Seite im Browser lebt.
 */
async function openPage(page: Page, path: string): Promise<void> {
  const alive = page.waitForRequest((request) => request.method() === "POST" && new URL(request.url()).pathname === "/api/pulse");
  await page.goto(path);
  await alive;
}

/** Wechselt über die Hauptnavigation zu den Themen – ohne Neuladen, also mit einem zweiten Eintrag im Verlauf. */
async function goToTopics(page: Page): Promise<void> {
  await page.getByRole("navigation", { name: "Hauptnavigation" }).getByRole("link", { name: "Themen", exact: true }).click();
  await page.waitForURL(/\/themen$/);
  await expect(page.getByRole("heading", { level: 1, name: "Themen" })).toBeVisible();
}

/** Die Stelle im Verlauf des Browsers (Chromium kennt sie): Das offene Blatt liegt genau einen Eintrag über seiner Seite. */
function historyIndex(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { navigation: { currentEntry: { index: number } } }).navigation.currentEntry.index);
}

/** Sammelt, welche Aufnahmen der Browser auf dem Server löschen lässt. */
function watchDeletedMedia(page: Page): string[] {
  const deleted: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "DELETE" && request.url().includes("/api/media/")) deleted.push(new URL(request.url()).pathname);
  });
  return deleted;
}

/**
 * Misst in der Seite, ob das Textfeld des Blatts seinen Fokus im selben Zug bekommt wie der Klick, der
 * das Blatt öffnet: Jeder Klick setzt ein Zeichen, das der nächste Zug (setTimeout 0) wieder löscht.
 * Safari am iPhone zeigt die Tastatur nur für einen Fokus, der so – innerhalb der Berührung – kommt.
 * Vor `page.goto` aufrufen; `focusLog` liefert je Fokus im Blatt `true` (im selben Zug) oder `false`.
 */
async function watchFocusTiming(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const probe = { inClick: false, log: [] as boolean[] };
    (window as unknown as { focusProbe: typeof probe }).focusProbe = probe;
    window.addEventListener(
      "click",
      () => {
        probe.inClick = true;
        setTimeout(() => {
          probe.inClick = false;
        }, 0);
      },
      true,
    );
    window.addEventListener(
      "focusin",
      (event) => {
        if (event.target instanceof HTMLTextAreaElement && event.target.closest("dialog")) probe.log.push(probe.inClick);
      },
      true,
    );
  });
}

function focusLog(page: Page): Promise<boolean[]> {
  return page.evaluate(() => (window as unknown as { focusProbe: { log: boolean[] } }).focusProbe.log);
}

/**
 * Lässt die Seite im selben Augenblick etwas tun, in dem eine Aufnahme beginnt: gleich nachdem der
 * Rekorder des Browsers gestartet ist – bevor die Oberfläche das nächste Mal gezeichnet hat. So genau
 * trifft kein Finger; ein voll ausgelasteter Rechner aber schon (daher kam der Fehler).
 * Vor `page.goto` aufrufen; danach `window.atRecordingStart = () => …` in der Seite setzen.
 */
async function hookRecordingStart(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const start = MediaRecorder.prototype.start;
    MediaRecorder.prototype.start = function (this: MediaRecorder, ...args: [number?]) {
      start.apply(this, args);
      queueMicrotask(() => (window as unknown as { atRecordingStart?: () => void }).atRecordingStart?.());
    };
  });
}

/** Teilt auf /neu eine Text-Thinkle und liefert ihre Kennung. */
async function shareText(page: Page, text: string): Promise<string> {
  await page.goto("/neu");
  await page.getByRole("textbox", { name: "Dein Gedanke" }).fill(text);
  await page.getByRole("button", { name: "Teilen" }).click();
  await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
  return new URL(page.url()).pathname.split("/").pop() ?? "";
}

/** Eine kurze WAV-Datei mit einem Ton – der Server wandelt sie um wie jede Aufnahme. */
function wavTone(seconds: number): Buffer {
  const rate = 16_000;
  const data = Buffer.alloc(rate * seconds * 2);
  for (let index = 0; index < rate * seconds; index++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * index) / rate) * 12_000), index * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** Teilt auf /neu eine Audio-Thinkle aus einer gewählten Datei und liefert ihre Kennung. */
async function shareAudioFile(page: Page, caption: string, seconds: number): Promise<string> {
  await page.goto("/neu");
  // Erst wenn der Umschalter reagiert, ist die Seite bereit für die Dateiwahl.
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  await expect(page.getByRole("button", { name: "Audio", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.locator(".mrec--audio input[type=file]").setInputFiles({ name: "ton.wav", mimeType: "audio/wav", buffer: wavTone(seconds) });
  await page.getByRole("textbox", { name: "Worum geht es?" }).fill(caption);
  await expect(page.getByText("Bereit zum Teilen")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Teilen" }).click();
  await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
  return new URL(page.url()).pathname.split("/").pop() ?? "";
}

test.describe("Thinkle erstellen", () => {
  test("Text aus dem Blatt teilen: die neue Blase wächst ins Feld, der Strom beginnt mit ihr – auch unter „Neu“", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("texterin"));
    const mark = uniqueName("t");
    const text = `Widerspruch ${mark} braucht ein Gedanke, sonst bleibt er eine Meinung.`;

    // Der Denkraum eines neuen Mitglieds: Reiter „Für dich“, noch still.
    await openPage(page, "/");
    await expect(page.getByRole("navigation", { name: "Auswahl im Denkraum" }).filter({ visible: true }).getByRole("link", { name: "Für dich" })).toHaveAttribute("aria-current", "page");
    const field = page.getByRole("list", { name: /Thinkles als Blasen/ });
    await expect(field.getByRole("link", { name: new RegExp(mark) })).toHaveCount(0);

    await createLink(page).click();
    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(/\/$/);

    const input = sheet.getByRole("textbox", { name: "Dein Gedanke" });
    await expect(input).toBeFocused();
    await input.fill(text);
    await sheet.getByRole("button", { name: "Teilen" }).click();

    await expect(sheet).toBeHidden();
    const toast = page.locator(".toast").filter({ hasText: "Geteilt" });
    await expect(toast).toBeVisible();
    await expect(toast.getByRole("link", { name: "Ansehen" })).toHaveAttribute("href", /^\/t\/[A-Za-z0-9_-]+$/);

    // Ohne Neuladen, auf dem Reiter, auf dem man ist: die eigene Thinkle steht als Blase im Feld …
    await expect(field.getByRole("link", { name: new RegExp(mark) })).toBeVisible();
    // … und der Strom beginnt mit ihr (am iPhone liegt er hinter „Strom“).
    await page.goto("/?ansicht=strom");
    const stream = page.locator(".stream > article");
    await expect(stream.first()).toContainText(text);
    await expect(stream.filter({ hasText: mark })).toHaveCount(1);
    // Wer noch niemandem folgt, behält die Einladung, Themen und Köpfe zu wählen.
    await expect(page.getByRole("heading", { name: "Dein Denkraum ist noch still." })).toBeVisible();

    await page.goto("/?tab=neu&ansicht=strom");
    await expect(page.locator("article").filter({ hasText: text }).first()).toBeVisible();
    expectNoProblems(problems);
  });

  test("Teilen im Funkloch und nach einer neuen Version: Blatt und Text bleiben, eine Meldung sagt, was zu tun ist", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("funkloch"));
    const text = `Ein Gedanke aus dem Funkloch, der nicht verloren gehen darf. ${uniqueName("t")}`;

    await openPage(page, "/");
    await createLink(page).click();
    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    const field = sheet.getByRole("textbox", { name: "Dein Gedanke" });
    await field.fill(text);

    // Kein Netz – nur für diesen einen Klick. Früher ersetzte die Fehlerseite hier die ganze Plattform.
    await context.setOffline(true);
    await sheet.getByRole("button", { name: "Teilen" }).click();
    await expect(sheet.getByRole("alert")).toHaveText(CONNECTION_FAILED);
    await expect(sheet).toBeVisible();
    await expect(field).toHaveValue(text);
    await expect(page.getByRole("heading", { level: 1, name: "Denkraum" })).toBeAttached();
    await context.setOffline(false);

    // Die Seite ist älter als der Server (neue Version eingespielt): er kennt die Action nicht mehr.
    const fresh = await makeActionsStale(page);
    await sheet.getByRole("button", { name: "Teilen" }).click();
    await expect(sheet.getByRole("alert")).toHaveText("Thinkle wurde gerade aktualisiert. Lade die Seite neu – dein Text bleibt bis dahin hier stehen.");
    await expect(field).toHaveValue(text);
    await fresh();

    // Mit Netz geht dasselbe Blatt durch, ohne dass etwas neu getippt wird (hier per Tastatur).
    await field.press("ControlOrMeta+Enter");
    await expect(sheet).toBeHidden();
    await expect(page.locator(".toast").filter({ hasText: "Geteilt" })).toBeVisible();
    await page.goto("/?tab=neu&ansicht=strom");
    await expect(page.locator("article").filter({ hasText: text })).toHaveCount(1);
    expectNoProblems(withoutConnectionNoise(problems));
  });

  test("Blatt: Schließen fragt nach, Geschriebenes bleibt für später", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("zoegernd"));
    await openPage(page, "/");

    const opener = createLink(page);
    await opener.click();
    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    const field = sheet.getByRole("textbox", { name: "Dein Gedanke" });
    await field.fill("Noch nicht fertig gedacht");

    // Escape schließt nicht einfach: erst die Rückfrage.
    await page.keyboard.press("Escape");
    const question = page.getByRole("dialog", { name: "Verwerfen?" });
    await expect(question).toBeVisible();
    await question.getByRole("button", { name: "Später weiterschreiben" }).click();
    await expect(sheet).toBeHidden();
    await expect(opener).toBeFocused();

    // Wieder geöffnet, steht der Text noch da.
    await opener.click();
    await expect(field).toHaveValue("Noch nicht fertig gedacht");

    // Verwerfen leert den Composer.
    await sheet.getByRole("button", { name: "Schließen" }).click();
    await question.getByRole("button", { name: "Verwerfen" }).click();
    await expect(sheet).toBeHidden();
    await opener.click();
    await expect(field).toHaveValue("");

    // Leer schließt er ohne Rückfrage.
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(question).toBeHidden();
    expectNoProblems(problems);
  });

  test("Blatt: Das Textfeld hat bei jedem Öffnen den Fokus, nicht nur beim ersten", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("nochmal"));
    await openPage(page, "/");

    const opener = createLink(page);
    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    const field = sheet.getByRole("textbox", { name: "Dein Gedanke" });

    // Erstes Öffnen: Der Composer wird dabei erst geladen und erscheint im schon offenen Fenster.
    await opener.click();
    await expect(field).toBeFocused();
    await sheet.getByRole("button", { name: "Schließen" }).click();
    await expect(sheet).toBeHidden();
    await expect(opener).toBeFocused();

    // Jedes weitere Öffnen: Composer und Fenster erscheinen im selben Augenblick. Im fertigen Paket
    // lief der Fokus des Composers dabei früher in das noch geschlossene Fenster und blieb auf
    // „Schließen“ stehen (beim Entwickeln fiel es nicht auf: dort laufen Effekte zweimal).
    for (const close of ["Escape", "Schließen"] as const) {
      await opener.click();
      await expect(field).toBeFocused();
      if (close === "Escape") await page.keyboard.press("Escape");
      else await sheet.getByRole("button", { name: close }).click();
      await expect(sheet).toBeHidden();
      await expect(opener).toBeFocused();
    }
    expectNoProblems(problems);
  });

  test("Blatt: Ist der Composer vorgewärmt, kommt der Fokus im selben Zug wie der Tipp – beim ersten Öffnen wie bei jedem weiteren", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("sofort"));
    await watchFocusTiming(page);
    await openPage(page, "/");
    // Vorwärmen: 2,5 Sekunden nach dem Start lädt die Seite den Code des Composers. Danach ist das Netz still.
    await page.waitForTimeout(3000);
    await page.waitForLoadState("networkidle");

    const opener = createLink(page);
    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    const field = sheet.getByRole("textbox", { name: "Dein Gedanke" });

    // Erstes Öffnen: kein Platzhalter mehr dazwischen, das Feld hat den Fokus noch im Klick.
    await opener.click();
    await expect(field).toBeFocused();
    expect(await focusLog(page)).toEqual([true]);
    await sheet.getByRole("button", { name: "Schließen" }).click();
    await expect(sheet).toBeHidden();
    await expect(opener).toBeFocused();

    // Und jedes weitere.
    await opener.click();
    await expect(field).toBeFocused();
    expect(await focusLog(page)).toEqual([true, true]);
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await opener.click();
    await expect(field).toBeFocused();
    expect(await focusLog(page)).toEqual([true, true, true]);
    expectNoProblems(problems);
  });

  test("Blatt: Vor dem Vorwärmen zeigt es den Platzhalter, dann den Composer – mit Fokus im Feld", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("frueh"));
    await watchFocusTiming(page);
    await openPage(page, "/");
    // Der Code des Composers ist noch nicht geladen (das Vorwärmen beginnt erst nach 2,5 Sekunden) – und kommt hier langsam.
    await page.route("**/_next/static/**/*.js", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return route.continue();
    });

    const opener = createLink(page);
    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    const field = sheet.getByRole("textbox", { name: "Dein Gedanke" });

    await opener.click();
    await expect(sheet.getByRole("status").filter({ hasText: "Der Composer wird geladen" })).toBeAttached();
    await expect(field).toBeFocused();
    // Der Fokus kam nach dem Laden, also nach dem Klick – das Feld hat ihn trotzdem.
    expect(await focusLog(page)).toEqual([false]);
    await page.unroute("**/_next/static/**/*.js");
    await field.fill("Früh getippt");
    await expect(field).toHaveValue("Früh getippt");

    // Geschlossen und wieder geöffnet: Jetzt ist der Code da, der Fokus kommt im Klick.
    await sheet.getByRole("button", { name: "Schließen" }).click();
    await page.getByRole("dialog", { name: "Verwerfen?" }).getByRole("button", { name: "Später weiterschreiben" }).click();
    await expect(sheet).toBeHidden();
    await opener.click();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("Früh getippt");
    expect(await focusLog(page)).toEqual([false, true]);
    expectNoProblems(problems);
  });

  test("Blatt: „Zurück“ schließt das Blatt, nicht die Seite – Geschriebenes bleibt gemerkt", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("wischend"));
    await openPage(page, "/");
    await goToTopics(page);
    const onPage = await historyIndex(page);

    const opener = createLink(page);
    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    const field = sheet.getByRole("textbox", { name: "Dein Gedanke" });
    const question = page.getByRole("dialog", { name: "Verwerfen?" });

    // Das offene Blatt hat genau einen eigenen Eintrag – mit derselben Adresse.
    await opener.click();
    await expect(field).toBeFocused();
    await expect.poll(() => historyIndex(page)).toBe(onPage + 1);
    await expect(page).toHaveURL(/\/themen$/);

    // Leer: „Zurück“ (am iPhone das Wischen vom Rand) schließt das Blatt, die Seite bleibt.
    await page.goBack();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/\/themen$/);
    await expect(page.getByRole("heading", { level: 1, name: "Themen" })).toBeVisible();
    expect(await historyIndex(page)).toBe(onPage);

    // „Vorwärts“ holt das Blatt nicht zurück; wieder geöffnet, entsteht kein zweiter Eintrag.
    await page.goForward();
    await expect(page).toHaveURL(/\/themen$/);
    await expect(sheet).toBeHidden();
    await opener.click();
    await expect(field).toBeFocused();
    expect(await historyIndex(page)).toBe(onPage + 1);

    // Mit Text: „Zurück“ schließt ohne Rückfrage, beim nächsten Öffnen steht er wieder da.
    await field.fill("Halb gedacht, dann zurückgewischt");
    await page.goBack();
    await expect(sheet).toBeHidden();
    await expect(question).toBeHidden();
    await expect(page).toHaveURL(/\/themen$/);
    await opener.click();
    await expect(field).toHaveValue("Halb gedacht, dann zurückgewischt");
    await expect.poll(() => historyIndex(page)).toBe(onPage + 1);

    // Mit X geschlossen, nimmt das Blatt seinen Eintrag wieder mit: „Zurück“ führt zur Seite davor.
    await sheet.getByRole("button", { name: "Schließen" }).click();
    await question.getByRole("button", { name: "Verwerfen" }).click();
    await expect(sheet).toBeHidden();
    await expect.poll(() => historyIndex(page)).toBe(onPage);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(sheet).toBeHidden();
    expectNoProblems(problems);
  });

  test("Blatt: „Zurück“ mit einer Aufnahme fragt nach – Abbrechen behält sie, Verwerfen löscht sie auf dem Server", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("aufnehmend"));
    const deleted = watchDeletedMedia(page);
    await openPage(page, "/");
    await goToTopics(page);
    const onPage = await historyIndex(page);

    await createLink(page).click();
    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    const question = page.getByRole("dialog", { name: "Verwerfen?" });
    await sheet.getByRole("button", { name: "Audio", exact: true }).click();
    await sheet.getByRole("button", { name: "Aufnahme starten" }).click();
    await expect(sheet.getByText("Aufnahme läuft", { exact: true })).toBeVisible();

    // Schon während der Aufnahme: „Zurück“ wechselt nicht die Seite, sondern fragt wie X und Escape.
    await page.goBack();
    await expect(question).toBeVisible();
    await expect(question).toContainText("Deine Aufnahme ist noch nicht geteilt.");
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(/\/themen$/);
    await question.getByRole("button", { name: "Zurück zur Aufnahme" }).click();
    await expect(question).toBeHidden();
    await page.waitForTimeout(1500);
    await sheet.getByRole("button", { name: "Aufnahme stoppen" }).click();
    await expect(sheet.getByText("Bereit zum Teilen")).toBeVisible({ timeout: 60_000 });

    // Fertig aufgenommen: dieselbe Frage. Abbrechen behält die Aufnahme – und den Eintrag des Blatts.
    await expect.poll(() => historyIndex(page)).toBe(onPage + 1);
    await page.goBack();
    await expect(question).toBeVisible();
    await question.getByRole("button", { name: "Zurück zur Aufnahme" }).click();
    await expect(sheet.getByText("Bereit zum Teilen")).toBeVisible();
    await expect(sheet.locator(".mrec__listen")).toBeVisible();
    expect(deleted).toEqual([]);
    await expect.poll(() => historyIndex(page)).toBe(onPage + 1);

    // Verwerfen: das Blatt geht zu, die Aufnahme wird vom Server genommen, die Seite bleibt.
    await page.goBack();
    await expect(question).toBeVisible();
    await question.getByRole("button", { name: "Verwerfen" }).click();
    await expect(sheet).toBeHidden();
    await expect.poll(() => deleted.length).toBe(1);
    expect(deleted[0]).toMatch(/^\/api\/media\/[a-z0-9]+$/);
    await expect(page).toHaveURL(/\/themen$/);
    await expect.poll(() => historyIndex(page)).toBe(onPage);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    expectNoProblems(problems);
  });

  test("Blatt: Im selben Augenblick wie der Start der Aufnahme – „Zurück“ und X fragen nach, die Form lässt sich nicht mehr wechseln", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("zeitgleich"));
    const deleted = watchDeletedMedia(page);
    await hookRecordingStart(page);
    await openPage(page, "/");
    await goToTopics(page);

    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    const question = page.getByRole("dialog", { name: "Verwerfen?" });
    const running = sheet.getByText("Aufnahme läuft", { exact: true });
    const startRecording = async (atStart: () => void) => {
      await page.evaluate(`window.atRecordingStart = ${atStart.toString()}`);
      await sheet.getByRole("button", { name: "Aufnahme starten" }).click();
    };
    const stay = async () => {
      await expect(question).toBeVisible();
      await expect(question).toContainText("Deine Aufnahme ist noch nicht geteilt.");
      await question.getByRole("button", { name: "Zurück zur Aufnahme" }).click();
      await expect(question).toBeHidden();
      await expect(running).toBeVisible();
    };
    const discard = async () => {
      await sheet.getByRole("button", { name: "Schließen" }).click();
      await question.getByRole("button", { name: "Verwerfen" }).click();
      await expect(sheet).toBeHidden();
    };

    // „Zurück“, bevor die Oberfläche vom Start weiß: Das Blatt bleibt und fragt.
    await createLink(page).click();
    await sheet.getByRole("button", { name: "Audio", exact: true }).click();
    await startRecording(() => history.back());
    await stay();
    await expect(page).toHaveURL(/\/themen$/);
    await discard();

    // X im selben Augenblick: dieselbe Frage.
    await createLink(page).click();
    await sheet.getByRole("button", { name: "Audio", exact: true }).click();
    await startRecording(() => document.querySelector<HTMLButtonElement>("dialog[open] .sheet__head button")?.click());
    await stay();
    await discard();

    // Der Umschalter im selben Augenblick: Die Form bleibt Audio, die Aufnahme läuft sichtbar weiter.
    await createLink(page).click();
    await sheet.getByRole("button", { name: "Audio", exact: true }).click();
    await startRecording(() =>
      Array.from(document.querySelectorAll<HTMLButtonElement>("dialog[open] .seg__opt"))
        .find((option) => option.textContent?.trim() === "Text")
        ?.click(),
    );
    await expect(running).toBeVisible();
    await expect(sheet.getByRole("button", { name: "Audio", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(sheet.getByRole("button", { name: "Aufnahme stoppen" })).toBeVisible();
    await discard();

    // Nichts davon lag je auf dem Server.
    expect(deleted).toEqual([]);
    expectNoProblems(problems);
  });

  test("Blatt: Escape lässt sich beliebig oft drücken – das Blatt bleibt, die Aufnahme läuft sichtbar weiter", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("escape"));
    await openPage(page, "/");

    const opener = createLink(page);
    await opener.click();
    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    const question = page.getByRole("dialog", { name: "Verwerfen?" });
    await sheet.getByRole("button", { name: "Audio", exact: true }).click();
    await sheet.getByRole("button", { name: "Aufnahme starten" }).click();
    const running = sheet.getByText("Aufnahme läuft", { exact: true });
    await expect(running).toBeVisible();

    // Escape öffnet die Rückfrage, das nächste schließt sie wieder („hier bleiben“). Chromium lässt
    // sich das Schließen eines Fensters aber nur wenige Male hintereinander aufhalten, wenn dazwischen
    // nichts geklickt wird (unter Android gilt dasselbe für „Zurück“) – danach schloss es das Blatt
    // selbst: Die Aufnahme lief unsichtbar weiter, und „+“ öffnete nichts mehr.
    for (let press = 1; press <= 6; press += 1) {
      await page.keyboard.press("Escape");
      if (press % 2 === 1) await expect(question).toBeVisible();
      else await expect(question).toBeHidden();
      await expect(sheet).toBeVisible();
      await expect(running).toBeVisible();
    }

    // Das Blatt lässt sich weiter bedienen – und am Ende schließen; danach rollt die Seite wieder.
    await sheet.getByRole("button", { name: "Aufnahme stoppen" }).click();
    await expect(sheet.getByText("Bereit zum Teilen")).toBeVisible({ timeout: 60_000 });
    await sheet.getByRole("button", { name: "Schließen" }).click();
    await question.getByRole("button", { name: "Verwerfen" }).click();
    await expect(sheet).toBeHidden();
    await expect(question).toBeHidden();
    await expect(page.locator("html")).not.toHaveClass(/is-locked/);
    await expect(opener).toBeFocused();
    await opener.click();
    await expect(sheet.getByRole("textbox", { name: "Dein Gedanke" })).toBeFocused();
    expectNoProblems(problems);
  });

  test("Blatt: Die Dateiwahl ohne Datei zu schließen, schließt nicht das Blatt", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("dateiwahl"));
    await openPage(page, "/");

    await createLink(page).click();
    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    const question = page.getByRole("dialog", { name: "Verwerfen?" });
    await sheet.getByRole("textbox", { name: "Dein Gedanke" }).fill("Erst schreiben, dann doch eine Datei suchen");
    await sheet.getByRole("button", { name: "Audio", exact: true }).click();
    await expect(sheet.getByRole("button", { name: "Aufnahme starten" })).toBeVisible();

    // Was der Browser meldet, wenn die Dateiwahl ohne Datei zugeht: „cancel“ am Dateifeld, aufsteigend.
    // Das Fenster hielt das für sein eigenes Schließen – leer ging das Blatt zu, mit Text kam „Verwerfen?“.
    // (Die echte Dateiwahl lässt sich im Test nicht abbrechen; das Ereignis ist dasselbe.)
    const cancelFileChoice = () =>
      sheet.locator(".mrec--audio input[type=file]").evaluate((input) => {
        input.dispatchEvent(new Event("cancel", { bubbles: true }));
      });
    await cancelFileChoice();
    await expect(sheet.getByRole("button", { name: "Aufnahme starten" })).toBeVisible();
    await expect(question).toBeHidden();

    // Auch ohne Text bleibt das Blatt offen – und Escape schließt es wie immer.
    await sheet.getByRole("button", { name: "Text", exact: true }).click();
    await sheet.getByRole("textbox", { name: "Dein Gedanke" }).fill("");
    await sheet.getByRole("button", { name: "Audio", exact: true }).click();
    await cancelFileChoice();
    await expect(sheet.getByRole("button", { name: "Aufnahme starten" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    expectNoProblems(problems);
  });

  test("Blatt: nach dem Teilen zeigt der Strom die Thinkle, „Zurück“ führt zur Seite davor", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("teilend"));
    const deleted = watchDeletedMedia(page);
    const caption = `Ein Ton aus dem Blatt ${uniqueName("b")}`;
    await page.goto("/themen");
    await openPage(page, "/?tab=neu&ansicht=strom");
    const onPage = await historyIndex(page);

    await createLink(page).click();
    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    await sheet.getByRole("button", { name: "Audio", exact: true }).click();
    await sheet.getByRole("button", { name: "Aufnahme starten" }).click();
    await expect(sheet.getByText("Aufnahme läuft", { exact: true })).toBeVisible();
    await page.waitForTimeout(2000);
    await sheet.getByRole("button", { name: "Aufnahme stoppen" }).click();
    await sheet.getByRole("textbox", { name: "Worum geht es?" }).fill(caption);
    await expect(sheet.getByText("Bereit zum Teilen")).toBeVisible({ timeout: 60_000 });
    await sheet.getByRole("button", { name: "Teilen" }).click();

    // Das Blatt geht zu und nimmt seinen Eintrag mit; der Strom zeigt die neue Thinkle ohne Neuladen.
    await expect(sheet).toBeHidden();
    await expect(page.locator(".toast").filter({ hasText: "Geteilt" })).toBeVisible();
    await expect(page.locator("article").filter({ hasText: caption }).first()).toBeVisible();
    await expect.poll(() => historyIndex(page)).toBe(onPage);
    // Die geteilte Aufnahme bleibt auf dem Server: sie gehört jetzt zum Beitrag.
    expect(deleted).toEqual([]);

    await page.goBack();
    await expect(page).toHaveURL(/\/themen$/);
    expect(deleted).toEqual([]);
    expectNoProblems(problems);
  });

  test("Auf /neu: ein Link fragt nach, bevor eine ungeteilte Aufnahme verloren geht", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("verlassend"));
    const deleted = watchDeletedMedia(page);

    await page.goto("/neu?art=audio");
    await page.getByRole("button", { name: "Aufnahme starten" }).click();
    await expect(page.getByText("Aufnahme läuft", { exact: true })).toBeVisible();
    await page.waitForTimeout(2000);
    await page.getByRole("button", { name: "Aufnahme stoppen" }).click();
    await expect(page.getByText("Bereit zum Teilen")).toBeVisible({ timeout: 60_000 });

    // Der Zurück-Link der Seite: erst die Frage – dieselbe wie beim Schließen des Blatts.
    const backLink = page.locator("a.backlink").first();
    await expect(backLink).toHaveText("Denkraum");
    await backLink.click();
    const question = page.getByRole("dialog", { name: "Verwerfen?" });
    await expect(question).toBeVisible();
    await expect(question).toContainText("Deine Aufnahme ist noch nicht geteilt. Sie lässt sich nicht aufbewahren: Wenn du die Seite jetzt verlässt, wird sie gelöscht.");
    await question.getByRole("button", { name: "Zurück zur Aufnahme" }).click();
    await expect(question).toBeHidden();
    await expect(page).toHaveURL(/\/neu\?art=audio$/);
    await expect(page.getByText("Bereit zum Teilen")).toBeVisible();
    expect(deleted).toEqual([]);

    // Verwerfen: die Aufnahme wird vom Server genommen, dann geht es zum Ziel des Links.
    await backLink.click();
    await question.getByRole("button", { name: "Verwerfen" }).click();
    await page.waitForURL(/\/$/);
    await expect.poll(() => deleted.length).toBe(1);
    expect(deleted[0]).toMatch(/^\/api\/media\/[a-z0-9]+$/);
    expectNoProblems(problems);
  });

  test("Angefangenes gehört dem Konto: nach Abmelden und Anmelden als jemand anderes ist das Feld leer", async ({ page, context }) => {
    const problems = watchForProblems(page);
    // Eigene Geräte-Kennung: die Grenze für neue Konten (je Gerät) koppelt diesen Test nicht an andere.
    const part = () => 1 + Math.floor(Math.random() * 250);
    await context.setExtraHTTPHeaders({ "x-forwarded-for": `10.${part()}.${part()}.${part()}` });
    await signInAs(context, uniqueName("erste"));
    await openPage(page, "/themen");
    // Ein Zeichen am Fenster: Es überlebt nur, solange die Seite nie neu lädt.
    await page.evaluate(() => {
      (window as unknown as { sameVisit?: boolean }).sameVisit = true;
    });

    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    const field = sheet.getByRole("textbox", { name: "Dein Gedanke" });
    await createLink(page).click();
    await field.fill("Privater Entwurf – nicht für andere bestimmt");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog", { name: "Verwerfen?" }).getByRole("button", { name: "Später weiterschreiben" }).click();
    await expect(sheet).toBeHidden();

    // Abmelden – und im selben Tab ein anderes Konto erstellen (damit angemeldet).
    await accountMenu(page).click();
    await page.getByRole("button", { name: "Abmelden" }).click();
    await page.getByRole("link", { name: "Anmelden" }).first().click();
    await page.waitForURL(/\/anmelden/);
    await page.getByRole("main").getByRole("link", { name: "Konto erstellen" }).first().click();
    await page.waitForURL(/\/registrieren/);
    const second = uniqueName("zweite");
    await page.getByLabel("Anzeigename").fill("Zweite Person");
    await page.getByLabel("Benutzername").fill(second);
    await page.getByLabel("E-Mail-Adresse").fill(`${second}@example.org`);
    await page.getByLabel("Passwort", { exact: true }).fill("ein-ruhiger-gedanke-17");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Konto erstellen" }).click();
    await page.waitForURL(/\/willkommen$/);

    // Dieselbe Seite im Browser, ein anderes Konto: der Composer beginnt leer.
    expect(await page.evaluate(() => (window as unknown as { sameVisit?: boolean }).sameVisit)).toBe(true);
    await createLink(page).click();
    await expect(sheet).toBeVisible();
    await expect(field).toHaveValue("");
    expectNoProblems(problems);
  });

  test("Langsame Verbindung: vor dem Laden der Skripte Getipptes bleibt stehen", async ({ page, context }) => {
    const problems = watchForProblems(page);
    const author = uniqueName("geduldig");
    await signInAs(context, author);
    const parentId = await shareText(page, `Ein Gedanke, auf den gleich geantwortet wird ${uniqueName("g")}`);

    // Die Skripte bleiben hängen, bis der Test sie freigibt – wie bei einer langsamen Verbindung.
    let release: () => void = () => {};
    let gate: Promise<void> = Promise.resolve();
    const hold = () => {
      gate = new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    await page.route(/\/_next\/static\/.*\.js/, async (route) => {
      await gate;
      await route.continue();
    });

    // /neu: tippen, bevor die Seite reagiert.
    const thought = `Vor dem Laden getippt ${uniqueName("l")}`;
    hold();
    await page.goto("/neu", { waitUntil: "commit" });
    const field = page.getByRole("textbox", { name: "Dein Gedanke" });
    await field.pressSequentially(thought);
    const share = page.getByRole("button", { name: "Teilen" });
    // Der Knopf vom Server ist nicht gesperrt: er ließe sich schon jetzt antippen.
    await expect(share).not.toHaveAttribute("aria-disabled", "true");
    release();
    // Die Blase ist vermessen: jetzt laufen die Skripte – der Text steht noch da und lässt sich teilen.
    await expect(page.locator(".blow__bubble")).not.toHaveClass(/is-unmeasured/);
    await expect(field).toHaveValue(thought);
    await expect(share).not.toHaveAttribute("aria-disabled", "true");
    await share.click();
    await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
    await expect(page.locator("main")).toContainText(thought);

    // Antwortleiste: dasselbe – und der Senden-Knopf ist schon vor den Skripten da.
    const answer = `Antwort vor dem Laden ${uniqueName("l")}`;
    hold();
    await page.goto(`/t/${parentId}`, { waitUntil: "commit" });
    const reply = page.locator(".replybar__input");
    await reply.pressSequentially(answer);
    const send = page.getByRole("button", { name: "Antwort teilen" });
    await expect(send).toBeVisible();
    await expect(page.locator(".replybar")).not.toHaveClass(/replybar--typing/);
    release();
    await expect(page.locator(".replybar")).toHaveClass(/replybar--typing/);
    await expect(reply).toHaveValue(answer);
    await send.click();
    await expect(page.locator("#antworten, main").first()).toContainText(answer);
    expectNoProblems(problems);
  });

  test("Ohne JavaScript: „Teilen“ auf /neu lässt sich antippen, die Antwortleiste zeigt ihren Senden-Knopf", async ({ page, context, browser, baseURL, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor }) => {
    const member = uniqueName("skriptfrei");
    await signInAs(context, member);
    const parentId = await shareText(page, `Ein Gedanke für eine Antwort ohne Skript ${uniqueName("o")}`);

    // Derselbe Bildschirm wie im Test (iPhone bzw. Desktop), nur ohne Skripte.
    const plain = await browser.newContext({ javaScriptEnabled: false, baseURL, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor });
    try {
      await signInAs(plain, member);
      const bare = await plain.newPage();

      // /neu: der Knopf kommt bedienbar vom Server; ob etwas im Feld steht, prüft dann der Server.
      await bare.goto("/neu");
      const share = bare.getByRole("button", { name: "Teilen" });
      await expect(share).not.toHaveAttribute("aria-disabled", "true");
      await share.click();
      await expect(bare.getByText("Schreib zuerst einen Gedanken.")).toBeVisible();
      const thought = `Ohne Skript geteilt ${uniqueName("o")}`;
      await bare.getByRole("textbox", { name: "Dein Gedanke" }).fill(thought);
      await bare.getByRole("button", { name: "Teilen" }).click();
      await expect(bare.getByText("Deine Thinkle ist geteilt.")).toBeVisible();

      // Antwortleiste: am Telefon tauschen die anderen Wege und der Senden-Knopf den Platz, sobald etwas im Feld steht.
      await bare.goto(`/t/${parentId}`);
      const send = bare.getByRole("button", { name: "Antwort teilen" });
      const otherWays = bare.locator(".replybar__alt");
      await expect(otherWays).toBeVisible();
      if (isMobile) await expect(send).toBeHidden();
      const answer = `Antwort ohne Skript ${uniqueName("o")}`;
      await bare.locator(".replybar__input").fill(answer);
      await expect(send).toBeVisible();
      if (isMobile) await expect(otherWays).toBeHidden();
      await send.click();
      await bare.goto(`/t/${parentId}`);
      await expect(bare.locator("main")).toContainText(answer);
    } finally {
      await plain.close();
    }
  });

  test("Audio auf /neu aufnehmen und teilen", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("sprecherin"));
    const caption = `Warum Zweifel eine Tugend ist ${uniqueName("a")}`;

    await page.goto("/neu?art=audio");
    await expect(page.getByRole("button", { name: "Audio", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Aufnahme starten" }).click();
    await expect(page.getByText("Aufnahme läuft", { exact: true })).toBeVisible();
    await page.waitForTimeout(2000);
    await page.getByRole("button", { name: "Aufnahme stoppen" }).click();

    await page.getByRole("textbox", { name: "Worum geht es?" }).fill(caption);
    await expect(page.getByText("Bereit zum Teilen")).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Teilen" }).click();

    await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
    await expect(page.getByText(caption).first()).toBeVisible();
    await expect(page.locator("main audio, main [class*='aplayer'], main .player").first()).toBeAttached();
    expectNoProblems(problems);
  });

  test("Video auf /neu aufnehmen und teilen – nicht ohne Beschreibung", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("filmerin"));
    const caption = `Ein Blick auf den Schreibtisch ${uniqueName("v")}`;

    await page.goto("/neu?art=video");
    await page.getByRole("button", { name: "Kamera einschalten" }).click();
    await page.getByRole("button", { name: "Aufnahme starten" }).click();
    await expect(page.getByText("Aufnahme läuft", { exact: true })).toBeVisible();
    await page.waitForTimeout(2000);
    await page.getByRole("button", { name: "Aufnahme stoppen" }).click();

    // Ohne Beschreibung geht es nicht: die Meldung sagt, was fehlt.
    const captionField = page.getByRole("textbox", { name: "Worum geht es?" });
    await expect(captionField).toBeVisible();
    await page.getByRole("button", { name: "Teilen" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "worum es geht" })).toBeVisible();
    await expect(captionField).toBeFocused();

    // Mit Beschreibung: gleich teilen – ist die Aufnahme noch nicht bereit, wartet der Knopf auf sie.
    await captionField.fill(caption);
    await page.getByRole("button", { name: "Teilen" }).click();

    await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/, { timeout: 60_000 });
    await expect(page.getByText(caption).first()).toBeVisible();
    await expect(page.locator("main video").first()).toBeAttached();
    expectNoProblems(problems);
  });

  test("Video nur mit der Tastatur: der Fokus folgt jedem Schritt bis ins laufende Video", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("tastatur"));
    const caption = `Ohne Maus gefilmt ${uniqueName("k")}`;

    // Jeder Schritt ersetzt den gedrückten Knopf – der Fokus geht auf den, der an seine Stelle tritt.
    await page.goto("/neu?art=video");
    await page.getByRole("button", { name: "Kamera einschalten" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Aufnahme starten" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Aufnahme läuft", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Aufnahme stoppen" })).toBeFocused();
    await page.waitForTimeout(2000);
    await page.keyboard.press("Enter");

    // Die Aufnahme steht: der Fokus liegt auf ihrem Abspielknopf, nach dem Start auf dem Video.
    const preview = page.locator(".mrec__watch");
    await expect(preview.getByRole("button", { name: /^Video abspielen: dein Video/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(preview.locator("video")).toBeFocused();
    await expect.poll(() => preview.locator("video").evaluate((video: HTMLVideoElement) => video.paused)).toBe(false);
    await page.keyboard.press("Space");
    await expect.poll(() => preview.locator("video").evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);

    await page.getByRole("textbox", { name: "Worum geht es?" }).fill(caption);
    await page.getByRole("button", { name: "Teilen" }).click();
    await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/, { timeout: 60_000 });

    // Im Beitrag: Enter startet, die Leertaste hält an – und rollt nicht die Seite.
    const video = page.locator("main video").first();
    await page.getByRole("button", { name: `Video abspielen: ${caption}` }).first().focus();
    await page.keyboard.press("Enter");
    await expect(video).toBeFocused();
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(false);
    const before = await page.evaluate(() => window.scrollY);
    await page.keyboard.press("Space");
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(true);
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
    expectNoProblems(problems);
  });

  test("Eine zu lange Datei wird nicht erst hochgeladen – die Meldung nennt die Grenze", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("waehlerin"));
    const uploads: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/api/media")) uploads.push(request.url());
    });

    await page.goto("/neu");
    // Erst wenn der Umschalter reagiert, ist die Seite bereit für die Dateiwahl.
    await page.getByRole("button", { name: "Audio", exact: true }).click();
    await expect(page.getByRole("button", { name: "Audio", exact: true })).toHaveAttribute("aria-pressed", "true");
    const recorder = page.locator(".mrec--audio");

    // 3:20 – erlaubt sind 3 Minuten. Der Browser liest die Länge und lehnt sofort ab.
    await recorder.locator("input[type=file]").setInputFiles({ name: "vortrag.wav", mimeType: "audio/wav", buffer: wavTone(200) });
    await expect(recorder.getByRole("status")).toHaveText("Nicht hochgeladen");
    await expect(recorder.getByText(/Die Aufnahme ist 3:20 lang\. Erlaubt sind höchstens 3\sMinuten – wähle eine kürzere\./)).toBeVisible();
    // Eine gewählte Datei wurde nicht „aufgenommen“.
    await expect(recorder.getByRole("button", { name: "Neu aufnehmen" })).toHaveCount(0);
    await expect(recorder.getByText("Andere Datei wählen")).toBeVisible();
    expect(uploads).toEqual([]);

    // Eine kürzere Datei über „Andere Datei wählen“ geht hinaus und wird bereit.
    await recorder.locator("input[type=file]").setInputFiles({ name: "notiz.wav", mimeType: "audio/wav", buffer: wavTone(3) });
    await expect(recorder.getByRole("status")).toHaveText("Bereit zum Teilen", { timeout: 60_000 });
    expect(uploads).toHaveLength(1);
    expectNoProblems(problems);
  });

  test("Am Telefon: senkrecht über die Wellenform wischen rollt die Seite, waagrecht spult", async ({ page, context, hasTouch }) => {
    test.skip(!hasTouch, "braucht einen Bildschirm zum Berühren");
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("daumen"));
    const caption = `Ein Ton zum Wischen ${uniqueName("w")}`;

    await shareAudioFile(page, caption, 8);

    // Ein niedriger Bildschirm: die Seite lässt sich sicher rollen.
    await page.setViewportSize({ width: 393, height: 480 });
    const track = page.getByRole("slider", { name: "Position in der Aufnahme" }).first();
    await expect(track).toHaveAttribute("aria-valuemax", "8");
    await page.evaluate(() => window.scrollTo(0, 0));
    const box = await track.boundingBox();
    if (!box) throw new Error("Die Wellenform ist nicht zu sehen.");
    const touch = await context.newCDPSession(page);
    /** Ein echter Finger: aufsetzen, in Schritten bewegen, abheben. */
    const swipe = async (fromX: number, fromY: number, stepX: number, stepY: number) => {
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: fromX, y: fromY }] });
      for (let step = 1; step <= 10; step++) {
        await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: fromX + step * stepX, y: fromY + step * stepY }] });
        await page.waitForTimeout(16);
      }
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    const middle = Math.round(box.y + box.height / 2);

    // Der Daumen setzt auf der Wellenform an und rollt nach oben: die Seite folgt, die Stelle bleibt.
    await swipe(Math.round(box.x + box.width * 0.75), middle, 0, -10);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(40);
    await expect(track).toHaveAttribute("aria-valuenow", "0");

    // Waagrecht gezogen wird gespult – ohne dass die Seite rollt.
    await page.evaluate(() => window.scrollTo(0, 0));
    await swipe(Math.round(box.x + box.width * 0.2), middle, Math.round((box.width * 0.6) / 10), 0);
    await expect.poll(async () => Number(await track.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(5);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expectNoProblems(problems);
  });

  test("Antworten über /neu?antwort=", async ({ page, context }) => {
    const problems = watchForProblems(page);
    const author = uniqueName("fragende");
    await signInAs(context, author);
    const thought = `Ist Langeweile der Anfang jedes Gedankens? ${uniqueName("q")}`;
    const parentId = await shareText(page, thought);

    await signInAs(context, uniqueName("antwortend"));
    const answer = `Eher der Anfang jeder Ausrede. ${uniqueName("r")}`;
    await page.goto(`/neu?antwort=${parentId}`);
    await expect(page.getByText(`Antwort an ${author}`)).toBeVisible();
    await expect(page.locator(".re__quote")).toContainText("Ist Langeweile der Anfang");
    // Antworten übernehmen die Themen des Gesprächs: keine Themenwahl.
    await expect(page.getByRole("group", { name: /Themen wählen/ })).toHaveCount(0);

    await page.getByRole("textbox", { name: "Deine Antwort" }).fill(answer);
    await page.getByRole("button", { name: "Antwort teilen" }).click();

    await page.waitForURL(new RegExp(`/t/${parentId}#beitrag-[A-Za-z0-9_-]+$`));
    await expect(page.getByText(answer).first()).toBeVisible();

    // Eine Kennung, die es nicht gibt, wird übergangen: es bleibt eine eigene Thinkle.
    await page.goto("/neu?antwort=gibtesnicht123");
    await expect(page.getByRole("textbox", { name: "Dein Gedanke" })).toBeVisible();
    await expect(page.getByText("nicht mehr verfügbar")).toBeVisible();
    expectNoProblems(problems);
  });

  test("Unsichtbare Zeichen sind kein Gedanke – ein Emoji schon", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("leer"));
    await page.goto("/neu");
    const field = page.getByRole("textbox", { name: "Dein Gedanke" });
    const share = page.getByRole("button", { name: "Teilen" });

    // Hangul-Füllzeichen, breitenloses Leerzeichen, Richtungszeichen: nichts davon ist zu sehen.
    await field.fill("\u3164\u3164 \u200b\u202e");
    await expect(share).toHaveAttribute("aria-disabled", "true");
    // Der Knopf ist matt; wer mit Strg + Eingabe trotzdem teilt, erfährt, was fehlt.
    await field.press("Control+Enter");
    await expect(page.getByText("Schreib zuerst einen Gedanken – eine leere Thinkle lässt sich nicht teilen.")).toBeVisible();
    await expect(page).toHaveURL(/\/neu$/);

    await field.fill("\u{1F914}");
    await expect(share).not.toHaveAttribute("aria-disabled", "true");
    await share.click();
    await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
    await expect(page.locator("main")).toContainText("\u{1F914}");
    expectNoProblems(problems);
  });

  test("Auf /neu am Telefon: die Leiste mit „Teilen“ verdeckt den letzten Link im Fuß nicht, der Titel nennt die Art", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("fuss"));
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto("/neu");
    await expect(page).toHaveTitle(/^Thinkle erstellen – /);
    const dock = page.locator(".composer--page .composer__dock");
    await expect(dock).toBeVisible();
    expect(await dock.evaluate((node) => getComputedStyle(node).position)).toBe("fixed");

    // ganz nach unten rollen: der letzte Link des Fußes liegt über der Leiste, nicht darunter
    const last = page.getByRole("contentinfo").getByRole("link").last();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect(last).toBeInViewport({ ratio: 1 });
    const linkBox = await last.boundingBox();
    const dockBox = await dock.boundingBox();
    expect(linkBox && dockBox && linkBox.y + linkBox.height <= dockBox.y).toBe(true);

    await page.goto("/neu?art=audio");
    await expect(page).toHaveTitle(/^Thinkle als Audio erstellen – /);
    await page.goto("/neu?art=video");
    await expect(page).toHaveTitle(/^Thinkle als Video erstellen – /);
    expectNoProblems(problems);
  });

  test("Themenwahl: ein zweizeiliger Name bleibt in der gewählten Blase, der Haken sitzt am Rand", async ({ page, context }) => {
    await signInAs(context, uniqueName("blase"));
    await page.goto("/neu?thema=technik-ki");
    const bubble = page.locator(".themapick .themabubble", { hasText: "Technik & KI" });
    await expect(bubble).toHaveAttribute("aria-pressed", "true");
    await expect(bubble.locator(".themabubble__check")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const fit = await bubble.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const centerX = box.left + box.width / 2;
      const centerY = box.top + box.height / 2;
      const range = document.createRange();
      const name = node.querySelector("b");
      if (!name) return null;
      range.selectNodeContents(name);
      const lines = [...range.getClientRects()];
      // kleinster Abstand einer Ecke des Textes zum Rand des Kreises; negativ hieße: außerhalb
      let margin = Number.POSITIVE_INFINITY;
      for (const line of lines) {
        for (const [x, y] of [[line.left, line.top], [line.right, line.top], [line.left, line.bottom], [line.right, line.bottom]] as const) {
          margin = Math.min(margin, box.width / 2 - Math.hypot(x - centerX, y - centerY));
        }
      }
      const check = node.querySelector(".themabubble__check")?.getBoundingClientRect();
      const covered = check ? lines.some((line) => !(line.right <= check.left || line.left >= check.right || line.bottom <= check.top || line.top >= check.bottom)) : true;
      return { lines: lines.length, margin, covered };
    });
    expect(fit?.lines, JSON.stringify(fit)).toBe(2);
    expect(fit?.margin ?? -1, JSON.stringify(fit)).toBeGreaterThanOrEqual(3);
    expect(fit?.covered, JSON.stringify(fit)).toBe(false);
  });

  test("Gäste: „+“ führt zur Anmeldung und danach zurück zum Composer", async ({ page }) => {
    const problems = watchForProblems(page);
    await page.goto("/");
    await createLink(page).click();
    await page.waitForURL(/\/anmelden\?weiter=%2Fneu$/);
    await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Thinkle erstellen" })).toHaveCount(0);
    expectNoProblems(problems);
  });
});

test.describe("Aufnahmen abspielen", () => {
  // Safari fragt Aufnahmen in Bereichen ab und braucht dazu die Länge jeder Antwort. Next.js
  // entfernt `Content-Length` aus den Antworten von Route Handlern – der Server setzt ihn wieder ein.
  test("Eine Aufnahme geht mit ihrer Länge hinaus – ganz, in Bereichen und bei HEAD", async ({ context, baseURL }) => {
    await signInAs(context, uniqueName("hoererin"));
    const wav = wavTone(3);
    const uploaded = await context.request.post("/api/media?kind=audio", {
      data: wav,
      headers: { Origin: new URL(baseURL ?? "http://127.0.0.1").origin, "Content-Type": "application/octet-stream", "X-Upload-Length": String(wav.length) },
    });
    expect(uploaded.status()).toBe(201);
    const { id } = (await uploaded.json()) as { id: string };
    await expect
      .poll(async () => ((await (await context.request.get(`/api/media/${id}`)).json()) as { status: string }).status, { timeout: 60_000 })
      .toBe("ready");

    const whole = await context.request.get(`/media/${id}`);
    expect(whole.status()).toBe(200);
    const bytes = await whole.body();
    const size = bytes.length;
    expect(size).toBeGreaterThan(2000);
    expect(whole.headers()["content-length"]).toBe(String(size));
    expect(whole.headers()["transfer-encoding"]).toBeUndefined();
    expect(whole.headers()["x-media-length"]).toBeUndefined();
    expect(whole.headers()["accept-ranges"]).toBe("bytes");

    const ranges: Array<{ range: string; start: number; end: number }> = [
      { range: "bytes=0-1", start: 0, end: 1 },
      { range: "bytes=1000-1499", start: 1000, end: 1499 },
      { range: "bytes=-300", start: size - 300, end: size - 1 },
      { range: "bytes=0-", start: 0, end: size - 1 },
    ];
    for (const { range, start, end } of ranges) {
      const part = await context.request.get(`/media/${id}`, { headers: { Range: range } });
      expect(part.status(), range).toBe(206);
      expect(part.headers()["content-range"], range).toBe(`bytes ${start}-${end}/${size}`);
      // Die Länge des Bereichs, nicht die der Datei – und genau so viele Bytes kommen an.
      expect(part.headers()["content-length"], range).toBe(String(end - start + 1));
      expect(part.headers()["transfer-encoding"], range).toBeUndefined();
      expect((await part.body()).equals(bytes.subarray(start, end + 1)), range).toBe(true);
    }

    const head = await context.request.head(`/media/${id}`);
    expect(head.status()).toBe(200);
    expect(head.headers()["content-length"]).toBe(String(size));
    expect(head.headers()["transfer-encoding"]).toBeUndefined();
    const headPart = await context.request.head(`/media/${id}`, { headers: { Range: "bytes=10-19" } });
    expect(headPart.status()).toBe(206);
    expect(headPart.headers()["content-length"]).toBe("10");
  });

  // Die eigenen Knöpfe brauchen ein Skript. Ohne bleibt der Player des Browsers: dieselbe Aufnahme, dieselbe Beschreibung.
  test("Ohne JavaScript spielt der Player des Browsers", async ({ page, context, browser, baseURL }) => {
    await signInAs(context, uniqueName("skriptlos"));
    const caption = `Ein Ton ohne Skript ${uniqueName("n")}`;
    const id = await shareAudioFile(page, caption, 3);

    const plain = await browser.newContext({ javaScriptEnabled: false, baseURL });
    try {
      const guest = await plain.newPage();
      await guest.goto(`/t/${id}`);
      const audio = guest.locator("main audio[controls]").first();
      await expect(audio).toBeVisible();
      await expect(audio).toHaveAttribute("aria-label", `Audio: ${caption}`);
      await expect(audio).toHaveAttribute("src", /^\/media\/[a-z0-9]+$/);
      // Was ohne Skript nichts täte, steht nicht im Weg.
      await expect(guest.getByRole("button", { name: /^Abspielen/ })).toBeHidden();
      // Die Aufnahme lässt sich wirklich laden.
      const source = await audio.getAttribute("src");
      expect((await plain.request.get(source ?? "")).status()).toBe(200);
    } finally {
      await plain.close();
    }
  });
});
