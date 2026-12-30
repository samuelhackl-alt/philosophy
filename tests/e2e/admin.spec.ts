import { execFileSync } from "node:child_process";

import { expect, test, type Page } from "@playwright/test";

import { dataDir, openPage, seedDemoContent, sidewaysOverflow, signInAs, uniqueName, watchForProblems } from "./support";

/**
 * Der Bereich der Moderation (/admin): Meldung mit Empfehlung der KI-Moderation, Veto bestätigen
 * und wieder einblenden, Konten sperren und entsperren, Themen anlegen und umbenennen,
 * Beispielinhalte entfernen und einspielen – und dass ohne Rechte niemand hineinkommt.
 *
 * Braucht einen Server mit KI (AI_PROVIDER=mock): der Beispiel-Anbieter schlägt bei groben
 * Beschimpfungen ein Veto vor.
 */

test.describe.configure({ mode: "serial" });

/** Zählt in der Datenbank des getesteten Servers (nur lesend). */
function countRows(sql: string): number {
  const script = `
    const Database = require("better-sqlite3");
    const db = new Database(process.argv[1] + "/thinkle.db", { readonly: true });
    process.stdout.write(String(db.prepare(process.argv[2]).get().n));
  `;
  return Number(execFileSync("node", ["-e", script, dataDir, sql], { encoding: "utf8" }).trim());
}

/** Konsole sauber? Vorab geladene Seiten anderer Bereiche und bewusst ausgelöste 404 zählen nicht. */
function expectNoProblems(problems: string[]): void {
  expect(problems.filter((problem) => !problem.includes("_rsc=") && !problem.includes("404"))).toEqual([]);
}

/** Teilt auf /neu eine Text-Thinkle und liefert ihre Kennung. */
async function shareText(page: Page, text: string): Promise<string> {
  await openPage(page, "/neu");
  await page.getByRole("textbox", { name: "Dein Gedanke" }).fill(text);
  await page.getByRole("button", { name: "Teilen" }).click();
  await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
  return new URL(page.url()).pathname.split("/").pop() ?? "";
}

/** Meldet die Thinkle auf ihrer Seite mit dem Grund `reason` (als angemeldetes Mitglied). */
async function reportPost(page: Page, postId: string, reason: string): Promise<void> {
  await openPage(page, `/t/${postId}`);
  // `openPage` hat gewartet, bis die Seite lebt: das Menü „Mehr“ öffnet beim ersten Klick, „Melden“ reagiert.
  await page.locator(".topbar--sub summary").click();
  await page.getByRole("button", { name: "Melden" }).click();
  const report = page.getByRole("dialog", { name: "Beitrag melden" });
  await report.getByRole("radio", { name: reason }).check();
  await report.getByRole("button", { name: "Meldung absenden" }).click();
  await expect(report.getByText("Deine Meldung ist bei der Moderation angekommen.")).toBeVisible();
}

/** Bestätigt die offene Rückfrage mit dem Knopf `confirm` und wartet, bis sie sich schließt. */
async function confirmDialog(page: Page, title: string, confirm: string): Promise<void> {
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: confirm, exact: true }).click();
  await expect(dialog).toBeHidden();
}

test.beforeAll(() => {
  seedDemoContent();
});

