import { execFileSync } from "node:child_process";

import { type BrowserContext, expect, type Page, test } from "@playwright/test";

import { actionAnswered, dataDir, openPage, reloadPage, signInAs, uniqueName, watchForProblems } from "./support";

/**
 * Der Essay-Editor und die Übersicht „Entwürfe“: beginnen, schreiben, von selbst speichern,
 * Fußnote, Themen, veröffentlichen, als Arbeitsfassung weiterbearbeiten, verwerfen, zurückziehen,
 * löschen – und was geschieht, wenn derselbe Essay in zwei Fenstern offen ist.
 */

const SENTENCE = "Wer lange über eine Sache nachdenkt, merkt irgendwann, dass der Gedanke selbst eine Form verlangt. ";
/** gut 220 Wörter – über der Mindestlänge eines Essays */
const BODY = SENTENCE.repeat(14).trim();

/**
 * Das Zeichen der Entwicklungswerkzeuge von Next.js liegt unten links über der Seite – am
 * Telefon genau über der Werkzeugleiste des Editors. Für die Tests wird es ausgeblendet.
 */
async function hideDevIndicator(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    const hide = () => {
      document.querySelectorAll<HTMLElement>("nextjs-portal").forEach((element) => {
        element.style.display = "none";
      });
    };
    new MutationObserver(hide).observe(document, { childList: true, subtree: true });
  });
}

/** Meldungen, die mit den Seiten dieses Tests nichts zu tun haben (Zielseiten anderer Bauabschnitte, Vorabladen). */
function relevant(problems: string[]): string[] {
  return problems.filter((problem) => !/404|Failed to load resource|_rsc=/.test(problem));
}

function editorText(page: Page) {
  return page.getByRole("textbox", { name: "Text des Essays" });
}

/** Die Schreibmarke ans Ende des Textes setzen und weiterschreiben. */
async function appendText(page: Page, text: string): Promise<void> {
  await editorText(page).click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText(text);
}

/** Fügt in den Text des Essays ein, als käme es aus der Zwischenablage (reiner Text, auf Wunsch auch HTML). */
async function pasteInto(page: Page, content: { text: string; html?: string }): Promise<void> {
  await editorText(page).evaluate((element, { text, html }) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    if (html) data.setData("text/html", html);
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, content);
}

/** Die Arbeitsfassung, wie sie auf dem Server liegt – direkt aus der Datenbank. */
function storedDraft(editorUrl: string): { json: string; revision: number } {
  const script = `
    const Database = require("better-sqlite3");
    const db = new Database(process.argv[1] + "/thinkle.db", { readonly: true });
    const row = db.prepare("select draft_json as json, revision from essays where post_id = ?").get(process.argv[2]);
    process.stdout.write(JSON.stringify(row));
  `;
  return JSON.parse(execFileSync("node", ["-e", script, dataDir, editorUrl.split("/").pop() ?? ""], { encoding: "utf8" })) as { json: string; revision: number };
}

async function startEssay(page: Page): Promise<string> {
  await openPage(page, "/schreiben");
  await expect(page.getByRole("heading", { level: 1, name: "Essay schreiben" })).toBeVisible();
  await page.getByRole("button", { name: "Neuen Essay beginnen" }).click();
  await page.waitForURL(/\/schreiben\/[\w-]+$/);
  await expect(editorText(page)).toBeVisible();
  return page.url();
}

