import { type BrowserContext, expect, type Page, test } from "@playwright/test";

import { openPage, reloadPage, signInAs, uniqueName, watchForProblems } from "./support";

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