test("ohne Moderationsrechte gibt es keinen Zugang", async ({ page, context }) => {
  // Gäste gehen zur Anmeldung
  await openPage(page, "/admin");
  await expect(page).toHaveURL(/\/anmelden\?weiter=%2Fadmin/);

  // Mitglieder ohne Rechte sehen dieselbe Seite wie bei einer falschen Adresse
  await signInAs(context, uniqueName("mitglied"));
  const response = await openPage(page, "/admin");
  expect(response?.status()).toBe(404);
  // … auch im Titel des Fensters: nichts verrät, dass es hier eine Moderation gibt
  await expect(page).toHaveTitle(/^Nicht gefunden – /);
  await expect(page.getByRole("heading", { level: 1, name: "Moderation" })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Bereiche der Moderation" })).toHaveCount(0);
  for (const area of ["beitraege", "themen", "konten", "betrieb"]) {
    const other = await page.request.get(`/admin?bereich=${area}`);
    expect(other.status()).toBe(404);
  }
});

test("am schmalen Telefon steht der gewählte Bereich im Blick, jeder Bereich hat seinen eigenen Titel", async ({ page, context }) => {
  const problems = watchForProblems(page);
  await signInAs(context, uniqueName("leitung"), { admin: true });
  await page.setViewportSize({ width: 320, height: 568 });
  const areas = [
    ["meldungen", "Meldungen"],
    ["beitraege", "Beiträge"],
    ["themen", "Themen"],
    ["konten", "Konten"],
    ["betrieb", "Betrieb"],
  ] as const;
  for (const [area, label] of areas) {
    await openPage(page, `/admin?bereich=${area}`);
    await expect(page).toHaveTitle(new RegExp(`^${label} – Moderation – `));
    const current = page.getByRole("navigation", { name: "Bereiche der Moderation" }).locator("[aria-current]");
    await expect(current).toHaveText(new RegExp(label));
    // ganz zu sehen, nicht nur angeschnitten – auch der letzte Reiter, der sonst rechts aus dem Bild liefe
    await expect(current).toBeInViewport({ ratio: 1 });
    // die Seite selbst rollt dabei nicht zur Seite
    expect(await sidewaysOverflow(page), `${area}: die Seite rollt seitwärts`).toBe(0);
  }
  expectNoProblems(problems);
});

test("Meldung mit KI-Empfehlung: Veto bestätigen, Beitrag ist weg, wieder einblenden", async ({ page, context, browser }) => {
  const problems = watchForProblems(page);
  const mark = uniqueName("veto");
  const text = `Wer das anders sieht, ist ein Vollidiot. ${mark}`;

  // ein Mitglied schreibt, ein anderes meldet
  await signInAs(context, uniqueName("autorin"));
  const postId = await shareText(page, text);
  expect(postId).not.toBe("");

  await context.clearCookies();
  await signInAs(context, uniqueName("melderin"));
  await reportPost(page, postId, "Beleidigung oder Herabwürdigung");

  // die Moderation sieht die Meldung mit der Empfehlung
  await context.clearCookies();
  await signInAs(context, uniqueName("leitung"), { admin: true });
  await openPage(page, "/admin");
  await expect(page.getByRole("heading", { level: 1, name: "Moderation" })).toBeVisible();
  await expect(page.locator(".pagehead")).toContainText(/offene Meldung/);
  const entry = page.locator(".modreport").filter({ hasText: mark });
  await expect(entry).toBeVisible();
  await expect(entry).toContainText("Beleidigung oder Herabwürdigung");
  await expect(entry).toContainText("gemeldet von");
  const recommendation = entry.getByRole("region", { name: "Empfehlung der KI-Moderation" });
  // die Prüfung läuft im Hintergrund; die Seite fragt von selbst nach
  await expect(recommendation.getByText("Veto vorgeschlagen")).toBeVisible({ timeout: 30_000 });
  await expect(recommendation).toContainText("Regel");
  await expect(recommendation).toContainText("Beleidigung");
  await expect(recommendation).toContainText("beispiel-ki");
  await expect(recommendation).toContainText("nur eine Empfehlung");

  await recommendation.getByRole("button", { name: /Veto bestätigen/ }).click();
  await confirmDialog(page, "Veto bestätigen?", "Veto bestätigen");
  await expect(page.getByText(/Veto bestätigt\. Der Beitrag ist ausgeblendet/)).toBeVisible();
  await expect(page.locator(".modreport").filter({ hasText: mark })).toHaveCount(0);

  // unter „Erledigt“ steht die Entscheidung
  await page.getByRole("navigation", { name: "Stand der Meldungen" }).getByRole("link", { name: "Erledigt" }).click();
  const settled = page.locator(".modreport").filter({ hasText: mark });
  await expect(settled).toContainText("Als berechtigt entschieden");
  await expect(settled).toContainText("Veto bestätigt");

  // für Gäste ist der Beitrag weg
  const guestContext = await browser.newContext();
  const guest = await guestContext.newPage();
  await openPage(guest, `/t/${postId}`);
  await expect(guest.getByText(mark)).toHaveCount(0);

  // unter „Beiträge“ steht er mit Grund, und lässt sich wieder einblenden
  await page.getByRole("navigation", { name: "Bereiche der Moderation" }).getByRole("link", { name: "Beiträge" }).click();
  const hidden = page.locator(".modreport").filter({ hasText: mark });
  await expect(hidden).toBeVisible();
  await expect(hidden).toContainText("Ausgeblendet nach KI-Veto, bestätigt von der Moderation");
  await expect(hidden.locator(".modfacts")).toContainText("Ausgeblendet von");
  await hidden.getByRole("button", { name: /Wieder einblenden/ }).click();
  await confirmDialog(page, "Beitrag wieder einblenden?", "Einblenden");
  await expect(page.getByText("Der Beitrag ist wieder für alle sichtbar.")).toBeVisible();
  await expect(page.locator(".modreport").filter({ hasText: mark })).toHaveCount(0);

  await openPage(guest, `/t/${postId}`);
  await expect(guest.getByText(mark).first()).toBeVisible();
  await guestContext.close();
  expectNoProblems(problems);
});

test("eine Meldung verwerfen und eine KI-Prüfung von Hand anfordern", async ({ page, context }) => {
  const problems = watchForProblems(page);
  const mark = uniqueName("ruhig");
  await signInAs(context, uniqueName("autor"));
  const postId = await shareText(page, `Ein ruhiger Gedanke, der niemanden angreift. ${mark}`);

  await context.clearCookies();
  await signInAs(context, uniqueName("melder"));
  await reportPost(page, postId, "Spam oder Werbung");

  await context.clearCookies();
  await signInAs(context, uniqueName("leitung"), { admin: true });
  await openPage(page, "/admin");
  const entry = page.locator(".modreport").filter({ hasText: mark });
  const recommendation = entry.getByRole("region", { name: "Empfehlung der KI-Moderation" });
  await expect(recommendation.getByText("Kein Veto")).toBeVisible({ timeout: 30_000 });

  // von Hand noch einmal prüfen lassen: der Stand „wird geprüft“ weicht von selbst dem Ergebnis
  await recommendation.getByRole("button", { name: /Erneut prüfen lassen/ }).click();
  await expect(page.getByText("Die KI-Moderation prüft den Beitrag. Das dauert einen Augenblick.")).toBeVisible();
  await expect(recommendation.getByText("Kein Veto")).toBeVisible({ timeout: 30_000 });

  await entry.getByRole("button", { name: /Meldung verwerfen/ }).click();
  await confirmDialog(page, "Meldung verwerfen?", "Verwerfen");
  await expect(page.locator(".modreport").filter({ hasText: mark })).toHaveCount(0);
  await openPage(page, "/admin?status=erledigt");
  await expect(page.locator(".modreport").filter({ hasText: mark })).toContainText("Verworfen");
  expectNoProblems(problems);
});

test("ein Konto sperren und entsperren", async ({ page, context, browser }) => {
  const problems = watchForProblems(page);
  const member = uniqueName("stoerer");
  const admin = uniqueName("leitung");

  // das Mitglied ist in einem eigenen Browser angemeldet
  const memberContext = await browser.newContext();
  await signInAs(memberContext, member);
  const memberPage = await memberContext.newPage();
  await openPage(memberPage, "/einstellungen");
  await expect(memberPage).toHaveURL(/\/einstellungen/);

  await signInAs(context, admin, { admin: true });
  await openPage(page, "/admin?bereich=konten");
  await page.getByRole("searchbox", { name: "Konten durchsuchen" }).fill(member);
  await page.getByRole("button", { name: "Suchen" }).click();
  await expect(page).toHaveURL(new RegExp(`q=${member}`));
  const row = page.locator(".modaccount").filter({ hasText: `@${member}` });
  await expect(row).toHaveCount(1);
  // die E-Mail-Adresse steht nur hier
  await expect(row).toContainText(`${member}@example.org`);

  await row.getByRole("button", { name: /Sperren/ }).click();
  await confirmDialog(page, "Konto sperren?", "Sperren");
  await expect(row.getByText("Gesperrt")).toBeVisible();
  await expect(row.getByRole("button", { name: /Entsperren/ })).toBeVisible();

  // die Sitzung des Mitglieds ist beendet – und die Anmeldeseite sagt ihm, warum
  await openPage(memberPage, "/einstellungen");
  await expect(memberPage).toHaveURL(/\/anmelden/);
  const suspendedNotice = memberPage.getByText("Du wurdest abgemeldet, weil dein Konto gesperrt ist. Wenn du das für einen Irrtum hältst, wende dich an die Moderation.");
  await expect(suspendedNotice).toBeVisible();
  // ein Browser, der nie in diesem Konto angemeldet war, erfährt davon nichts
  const strangerContext = await browser.newContext();
  const strangerPage = await strangerContext.newPage();
  await openPage(strangerPage, "/anmelden");
  await expect(strangerPage.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
  await expect(strangerPage.getByText("gesperrt")).toHaveCount(0);
  await strangerContext.close();

  // Filter „Gesperrt“ zeigt das Konto, „Aktiv“ nicht
  await page.getByRole("navigation", { name: "Konten nach Stand" }).getByRole("link", { name: "Aktiv" }).click();
  await expect(page.locator(".modaccount").filter({ hasText: `@${member}` })).toHaveCount(0);
  await page.getByRole("navigation", { name: "Konten nach Stand" }).getByRole("link", { name: "Gesperrt" }).click();
  const suspended = page.locator(".modaccount").filter({ hasText: `@${member}` });
  await expect(suspended).toHaveCount(1);

  await suspended.getByRole("button", { name: /Entsperren/ }).click();
  await confirmDialog(page, "Konto entsperren?", "Entsperren");
  await expect(page.locator(".modaccount").filter({ hasText: `@${member}` })).toHaveCount(0);
  // mit der Sperre geht auch der Hinweis
  await openPage(memberPage, "/anmelden");
  await expect(memberPage.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
  await expect(suspendedNotice).toHaveCount(0);

  // das eigene Konto lässt sich nie sperren
  await openPage(page, `/admin?bereich=konten&q=${admin}`);
  const own = page.locator(".modaccount").filter({ hasText: `@${admin}` });
  await expect(own).toContainText("Dein eigenes Konto kannst du hier nicht sperren.");
  await expect(own.getByRole("button", { name: /Sperren/ })).toHaveCount(0);

  await memberContext.close();
  expectNoProblems(problems);
});

test("ein Thema anlegen, umbenennen und entfernen", async ({ page, context }) => {
  const problems = watchForProblems(page);
  const name = `Probe ${uniqueName("t").slice(2)}`;
  const renamed = `${name} neu`;
  await signInAs(context, uniqueName("leitung"), { admin: true });
  await openPage(page, "/admin?bereich=themen");

  await page.getByRole("button", { name: "Thema anlegen" }).click();
  const sheet = page.getByRole("dialog", { name: "Thema anlegen" });
  await expect(sheet).toBeVisible();
  // ohne Namen meldet der Server, was fehlt (das Pflichtfeld des Browsers wird hier umgangen)
  await sheet.getByRole("textbox", { name: "Name" }).fill("x");
  await sheet.getByRole("button", { name: "Thema anlegen" }).click();
  await expect(sheet.getByText("Der Name eines Themas braucht mindestens 2 Zeichen.")).toBeVisible();
  // eine unmögliche Position: der eigene Satz am Feld, nicht die Sprechblase des Browsers –
  // und das Feld bekommt den Fokus
  await sheet.getByRole("textbox", { name: "Name" }).fill(name);
  await sheet.getByRole("textbox", { name: /Position/ }).fill("-1");
  await sheet.getByRole("button", { name: "Thema anlegen" }).click();
  await expect(sheet.getByText("Die Position ist eine ganze Zahl ab 0.", { exact: true })).toBeVisible();
  await expect(sheet.getByRole("textbox", { name: /Position/ })).toBeFocused();
  await expect(sheet.getByRole("textbox", { name: /Position/ })).toHaveValue("-1");
  await sheet.getByRole("textbox", { name: /Position/ }).fill("");
  // ein leerer Farbton: der Fokus geht ins Zahlenfeld, und der Fehlertext gehört zu ihm (ein Screenreader liest ihn dort vor)
  const hueNumber = sheet.getByRole("textbox", { name: "Farbton als Zahl" });
  await expect(hueNumber).toHaveAccessibleDescription("0 bis 359 auf dem Farbkreis. Jedes Thema hat seinen eigenen Ton.");
  await hueNumber.fill("");
  await sheet.getByRole("button", { name: "Thema anlegen" }).click();
  await expect(hueNumber).toBeFocused();
  await expect(hueNumber).toHaveAttribute("aria-invalid", "true");
  await expect(hueNumber).toHaveAccessibleDescription(/Der Farbton ist eine ganze Zahl von 0 bis 359\.$/);

  await sheet.getByRole("textbox", { name: "Name" }).fill(name);
  await sheet.getByRole("textbox", { name: "Beschreibung" }).fill("Ein Thema nur für den Test. Es verschwindet gleich wieder.");
  await sheet.getByRole("textbox", { name: "Farbton als Zahl" }).fill("135");
  // die Vorschau folgt dem Farbton sofort
  await expect(sheet.locator(".modhue__preview .themabubble")).toHaveAttribute("style", /--h:\s*135/);
  await expect(sheet.getByRole("slider", { name: "Farbton" })).toHaveValue("135");
  await sheet.getByRole("button", { name: "Thema anlegen" }).click();
  await expect(sheet).toBeHidden();

  const row = page.locator(".modtopic").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Farbton 135");

  await row.getByRole("button", { name: /Bearbeiten/ }).click();
  const edit = page.getByRole("dialog", { name: "Thema bearbeiten" });
  await edit.getByRole("textbox", { name: "Name" }).fill(renamed);
  await edit.getByRole("button", { name: "Speichern" }).click();
  await expect(edit).toBeHidden();
  const renamedRow = page.locator(".modtopic").filter({ hasText: renamed });
  await expect(renamedRow).toHaveCount(1);

  // ein Thema aus dem Grundbestand lässt sich nicht entfernen, dieses schon
  await expect(page.locator(".modtopic").filter({ hasText: "Grundbestand" }).first().getByRole("button", { name: /Entfernen/ })).toHaveCount(0);
  await renamedRow.getByRole("button", { name: /Entfernen/ }).click();
  await confirmDialog(page, "Thema entfernen?", "Entfernen");
  await expect(page.locator(".modtopic").filter({ hasText: renamed })).toHaveCount(0);
  expectNoProblems(problems);
});

test("Themen: die Verwaltung nennt so viele Beiträge wie die Seite des Themas", async ({ page, context }) => {
  const problems = watchForProblems(page);
  await signInAs(context, uniqueName("leitung"), { admin: true });
  await openPage(page, "/admin?bereich=themen");

  // Ein Thema, das Beiträge hat (die Beispielinhalte sind eingespielt).
  const row = page.locator(".modtopic").filter({ hasText: /[1-9]\d*\sBeitr/ }).first();
  const meta = (await row.locator(".modtopic__meta").innerText()).replace(/\s+/g, " ");
  const counted = Number(/^(\d+) Beitr/.exec(meta)?.[1]);
  expect(counted).toBeGreaterThan(0);
  // Trägt das Thema mehr als das (Antworten, Entwürfe, Ausgeblendetes), steht die größere Zahl daneben – nicht an ihrer Stelle.
  const all = /\(mit Antworten, Entwürfen und Ausgeblendetem: (\d+)\)/.exec(meta);
  if (all) expect(Number(all[1])).toBeGreaterThan(counted);
  // Was Beiträge trägt, lässt sich nicht entfernen.
  await expect(row.getByRole("button", { name: /Entfernen/ })).toHaveCount(0);

  const href = await row.getByRole("link").first().getAttribute("href");
  expect(href).toMatch(/^\/themen\/[a-z0-9-]+$/);
  await openPage(page, href!);
  await expect(page.locator(".themastats .num").first()).toHaveText(String(counted));
  expectNoProblems(problems);
});

test("Betrieb: Beispielinhalte entfernen und wieder einspielen", async ({ page, context }) => {
  test.setTimeout(180_000);
  const problems = watchForProblems(page);
  await signInAs(context, uniqueName("leitung"), { admin: true });
  await openPage(page, "/admin?bereich=betrieb");

  await expect(page.getByRole("heading", { level: 2, name: "KI" })).toBeVisible();
  await expect(page.locator(".modops")).toContainText("Beispiel-Anbieter");
  await expect(page.locator(".modops")).toContainText("beispiel-ki");
  await expect(page.getByRole("heading", { level: 2, name: "E-Mail-Versand" })).toBeVisible();
  expect(countRows("select count(*) as n from users where is_demo = 1")).toBeGreaterThan(0);

  await page.getByRole("button", { name: "Beispielinhalte entfernen" }).click();
  await confirmDialog(page, "Beispielinhalte entfernen?", "Entfernen");
  await expect(page.locator(".moddemo .notice")).toContainText(/Entfernt: \d+\sBeispielprofile/, { timeout: 60_000 });
  await expect(page.getByRole("button", { name: "Beispielinhalte entfernen" })).toHaveCount(0);
  expect(countRows("select count(*) as n from users where is_demo = 1")).toBe(0);
  expect(countRows("select count(*) as n from posts where is_demo = 1")).toBe(0);

  await page.getByRole("button", { name: "Beispielinhalte einspielen" }).click();
  await confirmDialog(page, "Beispielinhalte einspielen?", "Einspielen");
  await expect(page.locator(".moddemo .notice")).toContainText(/Eingespielt: \d+\sBeispielprofile/, { timeout: 120_000 });
  await expect(page.getByRole("button", { name: "Beispielinhalte entfernen" })).toBeVisible();
  expect(countRows("select count(*) as n from users where is_demo = 1")).toBeGreaterThan(5);
  expect(countRows("select count(*) as n from posts p join users u on u.id = p.author_id where u.is_demo = 1 and p.kind = 'essay'")).toBeGreaterThan(0);

  // die Beispielinhalte sind wieder öffentlich zu sehen
  await openPage(page, "/");
  // (das Kennzeichen steht auch in der Seitenspalte, die am Telefon in der Blasenansicht nicht zu sehen ist)
  await expect(page.getByText("Beispielprofil").filter({ visible: true }).first()).toBeVisible();
  expectNoProblems(problems);
});
