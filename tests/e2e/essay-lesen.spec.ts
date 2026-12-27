import { execFileSync } from "node:child_process";

import { expect, test } from "@playwright/test";

import { actionAnswered, dataDir, openPage, reloadPage, seedDemoContent, signInAs, uniqueName, watchForProblems } from "./support";

/**
 * Die Leseansicht eines Essays: Kopf und Text, Sprünge (Inhaltsverzeichnis, Fußnoten),
 * Resonanz, eine Antwort im Gespräch darunter und der Hinweis „Replik auf …“.
 */

type SeededEssays = {
  /** ein Essay mit Fußnoten und mehreren Überschriften */
  withNotes: { slug: string; title: string; author: string };
  /** eine Replik und der Essay, auf den sie antwortet */
  replik: { slug: string; parentSlug: string; parentTitle: string };
};

/** Sucht die passenden Essays aus den Beispielinhalten (per Skript aus der Datenbank gelesen). */
function seededEssays(): SeededEssays {
  const script = `
    const Database = require("better-sqlite3");
    const db = new Database(process.argv[1] + "/thinkle.db", { readonly: true });
    const withNotes = db.prepare("select e.slug, e.title, u.display_name as author from essays e join posts p on p.id = e.post_id join users u on u.id = p.author_id where p.status = 'published' and p.is_demo = 1 and p.reply_to_id is null and e.content_html like '%essay-fn-ref%' and e.content_html like '%<h2 id=%' order by e.slug limit 1").get();
    const replik = db.prepare("select e.slug, pe.slug as parentSlug, pe.title as parentTitle from essays e join posts p on p.id = e.post_id join essays pe on pe.post_id = p.reply_to_id join posts pp on pp.id = pe.post_id where p.status = 'published' and p.is_demo = 1 and pp.status = 'published' order by e.slug limit 1").get();
    process.stdout.write(JSON.stringify({ withNotes, replik }));
  `;
  const found = JSON.parse(execFileSync("node", ["-e", script, dataDir], { encoding: "utf8" })) as Partial<SeededEssays>;
  if (!found.withNotes || !found.replik) throw new Error("Die Beispielinhalte enthalten keinen Essay mit Fußnoten oder keine Replik.");
  return found as SeededEssays;
}

/** Prüft am Ende, dass die Konsole sauber blieb (vorab geladene Seiten anderer Bereiche zählen nicht). */
function expectNoProblems(problems: string[]): void {
  expect(problems.filter((problem) => !problem.includes("_rsc=") && !problem.includes("404"))).toEqual([]);
}

let essays: SeededEssays;

test.beforeAll(() => {
  seedDemoContent();
  essays = seededEssays();
});

test("ein Gast liest den Essay: Titel, Verfasserzeile, Text und Angaben für Suchmaschinen", async ({ page }) => {
  const problems = watchForProblems(page);
  const { slug, title, author } = essays.withNotes;
  await openPage(page, `/essay/${slug}`);

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  const byline = page.locator(".byline");
  await expect(byline.getByRole("link", { name: author })).toBeVisible();
  await expect(byline).toContainText("Min. Lesezeit");
  await expect(byline.locator("time").first()).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T/);

  const text = page.locator("#text");
  await expect(text.locator("p").first()).toBeVisible();
  expect(await text.locator("h2[id^='abschnitt-']").count()).toBeGreaterThanOrEqual(2);
  await expect(text.getByRole("heading", { level: 2, name: "Fußnoten" })).toBeVisible();

  // Kopf der Seite: Adresse, Beschreibung, Artikel-Angaben
  await expect(page.locator("link[rel='canonical']")).toHaveAttribute("href", new RegExp(`/essay/${slug}$`));
  await expect(page.locator("meta[name='description']")).toHaveAttribute("content", /.{20,}/);
  await expect(page.locator("meta[property='og:type']")).toHaveAttribute("content", "article");
  await expect(page.locator("meta[property='article:published_time']")).toHaveAttribute("content", /^\d{4}-/);
  const jsonLd = JSON.parse((await page.locator("script[type='application/ld+json']").textContent()) ?? "{}") as Record<string, unknown>;
  expect(jsonLd["@type"]).toBe("Article");
  expect(jsonLd.headline).toBe(title);
  expect((jsonLd.author as { name: string }).name).toBe(author);

  // Unter dem Text: wer geschrieben hat, das Gespräch und die Einladung statt der Antwortleiste
  await expect(page.getByRole("heading", { level: 2, name: "Geschrieben von" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: /Antworten/ })).toBeVisible();
  await expect(page.locator("#antworten").getByRole("link", { name: "Konto erstellen" })).toBeVisible();

  // „Replik schreiben“ und Resonanz laden Gäste zum Konto ein
  await page.getByRole("button", { name: "Replik schreiben" }).click();
  const dialog = page.getByRole("dialog", { name: "Denk mit." });
  await expect(dialog).toContainText("Um eine Replik zu schreiben");
  await dialog.getByRole("button", { name: "Schließen" }).click();
  await expect(dialog).toBeHidden();
  expectNoProblems(problems);
});

