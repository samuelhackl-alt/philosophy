import { execFileSync } from "node:child_process";

import { expect, test, type Page } from "@playwright/test";

import { dataDir, seedDemoContent, signInAs, uniqueName, watchForProblems } from "./support";

/**
 * Die Seite einer Thinkle und ihr Gespräch: antworten, Resonanz, Melden, Löschen, KI-Agent
 * mit Freigabe – und was Gäste stattdessen sehen.
 */

/** Eine Thinkle aus den Beispielinhalten, die schon Antworten hat (per Skript aus der Datenbank gelesen). */
function seededThinkleId(): string {
  const script = `
    const Database = require("better-sqlite3");
    const db = new Database(process.argv[1] + "/thinkle.db", { readonly: true });
    const row = db.prepare("select p.id from posts p where p.status = 'published' and p.kind = 'text' and p.reply_to_id is null and p.agent_role is null and (select count(*) from posts r where r.reply_to_id = p.id and r.status = 'published') >= 2 order by p.published_at desc limit 1").get();
    process.stdout.write(row ? row.id : "");
  `;
  const id = execFileSync("node", ["-e", script, dataDir], { encoding: "utf8" }).trim();
  if (!id) throw new Error("Keine Beispiel-Thinkle mit Antworten gefunden.");
  return id;
}

/** Prüft am Ende, dass die Konsole sauber blieb (vorab geladene Seiten anderer Bereiche zählen nicht). */
function expectNoProblems(problems: string[]): void {
  expect(problems.filter((problem) => !problem.includes("_rsc=") && !problem.includes("404"))).toEqual([]);
}

/** Schreibt eine Antwort in die Antwortleiste und sendet sie. */
async function answer(page: Page, text: string): Promise<void> {
  const field = page.getByRole("textbox", { name: /als Text schreiben/ });
  await field.fill(text);
  await page.getByRole("button", { name: "Antwort senden" }).click();
  await expect(page.locator("#antworten article").filter({ hasText: text })).toBeVisible();
}

let thinkleId = "";

test.beforeAll(() => {
  seedDemoContent();
  thinkleId = seededThinkleId();
});

test("ein Gast sieht das Gespräch und Einladungen statt Formularen", async ({ page }) => {
  const problems = watchForProblems(page);
  await page.goto(`/t/${thinkleId}`);

  await expect(page.getByRole("heading", { level: 1 })).toContainText("Thinkle von");
  await expect(page.getByRole("heading", { level: 2, name: /Antworten/ })).toBeVisible();
  expect(await page.locator("#antworten article").count()).toBeGreaterThanOrEqual(2);

  // statt der Antwortleiste: die Einladung
  await expect(page.getByRole("textbox", { name: /als Text schreiben/ })).toHaveCount(0);
  const invite = page.locator("#antworten").getByRole("heading", { name: "Antworte mit." });
  await expect(invite).toBeVisible();
  await expect(page.locator("#antworten").getByRole("link", { name: "Konto erstellen" })).toBeVisible();
  // KI-Agenten sind Mitgliedern vorbehalten
  await expect(page.getByRole("button", { name: "KI-Agent dazuholen" })).toHaveCount(0);

  // Resonanz und Melden öffnen die Einladung zum Konto
  await page.locator("article.root").getByRole("button", { name: /Resonanz geben/ }).click();
  const dialog = page.getByRole("dialog", { name: "Denk mit." });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Schließen" }).click();
  await expect(dialog).toBeHidden();

  await page.locator(".topbar--sub summary").click();
  await page.getByRole("button", { name: "Melden" }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Um etwas zu melden");
  expectNoProblems(problems);
});

test("ein Mitglied antwortet, gibt Resonanz, meldet und löscht die eigene Antwort", async ({ page, context }) => {
  const problems = watchForProblems(page);
  await signInAs(context, uniqueName("gespraech"));
  await page.goto(`/t/${thinkleId}`);

  // antworten: die neue Antwort steht an Ort und Stelle im Gespräch
  const text = `Ein Einwand aus dem Test ${Date.now()}: Vielleicht zählt beides.`;
  await answer(page, text);
  const own = page.locator("#antworten article").filter({ hasText: text });
  await expect(page.getByRole("textbox", { name: /als Text schreiben/ })).toHaveValue("");
  await expect(page.locator("#antworten").getByRole("status").filter({ hasText: "Deine Antwort steht im Gespräch." })).toHaveCount(1);

  // Resonanz auf eine fremde Antwort übersteht das Neuladen
  const other = page.locator("#antworten article").filter({ hasNotText: text }).filter({ has: page.getByRole("button", { name: /Resonanz geben/ }) }).first();
  const otherId = await other.getAttribute("id");
  expect(otherId).toBeTruthy();
  await other.getByRole("button", { name: /Resonanz geben/ }).click();
  await expect(page.locator(`#${otherId}`).getByRole("button", { name: /Resonanz zurücknehmen/ })).toBeVisible();
  // Der Server bestätigt im Hintergrund – kurz warten, dann neu laden.
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.locator(`#${otherId}`).getByRole("button", { name: /Resonanz zurücknehmen/ })).toBeVisible();

  // Melden: Grund wählen, absenden, Bestätigung im Dialog
  await page.locator(`#${otherId} summary`).click();
  await page.locator(`#${otherId}`).getByRole("button", { name: "Melden" }).click();
  const report = page.getByRole("dialog", { name: "Beitrag melden" });
  await expect(report).toBeVisible();
  await report.getByRole("button", { name: "Meldung absenden" }).click();
  await expect(report.getByText("Wähle einen Grund für die Meldung.")).toBeVisible();
  await report.getByRole("radio", { name: "Etwas anderes" }).check();
  await report.getByRole("button", { name: "Meldung absenden" }).click();
  await expect(report.getByText(/braucht die Moderation deine Erläuterung/)).toBeVisible();
  await report.getByRole("textbox", { name: /Erläuterung/ }).fill("Nur ein Test der Meldung.");
  await report.getByRole("button", { name: "Meldung absenden" }).click();
  await expect(report.getByText("Deine Meldung ist bei der Moderation angekommen.")).toBeVisible();
  await report.getByRole("button", { name: "Fertig" }).click();
  await expect(report).toBeHidden();

  // die eigene Antwort löschen
  const ownId = await own.getAttribute("id");
  await page.locator(`#${ownId} summary`).click();
  await page.locator(`#${ownId}`).getByRole("button", { name: "Löschen" }).click();
  const confirm = page.getByRole("dialog", { name: "Die Antwort löschen?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Löschen" }).click();
  await expect(confirm).toBeHidden();
  await expect(page.locator(`#${ownId}`)).toHaveCount(0);
  await expect(page.getByText(text)).toHaveCount(0);
  expectNoProblems(problems);
});

