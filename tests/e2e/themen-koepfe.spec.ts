import { execFileSync } from "node:child_process";

import { expect, test } from "@playwright/test";

import { dataDir, insertFollows, openPage, reloadPage, seedDemoContent, signInAs, uniqueName, watchForProblems } from "./support";

/**
 * Themen und Köpfe: einem Thema folgen und es zuerst finden, Beiträge nach Resonanz ordnen,
 * einem Kopf folgen, die Reiter eines Profils, ein Profil melden, „Mehr laden“ bei den Köpfen –
 * und der Strom (dieselbe Liste wie auf Themenseiten und Profilen) nach „Mehr laden“ und „Zurück“.
 */

/** Ein Beispielprofil mit Thinkles, einem Essay und Antworten (aus den Beispielinhalten). */
const KOPF = { username: "helenebrandt", name: "Helene Brandt" };

/** Liest einen Wert aus der Datenbank des getesteten Servers. */
function readFromDb(sql: string): string {
  const script = `
    const Database = require("better-sqlite3");
    const db = new Database(process.argv[1] + "/thinkle.db", { readonly: true });
    const row = db.prepare(process.argv[2]).get();
    process.stdout.write(row ? String(Object.values(row)[0]) : "");
  `;
  return execFileSync("node", ["-e", script, dataDir, sql], { encoding: "utf8" }).trim();
}

/** Prüft am Ende, dass die Konsole sauber blieb (vorab geladene Seiten anderer Bereiche zählen nicht). */
function expectNoProblems(problems: string[]): void {
  expect(problems.filter((problem) => !problem.includes("_rsc=") && !problem.includes("404"))).toEqual([]);
}

test.beforeAll(() => {
  seedDemoContent();
});

