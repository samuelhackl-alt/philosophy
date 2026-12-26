import { execFileSync } from "node:child_process";

import { expect, test, type Page } from "@playwright/test";

import { CONNECTION_FAILED, dataDir, makeActionsStale, seedDemoContent, signInAs, uniqueName, watchForProblems, withoutConnectionNoise } from "./support";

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

test("am schmalen Telefon steht der Name über der Thinkle ganz da, der Knopf heißt, wie er aussieht", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto(`/t/${thinkleId}`);

  // Kennzeichen und „Folgen“ rücken unter den Namen, statt ihn auf wenige Buchstaben zu kürzen
  const name = page.locator(".root__head .root__name");
  await expect(name).toBeVisible();
  // (die Höhe einer Zeile ist kein ganzer Pixel: ein Pixel Rundung zählt nicht, eine fehlende Zeile schon)
  const cut = await name.evaluate((node) => node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight + 1);
  expect(cut, "der Name ist abgeschnitten").toBe(false);
  await expect(page.locator(".root__head").getByRole("button", { name: /folgen$/ })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Was auf dem Knopf steht, steht auch in seinem Namen – in derselben Reihenfolge (Sprachsteuerung)
  const resonance = page.locator("article.root").getByRole("button", { name: /Resonanz geben/ });
  const label = (await resonance.getAttribute("aria-label")) ?? "";
  const shown = (await resonance.innerText()).replace(/\s+/g, " ").trim();
  expect(shown).toMatch(/^\d[\d.]* Resonanz$/);
  expect(label).toContain(shown);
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
  // die Meldung dazu ist ein ganzer Satz
  await expect(page.locator(".toast").filter({ hasText: "Die Antwort ist gelöscht." })).toBeVisible();
  await expect(page.locator(`#${ownId}`)).toHaveCount(0);
  await expect(page.getByText(text)).toHaveCount(0);
  expectNoProblems(problems);
});

test("Antwortleiste im Funkloch, nach einer neuen Version und ohne Sitzung: der Text bleibt", async ({ page, context }) => {
  const problems = watchForProblems(page);
  const member = uniqueName("funkloch");
  await signInAs(context, member);
  await page.goto(`/t/${thinkleId}`);
  const field = page.getByRole("textbox", { name: /als Text schreiben/ });
  const send = page.getByRole("button", { name: "Antwort senden" });
  const message = page.locator(".replybar__msg");
  const text = `Eine Antwort aus dem Funkloch ${Date.now()}.`;
  await field.fill(text);

  // Kein Netz – nur für diesen einen Klick: keine Fehlerseite, der Text steht noch im Feld.
  await context.setOffline(true);
  await send.click();
  await expect(message).toHaveText(CONNECTION_FAILED);
  await expect(field).toHaveValue(text);
  // … und die Meldung ist zu lesen (sie stand hier einmal weiß auf weiß).
  expect(await message.evaluate((element) => getComputedStyle(element).color)).not.toBe("rgb(255, 255, 255)");
  await context.setOffline(false);

  // Die Seite ist älter als der Server (neue Version eingespielt).
  const fresh = await makeActionsStale(page);
  await send.click();
  await expect(message).toHaveText("Thinkle wurde gerade aktualisiert. Lade die Seite neu – dein Text bleibt bis dahin hier stehen.");
  await expect(field).toHaveValue(text);
  await fresh();

  // Die Sitzung ist weg: der Hinweis spricht vom Antworten und führt zur Anmeldung.
  await context.clearCookies();
  await send.click();
  await expect(message).toContainText("Melde dich an, um zu antworten.");
  const login = message.getByRole("link", { name: "Anmelden" });
  await expect(login).toHaveAttribute("href", `/anmelden?weiter=${encodeURIComponent(`/t/${thinkleId}#antworten-feld`)}`);
  await expect(field).toHaveValue(text);
  await login.click();
  await expect(page).toHaveURL(/\/anmelden\?weiter=/);

  // Wieder angemeldet (hier per Cookie) und zurück im Gespräch: der Text ist mitgereist und geht jetzt durch.
  await signInAs(context, member);
  await page.goto(`/t/${thinkleId}#antworten-feld`);
  await expect(page.getByRole("textbox", { name: /als Text schreiben/ })).toHaveValue(text);
  await page.getByRole("button", { name: "Antwort senden" }).click();
  await expect(page.locator("#antworten article").filter({ hasText: text })).toBeVisible();
  await expect(page.getByRole("textbox", { name: /als Text schreiben/ })).toHaveValue("");
  expectNoProblems(withoutConnectionNoise(problems));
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