test("KI-Agent: Rückfrage anfordern, Entwurf lesen, freigeben", async ({ page, context }) => {
  const problems = watchForProblems(page);
  const name = uniqueName("agent");
  await signInAs(context, name);
  await page.goto(`/t/${thinkleId}`);

  await page.getByRole("button", { name: "KI-Agent dazuholen" }).click();
  const panel = page.locator("#ki");
  await expect(panel.getByRole("radio", { name: /Rückfrage/ })).toBeChecked();
  await expect(panel.getByText(/Heute noch \d+ von \d+ Entwürfen möglich\./)).toBeVisible();
  await expect(panel.getByRole("link", { name: "So arbeiten KI-Agenten hier" })).toHaveAttribute("href", "/ki");
  await panel.getByRole("button", { name: "Entwurf schreiben lassen" }).click();

  // der Entwurf erscheint – nur für dieses Mitglied
  const approve = panel.getByRole("button", { name: "Freigeben" });
  await expect(approve).toBeVisible({ timeout: 30_000 });
  await expect(panel).toContainText("Nur du siehst diesen Entwurf.");
  await expect(panel.getByRole("button", { name: "Neu erzeugen" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Verwerfen" })).toBeVisible();
  const draftText = (await panel.locator(".ki__text").innerText()).trim();
  expect(draftText.length).toBeGreaterThan(10);

  // ein wartender Entwurf ist nach dem Neuladen wieder da
  await page.reload();
  await expect(page.locator("#ki").getByRole("button", { name: "Freigeben" })).toBeVisible();

  // die Mitteilung dazu führt zum Entwurf
  await page.goto("/mitteilungen");
  await page.getByRole("link", { name: /Ein KI-Beitrag wartet auf deine Freigabe\./ }).click();
  await expect(page).toHaveURL(new RegExp(`/t/${thinkleId}#ki$`));

  // freigeben: der Beitrag steht gekennzeichnet im Gespräch
  await page.locator("#ki").getByRole("button", { name: "Freigeben" }).click();
  const published = page
    .locator("#antworten article.post--ki")
    .filter({ hasText: draftText.slice(0, 40) })
    .filter({ has: page.locator(".ki__by", { hasText: new RegExp(name, "i") }) });
  await expect(published).toBeVisible();
  await expect(published).toContainText("KI-Agent · Rückfrage");
  await expect(published).toContainText("freigegeben von");
  // der Entwurf ist weg, der Agent lässt sich wieder dazuholen
  await expect(page.getByRole("button", { name: "KI-Agent dazuholen" })).toBeVisible();

  // nichts wartet mehr: die Mitteilung ist mit der Freigabe verschwunden
  await page.goto("/mitteilungen");
  await expect(page.getByRole("heading", { level: 1, name: "Mitteilungen" })).toBeVisible();
  await expect(page.getByText("wartet auf deine Freigabe")).toHaveCount(0);
  expectNoProblems(problems);
});