test.describe("Essay schreiben", () => {
  test.beforeEach(async ({ context }) => {
    await hideDevIndicator(context);
  });

  test("beginnen, speichern, Fußnote, veröffentlichen, Arbeitsfassung, verwerfen, zurückziehen, löschen", async ({ page, context }) => {
    const problems = watchForProblems(page);
    const cspViolations: string[] = [];
    await page.exposeFunction("reportCsp", (text: string) => cspViolations.push(text));
    await page.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (event) => {
        void (window as unknown as { reportCsp: (text: string) => Promise<void> }).reportCsp(`${event.violatedDirective}: ${event.blockedURI}`);
      });
    });
    await signInAs(context, uniqueName("essay"));

    // Die Übersicht ist anfangs leer und lädt zum Schreiben ein.
    await openPage(page, "/entwuerfe");
    await expect(page.getByRole("heading", { level: 1, name: "Entwürfe" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Noch kein Entwurf" })).toBeVisible();

    // Das Öffnen von /schreiben legt nichts an; erst der Knopf beginnt einen Essay.
    const editorUrl = await startEssay(page);
    const stylesBefore = await page.evaluate(() => document.querySelectorAll("style").length);
    const state = page.locator(".edstate");
    await expect(state).toContainText("Gespeichert");

    const stamp = Date.now();
    const title = `Vom langsamen Denken ${stamp}`;
    await page.getByLabel("Titel", { exact: true }).fill(title);
    await page.getByLabel("Untertitel (optional)").fill("Warum ein Gedanke Zeit braucht");
    await editorText(page).click();
    await page.keyboard.insertText(BODY);
    await expect(state).toContainText("Gespeichert");
    await expect(page.getByText(/2\d\d\sWörter · \d+\sMin\. Lesezeit/).filter({ visible: true })).toBeVisible();

    // Der Editor bringt kein eigenes <style> mit (die Content-Security-Policy ließe es nicht zu).
    expect(await page.evaluate(() => document.querySelector("style[data-tiptap-style]"))).toBeNull();
    expect(await page.evaluate(() => document.querySelectorAll("style").length)).toBe(stylesBefore);

    // Neu laden: alles ist noch da.
    await reloadPage(page);
    await expect(page.getByLabel("Titel", { exact: true })).toHaveValue(title);
    await expect(page.getByLabel("Untertitel (optional)")).toHaveValue("Warum ein Gedanke Zeit braucht");
    await expect(editorText(page)).toContainText(SENTENCE.trim());
    await expect(state).toContainText("Gespeichert");

    // Werkzeuge: fett zeigt seinen Zustand, eine Überschrift entsteht.
    await appendText(page, "");
    await page.keyboard.press("Enter");
    const heading = page.getByRole("button", { name: "Überschrift", exact: true });
    await heading.click();
    await expect(heading).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.insertText("Die Form des Gedankens");
    await expect(editorText(page).locator("h2")).toHaveText("Die Form des Gedankens");
    await page.keyboard.press("Enter");
    await page.keyboard.insertText("Ein Absatz mit einer Anmerkung");

    // Fußnote einfügen, wieder öffnen, ändern.
    await page.getByRole("button", { name: "Fußnote", exact: true }).click();
    const newNote = page.getByRole("dialog", { name: "Fußnote einfügen" });
    await newNote.getByLabel("Text der Fußnote").fill("Eine Anmerkung am Rand.");
    await newNote.getByRole("button", { name: "Einfügen" }).click();
    const mark = editorText(page).locator(".fnmark");
    await expect(mark).toHaveCount(1);
    await expect(mark).toHaveAttribute("data-footnote", "Eine Anmerkung am Rand.");
    await mark.click();
    const editNote = page.getByRole("dialog", { name: "Fußnote bearbeiten" });
    await expect(editNote.getByLabel("Text der Fußnote")).toHaveValue("Eine Anmerkung am Rand.");
    await editNote.getByLabel("Text der Fußnote").fill("Eine geänderte Anmerkung.");
    await editNote.getByRole("button", { name: "Übernehmen" }).click();
    await expect(mark).toHaveAttribute("data-footnote", "Eine geänderte Anmerkung.");
    await expect(state).toContainText("Gespeichert");

    // Veröffentlichen: erst fehlt ein Thema, dann ist alles bereit.
    await page.getByRole("button", { name: "Veröffentlichen", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Essay veröffentlichen" });
    await expect(sheet.getByText(/Wähle mindestens ein Thema/)).toBeVisible();
    await expect(sheet.getByText("Ein Punkt ist noch offen.")).toBeVisible();
    await sheet.getByRole("group", { name: "Themen des Essays" }).getByRole("button").first().click();
    await expect(sheet.getByText(/Alles bereit/)).toBeVisible();
    await sheet.getByRole("button", { name: "Veröffentlichen", exact: true }).click();
    await page.waitForURL(new RegExp(`/essay/vom-langsamen-denken-${stamp}$`));

    // In der Übersicht steht der Essay als veröffentlicht.
    await openPage(page, "/entwuerfe");
    const row = page.getByRole("listitem").filter({ hasText: title });
    await expect(row.getByText("Veröffentlicht", { exact: true })).toBeVisible();
    await expect(row.getByRole("link", { name: /ansehen$/ })).toHaveAttribute("href", `/essay/vom-langsamen-denken-${stamp}`);
    await row.getByRole("link", { name: /bearbeiten$/ }).click();
    await page.waitForURL(editorUrl);

    // Ein veröffentlichter Essay wird als Arbeitsfassung bearbeitet.
    await expect(page.getByText(/Öffentlich ist der Stand vom \d+\. \S+ \d{4}\./)).toBeVisible();
    await expect(page.getByText(/bleibt eine Arbeitsfassung, bis du es veröffentlichst/)).toBeVisible();
    await appendText(page, " Ein Nachtrag, der noch nicht öffentlich ist.");
    await expect(page.getByText("Deine Änderungen hier sind noch nicht öffentlich.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Änderungen veröffentlichen" }).first()).toBeVisible();
    await expect(state).toContainText("Gespeichert");
    await openPage(page, "/entwuerfe");
    await expect(row.getByText("Mit Änderungen, die noch nicht öffentlich sind.")).toBeVisible();

    // Änderungen verwerfen: zurück zum öffentlichen Text.
    await row.getByRole("link", { name: /bearbeiten$/ }).click();
    await page.waitForURL(editorUrl);
    await expect(editorText(page)).toContainText("Ein Nachtrag, der noch nicht öffentlich ist.");
    await page.getByRole("button", { name: "Änderungen verwerfen" }).click();
    const discard = page.getByRole("dialog", { name: "Änderungen verwerfen?" });
    await discard.getByRole("button", { name: "Änderungen verwerfen" }).click();
    await expect(editorText(page)).not.toContainText("Ein Nachtrag");
    await expect(page.getByText(/bleibt eine Arbeitsfassung, bis du es veröffentlichst/)).toBeVisible();
    await expect(editorText(page).locator(".fnmark")).toHaveCount(1);

    // Zurück in die Entwürfe.
    await page.getByLabel("Mehr zu diesem Essay").click();
    await page.getByRole("button", { name: "Zurück in die Entwürfe" }).click();
    await page.getByRole("dialog", { name: "Zurück in die Entwürfe?" }).getByRole("button", { name: "Zurück in die Entwürfe" }).click();
    await expect(page.getByText(/war schon einmal veröffentlicht/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Veröffentlichen", exact: true })).toBeVisible();

    // Wieder veröffentlichen: das Blatt behauptet keinen öffentlichen Text, den es gerade nicht gibt.
    await page.getByRole("button", { name: "Veröffentlichen", exact: true }).click();
    const republish = page.getByRole("dialog", { name: "Essay wieder veröffentlichen" });
    await expect(republish.getByText("Alles bereit. Der Essay wird wieder öffentlich; Adresse und Datum bleiben.")).toBeVisible();
    await expect(republish.getByText(/öffentliche Text wird/)).toHaveCount(0);
    await expect(republish.getByRole("button", { name: "Wieder veröffentlichen" })).toBeVisible();
    await republish.getByRole("button", { name: "Abbrechen" }).click();
    await expect(republish).toBeHidden();

    // Löschen – erst nach der Rückfrage.
    await page.getByLabel("Mehr zu diesem Essay").click();
    await page.getByRole("button", { name: "Löschen" }).click();
    await page.getByRole("dialog", { name: "Essay löschen?" }).getByRole("button", { name: "Löschen" }).click();
    await page.waitForURL(/\/entwuerfe$/);
    await expect(page.getByRole("heading", { name: "Noch kein Entwurf" })).toBeVisible();

    expect(cspViolations).toEqual([]);
    expect(relevant(problems)).toEqual([]);
  });

  test("derselbe Essay in zwei Fenstern: der Konflikt wird erklärt und lässt sich in beide Richtungen lösen", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("zwei"));
    const editorUrl = await startEssay(page);
    await page.getByLabel("Titel", { exact: true }).fill("Zwei Fenster");
    await expect(page.locator(".edstate")).toContainText("Gespeichert");

    const other = await context.newPage();
    await openPage(other, editorUrl);
    await expect(other.getByLabel("Titel", { exact: true })).toHaveValue("Zwei Fenster");

    // Im ersten Fenster weiterschreiben …
    await editorText(page).click();
    await page.keyboard.insertText("Geschrieben im ersten Fenster.");
    await expect(page.locator(".edstate")).toContainText("Gespeichert");

    // … im zweiten ebenfalls: der Server überschreibt nichts, der Editor fragt nach.
    await editorText(other).click();
    await other.keyboard.insertText("Geschrieben im zweiten Fenster.");
    const conflict = other.getByRole("dialog", { name: "An anderer Stelle geändert" });
    await expect(conflict).toBeVisible();
    await expect(other.locator(".edstate")).toContainText("Nicht gespeichert");
    await conflict.getByRole("button", { name: "Andere Fassung laden" }).click();
    await expect(editorText(other)).toHaveText("Geschrieben im ersten Fenster.");
    await expect(other.locator(".edstate")).toContainText("Gespeichert");

    // Jetzt gewinnt das zweite Fenster; das erste behält danach ausdrücklich seine Fassung.
    await appendText(other, " Und im zweiten ergänzt.");
    await expect(other.locator(".edstate")).toContainText("Gespeichert");
    await appendText(page, " Im ersten weitergeschrieben.");
    const again = page.getByRole("dialog", { name: "An anderer Stelle geändert" });
    await expect(again).toBeVisible();
    await again.getByRole("button", { name: "Diese Fassung behalten" }).click();
    await expect(page.locator(".edstate")).toContainText("Gespeichert");
    await reloadPage(other);
    await expect(editorText(other)).toHaveText("Geschrieben im ersten Fenster. Im ersten weitergeschrieben.");
    await other.close();

    // Ein fremder Entwurf sieht aus wie einer, den es nicht gibt.
    await context.clearCookies();
    await signInAs(context, uniqueName("fremd"));
    const response = await openPage(page, editorUrl);
    expect(response?.status()).toBe(404);

    expect(relevant(problems)).toEqual([]);
  });

  test("Funkloch: das Speichern kommt an, die Antwort nicht – kein Konflikt mit sich selbst, nichts geht verloren", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("tunnel"));
    const editorUrl = await startEssay(page);
    const state = page.locator(".edstate");
    const conflict = page.getByRole("dialog", { name: "An anderer Stelle geändert" });
    await page.getByLabel("Titel", { exact: true }).fill("Im Tunnel");
    await expect(state).toContainText("Gespeichert");

    // Das nächste Speichern erreicht den Server, seine Antwort geht unterwegs verloren.
    let lose = false;
    let lost = 0;
    await page.route(/\/schreiben\/[\w-]+$/, async (route) => {
      const request = route.request();
      if (lose && request.method() === "POST" && request.headers()["next-action"]) {
        lose = false;
        lost += 1;
        await route.fetch().catch(() => undefined);
        await route.abort("connectionreset");
        return;
      }
      await route.continue();
    });

    // Fall 1: danach wird dieselbe Fassung noch einmal geschickt.
    lose = true;
    await editorText(page).click();
    await page.keyboard.insertText("Geschrieben vor dem Tunnel.");
    await expect(state).toContainText("Nicht gespeichert");
    await expect(page.getByText(/Keine Verbindung zum Server/).first()).toBeVisible();
    expect(lost).toBe(1);
    await state.getByRole("button", { name: "Erneut versuchen" }).click();
    await expect(state).toContainText("Gespeichert");
    await expect(conflict).toHaveCount(0);

    // Fall 2: danach wird weitergeschrieben – auf dem Server liegt die eigene Fassung von eben.
    lose = true;
    await appendText(page, " Geschrieben im Tunnel.");
    await expect(state).toContainText("Nicht gespeichert");
    expect(lost).toBe(2);
    await appendText(page, " Und danach.");
    await expect(state).toContainText("Gespeichert");
    await expect(conflict).toHaveCount(0);

    // Alles Getippte liegt auf dem Server.
    await page.unroute(/\/schreiben\/[\w-]+$/);
    await openPage(page, editorUrl);
    await expect(page.getByLabel("Titel", { exact: true })).toHaveValue("Im Tunnel");
    await expect(editorText(page)).toHaveText("Geschrieben vor dem Tunnel. Geschrieben im Tunnel. Und danach.");
    await expect(state).toContainText("Gespeichert");
    await expect(conflict).toHaveCount(0);

    expect(relevant(problems)).toEqual([]);
  });

  test("Eingefügtes mit Richtungs- und Füllzeichen: sofort bereinigt, die Schreibmarke bleibt, kein Konflikt – Persisch und Emoji bleiben ganz", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("unsichtbar"));
    const editorUrl = await startEssay(page);
    const state = page.locator(".edstate");
    const conflict = page.getByRole("dialog", { name: "An anderer Stelle geändert" });
    const stats = page.getByText(/\d+\sWörter · \d+\sMin\. Lesezeit/).filter({ visible: true });
    const rawText = () => editorText(page).evaluate((element) => element.textContent ?? "");
    // U+202E dreht die Anzeige um, U+200B, U+2060, U+FEFF und U+00AD sieht man nicht.
    const HIDDEN = /[\u202a-\u202e\u2066-\u2069\u200b\u200e\u200f\u2060\ufeff\u00ad]/;

    await page.getByLabel("Titel", { exact: true }).fill("Unsichtbares");
    await editorText(page).click();
    await page.keyboard.insertText("Vorher. ");

    // Als reiner Text eingefügt – wie aus einer Nachricht kopiert.
    await pasteInto(page, { text: "\u202eAda\u200b nit\u2060suA\u202c schrieb zehn\ufeff klare Wör\u00adter über Ma\u200fschinen." });
    expect(await rawText()).toBe("Vorher. Ada nitsuA schrieb zehn klare Wörter über Maschinen.");
    // Die Schreibmarke steht hinter dem Eingefügten: Wer weiterschreibt, schreibt dort weiter.
    await page.keyboard.insertText(" Danach.");
    expect(await rawText()).toBe("Vorher. Ada nitsuA schrieb zehn klare Wörter über Maschinen. Danach.");

    // Mitten im Text eingefügt, als HTML mit Auszeichnung – wie aus einer Webseite kopiert.
    await page.keyboard.press("ControlOrMeta+Home");
    await page.keyboard.insertText("also ");
    await pasteInto(page, { text: "Erstens:\u202e ganz\u200b vorn", html: "<span>Erstens:\u202e <strong>ganz\u200b</strong> vorn</span>" });
    await page.keyboard.insertText(" folgt. ");
    expect(await rawText()).toBe("also Erstens: ganz vorn folgt. Vorher. Ada nitsuA schrieb zehn klare Wörter über Maschinen. Danach.");
    await expect(editorText(page).locator("strong")).toHaveText("ganz");

    // Getippt (oder von einer Tastatur-App geschickt) fällt es genauso weg.
    await appendText(page, " Get\u200bippt\u202e.");
    expect(await rawText()).toBe("also Erstens: ganz vorn folgt. Vorher. Ada nitsuA schrieb zehn klare Wörter über Maschinen. Danach. Getippt.");

    await expect(state).toContainText("Gespeichert");
    await expect(conflict).toHaveCount(0);
    await expect(stats).toHaveText(/^16\sWörter/);
    let stored = storedDraft(editorUrl);
    expect(stored.json).not.toMatch(HIDDEN);
    expect(JSON.parse(stored.json)).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "also Erstens: " },
            { type: "text", text: "ganz", marks: [{ type: "bold" }] },
            { type: "text", text: " vorn folgt. Vorher. Ada nitsuA schrieb zehn klare Wörter über Maschinen. Danach. Getippt." },
          ],
        },
      ],
    });

    // Persisch braucht den breitenlosen Nichtverbinder mitten im Wort. Er wird getippt, bevor das Wort fertig ist –
    // dazwischen speichert der Editor (der Server lässt den Verbinder am Zeilenende weg): Das ist kein Konflikt,
    // und der Verbinder ist danach noch da.
    await appendText(page, " می\u200c");
    await expect(state).toContainText("Speichert");
    await expect(state).toContainText("Gespeichert");
    expect(storedDraft(editorUrl).json).toContain("Getippt. می\"");
    await page.keyboard.insertText("خواهم 👨\u200d👩\u200d👧 ");
    await page.keyboard.insertText("q" + "\u0301".repeat(40) + " Ende");
    await expect(state).toContainText("Speichert");
    await expect(state).toContainText("Gespeichert");
    await expect(conflict).toHaveCount(0);
    stored = storedDraft(editorUrl);
    expect(stored.json).toContain("Getippt. می\u200cخواهم 👨\u200d👩\u200d👧 q" + "\u0301".repeat(6) + " Ende");
    const text = await rawText();
    expect(text).toContain("می\u200cخواهم 👨\u200d👩\u200d👧 q" + "\u0301".repeat(6) + " Ende");

    // Die Fußnote zählt und übernimmt, was der Server speichert.
    await page.getByRole("button", { name: "Fußnote", exact: true }).click();
    const note = page.getByRole("dialog", { name: "Fußnote einfügen" });
    await note.getByLabel("Text der Fußnote").fill("\u202eEine\u200b Anmerkung\u2060");
    await expect(note.getByText("486 Zeichen frei.")).toBeVisible();
    await note.getByRole("button", { name: "Einfügen" }).click();
    await expect(editorText(page).locator(".fnmark")).toHaveAttribute("data-footnote", "Eine Anmerkung");
    await expect(state).toContainText("Gespeichert");
    await expect(conflict).toHaveCount(0);

    // Neu laden: derselbe Text, dieselbe Zahl der Wörter (jetzt vom Server gezählt) – und das bloße Öffnen speichert nichts neu.
    const words = await stats.textContent();
    stored = storedDraft(editorUrl);
    const checked = actionAnswered(page);
    await reloadPage(page);
    await checked;
    await expect(state).toContainText("Gespeichert");
    await expect(conflict).toHaveCount(0);
    expect(await rawText()).toBe(text);
    await expect(stats).toHaveText(words ?? "");
    expect(storedDraft(editorUrl)).toEqual(stored);

    // Weiterschreiben nach dem Neuladen: auch jetzt kein Konflikt.
    await appendText(page, " Und weiter.");
    await expect(state).toContainText("Speichert");
    await expect(state).toContainText("Gespeichert");
    await expect(conflict).toHaveCount(0);
    expect(storedDraft(editorUrl).revision).toBe(stored.revision + 1);

    expect(relevant(problems)).toEqual([]);
  });

  test("Titel der Seite: der Entwurf steht vorn – ein anderes Konto bekommt „Nicht gefunden“ und erfährt den Titel nicht", async ({ page, context, browser, baseURL }) => {
    await signInAs(context, uniqueName("titel"));
    const editorUrl = await startEssay(page);
    await expect(page).toHaveTitle(/^Ohne Titel – Essay schreiben – /);
    const title = `Geheimer Arbeitstitel ${Date.now()}`;
    await page.getByLabel("Titel", { exact: true }).fill(title);
    await editorText(page).click();
    await page.keyboard.insertText("Ein Anfang.");
    await expect(page.locator(".edstate")).toContainText("Gespeichert");
    // Neu geladen nennt der Reiter des Browsers den Entwurf: Mehrere offene Entwürfe lassen sich unterscheiden.
    await reloadPage(page);
    await expect(page).toHaveTitle(new RegExp(`^${title} – Essay schreiben – `));

    // Ein anderes Mitglied ruft dieselbe Adresse auf: 404, „Nicht gefunden“ – und der Titel steht nirgends in der Antwort.
    const other = await browser.newContext({ baseURL });
    await signInAs(other, uniqueName("fremd"));
    const path = new URL(editorUrl).pathname;
    const answer = await other.request.get(path);
    expect(answer.status()).toBe(404);
    const html = await answer.text();
    expect(html).toMatch(/<title>Nicht gefunden – [^<]+<\/title>/);
    expect(html).not.toContain("Geheimer Arbeitstitel");
    expect(html).not.toContain("Essay schreiben –");
    await other.close();
  });

  test("Entwürfe: ohne Titel, löschen mit Rückfrage; Gäste werden zur Anmeldung geführt", async ({ page, context }) => {
    await openPage(page, "/entwuerfe");
    await expect(page).toHaveURL(/\/anmelden\?weiter=%2Fentwuerfe|\/anmelden\?weiter=\/entwuerfe/);
    await openPage(page, "/schreiben");
    await expect(page).toHaveURL(/\/anmelden/);

    await signInAs(context, uniqueName("liste"));
    await startEssay(page);
    await editorText(page).click();
    await page.keyboard.insertText("Ein Anfang ohne Titel.");
    await expect(page.locator(".edstate")).toContainText("Gespeichert");

    // Der Link „Entwürfe“ führt zurück – gespeichert ist schon.
    await page.getByRole("link", { name: "Entwürfe", exact: true }).click();
    await page.waitForURL(/\/entwuerfe$/);
    const row = page.getByRole("listitem").filter({ hasText: "Ein Anfang ohne Titel." });
    await expect(row.getByRole("heading", { name: "Ohne Titel" })).toBeVisible();
    await expect(row.getByText("Entwurf", { exact: true })).toBeVisible();
    await expect(row.getByText(/4\sWörter/)).toBeVisible();

    await row.getByRole("button", { name: "„Ohne Titel“ löschen" }).click();
    const dialog = page.getByRole("dialog", { name: "Entwurf löschen?" });
    await dialog.getByRole("button", { name: "Abbrechen" }).click();
    await expect(row).toBeVisible();
    await row.getByRole("button", { name: "„Ohne Titel“ löschen" }).click();
    await dialog.getByRole("button", { name: "Löschen" }).click();
    await expect(page.getByRole("heading", { name: "Noch kein Entwurf" })).toBeVisible();
  });
});