test("Gäste sehen Themen und Köpfe und werden beim Folgen eingeladen", async ({ page }) => {
  const problems = watchForProblems(page);
  await openPage(page, "/themen");
  await expect(page.getByRole("heading", { level: 1, name: "Themen" })).toBeVisible();
  await expect(page.getByRole("list", { name: /Themen als Blasen/ }).getByRole("link").first()).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Alle Themen" })).toBeVisible();

  await page.locator(".themarow").first().getByRole("button", { name: /folgen$/ }).click();
  const invite = page.getByRole("dialog");
  await expect(invite).toContainText("Um Themen zu folgen, brauchst du ein Konto.");
  await page.keyboard.press("Escape");
  await expect(invite).toBeHidden();

  await openPage(page, "/koepfe");
  await expect(page.getByRole("heading", { level: 1, name: "Köpfe" })).toBeVisible();
  await expect(page.locator(".koepfe__list .kopf").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Konto erstellen" }).last()).toBeVisible();
  // erfundene Profile aus den Beispielinhalten sind auch in der Liste als solche gekennzeichnet
  await openPage(page, "/koepfe?sort=folgende");
  const demoRow = page.locator(".koepfe__list .kopf").filter({ hasText: KOPF.name });
  await expect(demoRow).toContainText("Beispielprofil");

  const missing = await openPage(page, "/koepfe/diesen_kopf_gibt_es_nicht");
  expect(missing?.status()).toBe(404);
  const unknownTopic = await openPage(page, "/themen/dieses-thema-gibt-es-nicht");
  expect(unknownTopic?.status()).toBe(404);
  expectNoProblems(problems);
});

test("einem Thema folgen und es auf /themen zuerst finden", async ({ page, context }) => {
  const problems = watchForProblems(page);
  await signInAs(context, uniqueName("themen"));
  await openPage(page, "/themen");

  // Das letzte Thema der Liste: steht ohne Folgen sicher nicht vorn.
  const row = page.locator(".themarow").last();
  const name = (await row.getByRole("heading").innerText()).trim();
  const followers = row.locator('[data-stat="folgende"] .num');
  const before = Number(await followers.innerText());
  await row.getByRole("button", { name: `Thema ${name} folgen` }).click();
  await expect(row.getByRole("button", { name: `Du folgst dem Thema ${name}. Nicht mehr folgen` })).toHaveAttribute("aria-pressed", "true");
  await expect(followers).toHaveText(String(before + 1));

  await reloadPage(page);
  await expect(page.getByRole("heading", { level: 2, name: "Deine Themen" })).toBeVisible();
  await expect(page.locator(".themarow").first().getByRole("heading")).toHaveText(name);
  await expect(page.getByRole("heading", { level: 2, name: "Weitere Themen" })).toBeVisible();
  expectNoProblems(problems);
});

test("ein Thema nach Resonanz ordnen", async ({ page }) => {
  const problems = watchForProblems(page);
  const slug = readFromDb(
    "select t.slug from topics t join post_topics pt on pt.topic_id = t.id join posts p on p.id = pt.post_id where p.status = 'published' and p.reply_to_id is null group by t.id order by count(*) desc limit 1",
  );
  expect(slug).not.toBe("");
  await openPage(page, `/themen/${slug}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Thinkle zu diesem Thema" })).toHaveAttribute("href", `/neu?thema=${slug}`);

  const tabs = page.getByRole("navigation", { name: "Reihenfolge der Beiträge" });
  await expect(tabs.getByRole("link", { name: "Neu" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator("article.post").first()).toBeVisible();

  await tabs.getByRole("link", { name: "Resonanz" }).click();
  await expect(page).toHaveURL(new RegExp(`/themen/${slug}\\?sort=resonanz$`));
  await expect(tabs.getByRole("link", { name: "Resonanz" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator("article.post").first()).toBeVisible();

  // Nach Resonanz geordnet: die Zahlen in den Resonanz-Knöpfen fallen nicht wieder an.
  const counts = await page.locator("article.post").evaluateAll((articles) =>
    articles.map((article) => {
      const button = Array.from(article.querySelectorAll("button")).find((item) => /Resonanz/.test(item.getAttribute("aria-label") ?? item.textContent ?? ""));
      const digits = (button?.textContent ?? "").replace(/\D/g, "");
      return digits ? Number(digits) : 0;
    }),
  );
  expect(counts.length).toBeGreaterThan(0);
  expect(counts[0]).toBe(Math.max(...counts));

  await expect(page.getByRole("complementary").getByRole("heading", { name: "Verwandte Themen" })).toBeVisible();
  expectNoProblems(problems);
});

test("einem Kopf auf dem Profil folgen: die Zahl der Folgenden geht mit", async ({ page, context }) => {
  const problems = watchForProblems(page);
  const me = uniqueName("folgt");
  await signInAs(context, me);
  await openPage(page, `/koepfe/${KOPF.username}`);
  await expect(page.getByRole("heading", { level: 1, name: KOPF.name })).toBeVisible();
  await expect(page.locator(".profil").getByText("Beispielprofil")).toBeVisible();
  await expect(page.locator(".profil").getByText(/^Dabei seit /)).toBeVisible();

  const followers = page.locator('.profil [data-stat="folgende"] .num');
  const before = Number(await followers.innerText());
  await page.locator(".profil").getByRole("button", { name: `${KOPF.name} folgen` }).click();
  await expect(followers).toHaveText(String(before + 1));
  await expect(page.locator(".profil").getByRole("button", { name: `Du folgst ${KOPF.name}. Nicht mehr folgen` })).toHaveAttribute("aria-pressed", "true");

  // Die Liste „Folgende“ nennt das eigene Konto; „Folgt“ zeigt, wem der Kopf folgt.
  await page.locator('.profil a[data-stat="folgende"]').click();
  await expect(page).toHaveURL(new RegExp(`/koepfe/${KOPF.username}/folgende$`));
  await expect(page.getByRole("heading", { level: 1, name: "Folgende" })).toBeVisible();
  await expect(page.locator(`.kopf a[href="/koepfe/${me}"]`)).toBeVisible();
  await openPage(page, `/koepfe/${KOPF.username}/folgt`);
  await expect(page.getByRole("heading", { level: 1, name: "Folgt" })).toBeVisible();

  // Das eigene Profil: „Profil bearbeiten“ statt „Folgen“, kein „Melden“.
  await openPage(page, `/koepfe/${me}`);
  await expect(page.getByRole("link", { name: "Profil bearbeiten" })).toHaveAttribute("href", "/einstellungen");
  await expect(page.locator(".profil").getByRole("button", { name: /folgen/i })).toHaveCount(0);
  expectNoProblems(problems);
});

test("lange Listen „Folgende“ und „Folgt“ gehen mit „Mehr laden“ weiter und bleiben aus dem Suchindex", async ({ page, context }) => {
  const problems = watchForProblems(page);
  const me = uniqueName("beliebt");
  await signInAs(context, me);
  // 60 Folgende: eine volle Seite (50) und zehn dahinter. Wer zuletzt dazukam, steht vorn.
  const followers = insertFollows(me, "folgende", 60);
  const following = insertFollows(me, "folgt", 55);
  const names = () => page.locator(".koepfe__list .kopf > a").evaluateAll((links) => links.map((link) => (link.getAttribute("href") ?? "").replace("/koepfe/", "")));

  await openPage(page, `/koepfe/${me}`);
  await expect(page.locator('.profil [data-stat="folgende"] .num')).toHaveText("60");
  await page.locator('.profil a[data-stat="folgende"]').click();
  await expect(page.getByRole("heading", { level: 1, name: "Folgende" })).toBeVisible();
  // Dünne Listen von Namen gehören nicht in Suchmaschinen; den Profilen darin dürfen sie folgen.
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, follow");
  await expect(page.locator(".koepfe__list .kopf")).toHaveCount(50);
  expect(await names()).toEqual(followers.slice(0, 50));
  await expect(page.getByText("Zu sehen sind die neuesten 50 von 60.")).toBeVisible();

  // „Mehr laden“ führt zum nächsten Abschnitt – an dessen Anfang, nicht an sein Ende.
  await page.getByRole("link", { name: "Mehr laden" }).click();
  await expect(page).toHaveURL(new RegExp(`/koepfe/${me}/folgende\\?vor=\\d+_[a-z0-9]+#liste$`));
  await expect(page.locator(".koepfe__list .kopf")).toHaveCount(10);
  expect(await names()).toEqual(followers.slice(50));
  await expect(page.getByText("Zu sehen sind 10 weitere von 60.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Mehr laden" })).toHaveCount(0);
  await expect(page.locator(".koepfe__list .kopf").first()).toBeInViewport();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, follow");
  await page.getByRole("link", { name: "Zum Anfang" }).click();
  await expect(page).toHaveURL(new RegExp(`/koepfe/${me}/folgende$`));
  await expect(page.locator(".koepfe__list .kopf")).toHaveCount(50);

  // „Folgt“ genauso; jede Zeile sagt hier „Du folgst …“.
  await openPage(page, `/koepfe/${me}/folgt`);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, follow");
  expect(await names()).toEqual(following.slice(0, 50));
  await expect(page.locator(".koepfe__list").getByRole("button", { name: /^Du folgst / })).toHaveCount(50);
  await page.getByRole("link", { name: "Mehr laden" }).click();
  await expect(page.locator(".koepfe__list .kopf")).toHaveCount(5);
  expect(await names()).toEqual(following.slice(50));

  // Ein Cursor hinter dem Ende: ein Hinweis und der Weg zurück, kein Fehler.
  await openPage(page, `/koepfe/${me}/folgt?vor=1_aaaaaaaa`);
  await expect(page.getByRole("heading", { name: "Hier geht es nicht weiter." })).toBeVisible();
  await page.getByRole("link", { name: "Zum Anfang" }).click();
  await expect(page.locator(".koepfe__list .kopf")).toHaveCount(50);
  expectNoProblems(problems);
});

test("die Reiter eines Profils zeigen Thinkles, Essays und Antworten", async ({ page }) => {
  const problems = watchForProblems(page);
  await openPage(page, `/koepfe/${KOPF.username}`);
  const tabs = page.getByRole("navigation", { name: `Beiträge von ${KOPF.name}` });
  const posts = page.locator("article.post");

  await expect(tabs.getByRole("link", { name: /^Thinkles/ })).toHaveAttribute("aria-current", "page");
  await expect(posts.first()).toBeVisible();
  for (const label of await posts.evaluateAll((items) => items.map((item) => item.getAttribute("aria-label") ?? ""))) {
    expect(label).toMatch(/^(Thinkle|Audio|Video) von /);
  }

  await tabs.getByRole("link", { name: /^Essays/ }).click();
  await expect(page).toHaveURL(/\?tab=essays$/);
  await expect(tabs.getByRole("link", { name: /^Essays/ })).toHaveAttribute("aria-current", "page");
  await expect(posts.first()).toHaveAttribute("aria-label", `Essay von ${KOPF.name}`);
  for (const label of await posts.evaluateAll((items) => items.map((item) => item.getAttribute("aria-label") ?? ""))) {
    expect(label).toMatch(/^Essay von /);
  }

  await tabs.getByRole("link", { name: /^Antworten/ }).click();
  await expect(page).toHaveURL(/\?tab=antworten$/);
  await expect(posts.first()).toHaveAttribute("aria-label", /^(Antwort|Replik) von /);
  for (const label of await posts.evaluateAll((items) => items.map((item) => item.getAttribute("aria-label") ?? ""))) {
    expect(label).toMatch(/^(Antwort|Replik) von /);
  }
  expectNoProblems(problems);
});

test("ein Profil melden", async ({ page, context }) => {
  const problems = watchForProblems(page);
  await signInAs(context, uniqueName("melder"));
  await openPage(page, `/koepfe/${KOPF.username}`);

  const menu = page.locator("summary", { has: page.locator(".iconbtn") }).and(page.getByLabel(`Mehr zum Profil von ${KOPF.name}`));
  await menu.click();
  await expect(page.getByRole("button", { name: "Link kopieren" })).toBeVisible();
  await page.getByRole("button", { name: "Melden" }).click();

  const report = page.getByRole("dialog", { name: /melden/i });
  await expect(report).toBeVisible();
  await report.getByRole("radio").first().check();
  const details = report.getByRole("textbox");
  if (await details.count()) await details.first().fill("Nur ein Test der Meldung.");
  await report.getByRole("button", { name: "Meldung absenden" }).click();
  await expect(report.getByText("Deine Meldung ist bei der Moderation angekommen.")).toBeVisible();
  await report.getByRole("button", { name: "Fertig" }).click();
  await expect(report).toBeHidden();
  expectNoProblems(problems);
});

test("„Mehr laden“ bei den Köpfen", async ({ page, context }) => {
  const problems = watchForProblems(page);
  // Eine Seite fasst 20 Köpfe: es braucht mindestens 21 aktive Konten.
  const have = Number(readFromDb("select count(*) from users where status = 'active'"));
  for (let index = have; index < 22; index += 1) await signInAs(context, uniqueName("kopf"));
  await context.clearCookies();

  await openPage(page, "/koepfe?sort=neu");
  const tabs = page.getByRole("navigation", { name: "Reihenfolge der Köpfe" });
  await expect(tabs.getByRole("link", { name: "Neu" })).toHaveAttribute("aria-current", "page");
  const rows = page.locator(".koepfe__list .kopf");
  await expect(rows).toHaveCount(20);
  // Die erste Seite dürfen Suchmaschinen aufnehmen.
  const robots = page.locator('head meta[name="robots"]');
  await expect(robots).toHaveCount(0);

  const more = page.getByRole("link", { name: "Mehr laden" });
  await expect(more).toHaveAttribute("href", "/koepfe?sort=neu&seite=2");
  await more.click();
  await expect(page).toHaveURL(/\/koepfe\?sort=neu&seite=2$/);
  await expect.poll(() => rows.count()).toBeGreaterThan(20);
  // Ab der zweiten Seite nicht mehr: Sie folgen den Links zu den Profilen, nehmen die längere Liste aber nicht auf.
  await expect(robots).toHaveAttribute("content", "noindex, follow");
  // Die Adresse für Suchmaschinen prüfen wir am frisch geladenen Dokument – so, wie ein Suchroboter es bekommt.
  // (Nach einem Wechsel im Browser lässt React die Angabe der vorigen Seite manchmal zusätzlich im Kopf stehen.)
  await reloadPage(page);
  await expect(rows.nth(20)).toBeVisible();
  await expect(robots).toHaveAttribute("content", "noindex, follow");
  const canonical = page.locator('head link[rel="canonical"]');
  await expect(canonical).toHaveCount(1);
  await expect(canonical).toHaveAttribute("href", /\/koepfe$/);

  // Weiter als Seite zehn (200 Köpfe) geht es nicht: eine größere Zahl zeigt dasselbe wie die zehnte.
  await openPage(page, "/koepfe?sort=neu&seite=9999");
  await expect(robots).toHaveAttribute("content", "noindex, follow");
  await expect.poll(() => rows.count()).toBeLessThanOrEqual(200);
  await expect(page.getByRole("link", { name: "Mehr laden" })).toHaveCount(0);

  await tabs.getByRole("link", { name: "Folgende" }).click();
  await expect(page).toHaveURL(/\/koepfe\?sort=folgende$/);
  await expect(rows).toHaveCount(20);
  expectNoProblems(problems);
});

test("Strom: „Mehr laden“, einen Beitrag öffnen, zurück – die Liste ist so lang wie zuvor, der Beitrag steht im Bild", async ({ page }) => {
  const problems = watchForProblems(page);
  // Eine Seite fasst 20 Beiträge; die Beispielinhalte füllen mehr als zwei.
  expect(Number(readFromDb("select count(*) from posts where status = 'published' and is_reply = 0"))).toBeGreaterThan(40);

  await openPage(page, "/?tab=neu&ansicht=strom");
  const cards = page.locator(".stream > article");
  await expect(cards).toHaveCount(20);
  const more = page.getByRole("link", { name: "Mehr laden" });
  await more.click();
  await expect(cards).toHaveCount(40);
  await more.click();
  await expect.poll(() => cards.count()).toBeGreaterThan(40);
  const loaded = await cards.count();
  const ids = await cards.evaluateAll((nodes) => nodes.map((node) => node.id));

  // Ein Beitrag kurz vor dem Ende: öffnen …
  const target = cards.nth(loaded - 3);
  const targetId = await target.getAttribute("id");
  const link = target.locator('a[href^="/t/"], a[href^="/essay/"]').first();
  const href = (await link.getAttribute("href")) ?? "";
  await link.click();
  await expect(page).toHaveURL(new RegExp(`${href.split("#")[0]}$`));
  await expect(page.locator("h1")).toHaveCount(1);

  // … und zurück: alles Nachgeladene ist wieder da, in derselben Reihenfolge, und der Beitrag ist zu sehen.
  await page.goBack();
  await expect(page).toHaveURL(/\?tab=neu&ansicht=strom$/);
  await expect(cards).toHaveCount(loaded);
  expect(await cards.evaluateAll((nodes) => nodes.map((node) => node.id))).toEqual(ids);
  await expect(page.locator(`#${targetId}`)).toBeInViewport();

  // Ein anderer Reiter beginnt mit seiner ersten Seite, nicht mit der gemerkten Liste.
  await openPage(page, "/?tab=resonanz&ansicht=strom");
  await expect(cards).toHaveCount(20);
  expectNoProblems(problems);
});