test("Sprünge: Inhaltsverzeichnis, Fußnote und der Weg zurück", async ({ page }, testInfo) => {
  const problems = watchForProblems(page);
  await openPage(page, `/essay/${essays.withNotes.slug}`);

  const toc = page.getByRole("navigation", { name: "Inhalt" });
  if (testInfo.project.name === "desktop") {
    // Auf breiten Bildschirmen steht das Inhaltsverzeichnis neben dem Text.
    const entry = toc.getByRole("link").nth(1);
    const target = (await entry.getAttribute("href")) ?? "";
    expect(target).toMatch(/^#abschnitt-/);
    await entry.click();
    await expect(page).toHaveURL(new RegExp(`${target}$`));
    await expect(page.locator(target)).toBeInViewport();
    // … und markiert den Abschnitt, der gerade gelesen wird.
    await expect(entry).toHaveAttribute("aria-current", "location");
  } else {
    await expect(toc).toBeHidden();
  }

  // Verweis → Fußnote
  const mark = page.locator("#text .essay-fn-ref a").first();
  await mark.scrollIntoViewIfNeeded();
  await mark.click();
  await expect(page).toHaveURL(/#fussnote-1$/);
  const note = page.locator("#fussnote-1");
  await expect(note).toBeInViewport();

  // Rücksprung → Textstelle
  await note.getByRole("link", { name: /Zurück zur Textstelle/ }).click();
  await expect(page).toHaveURL(/#fussnote-ref-1$/);
  await expect(mark).toBeInViewport();
  expectNoProblems(problems);
});

test("ein Mitglied gibt Resonanz (bleibt nach dem Neuladen) und antwortet unter dem Essay", async ({ page, context }) => {
  const problems = watchForProblems(page);
  await signInAs(context, uniqueName("leserin"));
  await openPage(page, `/essay/${essays.withNotes.slug}`);

  const foot = page.locator(".essay__foot");
  // Der Knopf schaltet sofort um, der Server bestätigt im Hintergrund: erst nach seiner Antwort neu laden.
  const saved = actionAnswered(page);
  await foot.getByRole("button", { name: /Resonanz geben/ }).click();
  const given = foot.getByRole("button", { name: /Resonanz zurücknehmen/ });
  await expect(given).toHaveAttribute("aria-pressed", "true");
  await saved;
  await reloadPage(page);
  await expect(page.locator(".essay__foot").getByRole("button", { name: /Resonanz zurücknehmen/ })).toHaveAttribute("aria-pressed", "true");

  // eine Antwort im Gespräch unter dem Essay
  const text = `Eine Rückfrage zum zweiten Abschnitt (${uniqueName("antwort")}).`;
  await page.getByRole("textbox", { name: /als Text schreiben/ }).fill(text);
  await page.getByRole("button", { name: "Antwort teilen" }).click();
  await expect(page.locator("#antworten article").filter({ hasText: text })).toBeVisible();
  // … die auch nach dem Neuladen dort steht
  await reloadPage(page);
  await expect(page.locator("#antworten article").filter({ hasText: text })).toBeVisible();
  expectNoProblems(problems);
});

test("eine Replik nennt den Essay, auf den sie antwortet, und führt dorthin", async ({ page }) => {
  const problems = watchForProblems(page);
  const { slug, parentSlug, parentTitle } = essays.replik;
  await openPage(page, `/essay/${slug}`);

  await expect(page.locator(".essay__kicker")).toContainText("Replik");
  const banner = page.locator(".essay__head").getByRole("link", { name: /Replik auf/ });
  await expect(banner).toContainText(parentTitle);
  await expect(banner).toHaveAttribute("href", `/essay/${parentSlug}`);
  await banner.click();
  await expect(page).toHaveURL(new RegExp(`/essay/${parentSlug}$`));
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(parentTitle);

  // Dort steht die Replik in der Liste der Repliken.
  const repliken = page.locator("#repliken");
  await expect(repliken.getByRole("heading", { level: 2, name: /Repliken/ })).toBeVisible();
  await expect(repliken.locator(`a[href='/essay/${slug}']`)).toBeVisible();
  expectNoProblems(problems);
});

test("eine unbekannte Adresse führt zur Seite „Nicht gefunden“", async ({ page }) => {
  const response = await openPage(page, "/essay/diesen-essay-gibt-es-nicht");
  expect(response?.status()).toBe(404);
});
