import { execFileSync } from "node:child_process";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { actionAnswered, dataDir, insertFollows, insertLongWords, insertStream, moderate, openPage, reloadPage, seedDemoContent, sidewaysOverflow, signInAs, slowActions, uniqueName, watchForProblems } from "./support";

/**
 * Themen und Köpfe: einem Thema folgen und es zuerst finden, Beiträge nach Resonanz ordnen,
 * einem Kopf folgen, die Reiter eines Profils, ein Profil melden, „Mehr laden“ bei den Köpfen –
 * und der Strom (dieselbe Liste wie auf Themenseiten und Profilen) nach „Mehr laden“ und „Zurück“.
 * Dazu die Umschalter (Resonanz, Bibliothek, Folgen): nach „Zurück“ zeigen sie, was der Server weiß,
 * und ohne JavaScript sind sie gewöhnliche Formulare.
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

  // „Mehr laden“ führt zum nächsten Abschnitt – an dessen Anfang, nicht an sein Ende. Hier mit der Tastatur.
  await page.getByRole("link", { name: "Mehr laden" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/koepfe/${me}/folgende\\?vor=\\d+_[a-z0-9]+#liste$`));
  await expect(page.locator(".koepfe__list .kopf")).toHaveCount(10);
  expect(await names()).toEqual(followers.slice(50));
  await expect(page.getByText("Zu sehen sind 10 weitere von 60.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Mehr laden" })).toHaveCount(0);
  await expect(page.locator(".koepfe__list .kopf").first()).toBeInViewport();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, follow");
  // Auch der Fokus steht am Anfang des neuen Abschnitts: Die Tab-Taste führt als Nächstes in die Liste, nicht in den Fuß.
  await expect(page.locator("#liste")).toBeFocused();
  const toStart = page.locator("#liste").getByRole("link", { name: "Zum Anfang" });
  await page.keyboard.press("Tab");
  await expect(toStart).toBeFocused();
  // „Zum Anfang“ ist ein Wort im Satz – und trotzdem eine Tippfläche von 44 px Höhe.
  expect((await toStart.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(await sidewaysOverflow(page)).toBe(0);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/koepfe/${me}/folgende$`));
  await expect(page.locator(".koepfe__list .kopf")).toHaveCount(50);
  await expect(page.locator("#liste")).toBeFocused();
  await expect(page.getByText("Du bist weiter hinten in der Liste.")).toHaveCount(0);

  // „Folgt“ genauso; jede Zeile sagt hier „Du folgst …“.
  await openPage(page, `/koepfe/${me}/folgt`);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, follow");
  expect(await names()).toEqual(following.slice(0, 50));
  await expect(page.locator(".koepfe__list").getByRole("button", { name: /^Du folgst / })).toHaveCount(50);
  await page.getByRole("link", { name: "Mehr laden" }).click();
  await expect(page.locator(".koepfe__list .kopf")).toHaveCount(5);
  expect(await names()).toEqual(following.slice(50));

  // Ein Cursor vor dem Anfang (ausgedachter Link): die erste Seite – niemand ist „weiter hinten“.
  await openPage(page, `/koepfe/${me}/folgt?vor=9999999999999999_zzzzzz`);
  expect(await names()).toEqual(following.slice(0, 50));
  await expect(page.getByText("Du bist weiter hinten in der Liste.")).toHaveCount(0);
  await expect(page.getByText("Zu sehen sind die neuesten 50 von 55.")).toBeVisible();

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
  // Die Adresse für Suchmaschinen, gleich nach dem Wechsel im Browser: Im fertigen Paket steht sie genau einmal
  // im Kopf. Nur beim Entwickeln lässt React die Angabe der vorigen Seite manchmal zusätzlich stehen (zwei
  // gleiche) – dort genügt, dass jede auf die Grundseite zeigt. Läufe gegen das Paket setzen E2E_BASE_URL.
  const canonical = page.locator('head link[rel="canonical"]');
  if (process.env.E2E_BASE_URL) {
    await expect(canonical).toHaveCount(1);
    await expect(canonical).toHaveAttribute("href", /\/koepfe$/);
  } else {
    const addresses = await canonical.evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
    expect(addresses.length).toBeGreaterThanOrEqual(1);
    for (const address of addresses) expect(address).toMatch(/\/koepfe$/);
  }
  // Und am frisch geladenen Dokument – so, wie ein Suchroboter es bekommt: überall genau eine.
  await reloadPage(page);
  await expect(rows.nth(20)).toBeVisible();
  await expect(robots).toHaveAttribute("content", "noindex, follow");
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

test("Denkraum: „Strom“ schaltet sofort um, der Server merkt die Wahl in einem Cookie – nach dem Neuladen gilt sie noch", async ({ page, context }) => {
  const problems = watchForProblems(page);
  await openPage(page, "/");
  const viewSwitch = page.getByRole("navigation", { name: "Ansicht" });
  // Die zwei Ansichten gibt es auf iPhone und iPad; am Mac stehen Blasen und Strom nebeneinander.
  test.skip(!(await viewSwitch.isVisible()), "Der Umschalter ist nur auf schmalen Bildschirmen zu sehen.");
  await expect(viewSwitch.locator('[aria-current="true"]')).toHaveText("Blasen");
  expect((await context.cookies()).map((cookie) => cookie.name)).not.toContain("ansicht");
  // Der Satz neben dem Umschalter erklärt die Blasen – er steht nur in ihrer Ansicht.
  const note = page.locator(".viewbar__note");
  await expect(note).toHaveText(/Je mehr Resonanz,\s*desto größer die Blase\./);

  // Die Antwort des Servers aufhalten: Umgeschaltet ist trotzdem sofort, und noch schreibt niemand ein Cookie –
  // auch kein Skript (Safari verwürfe ein solches nach sieben Tagen).
  const release = await slowActions(page, 1500);
  const saved = actionAnswered(page);
  await viewSwitch.getByRole("link", { name: "Strom" }).click();
  await expect(viewSwitch.locator('[aria-current="true"]')).toHaveText("Strom", { timeout: 1000 });
  await expect(page).toHaveURL(/\/\?ansicht=strom$/);
  await expect(page.locator(".space")).toHaveClass(/space--off/);
  await expect(note).toHaveCount(0);
  expect(await page.evaluate(() => document.cookie)).not.toContain("ansicht=");

  // Das Cookie kommt mit der Antwort des Servers: ein Jahr, für die ganze Plattform.
  const response = await saved;
  const header = (await response.allHeaders())["set-cookie"] ?? "";
  expect(header).toMatch(/^ansicht=strom; Path=\/; Expires=[^;]+; Max-Age=31536000; (Secure; )?SameSite=lax$/i);
  await release();
  const stored = (await context.cookies()).find((cookie) => cookie.name === "ansicht");
  expect(stored).toMatchObject({ value: "strom", path: "/", sameSite: "Lax", httpOnly: false });
  expect(stored!.expires - Date.now() / 1000).toBeGreaterThan(364 * 24 * 60 * 60);

  // Neu geladen ohne Angabe in der Adresse: Der Denkraum kommt als Strom an.
  await openPage(page, "/");
  await expect(viewSwitch.locator('[aria-current="true"]')).toHaveText("Strom");
  await expect(page.locator(".space")).toHaveClass(/space--off/);
  await expect(note).toHaveCount(0);

  // Zurück zu den Blasen – und schnell noch einmal hin und her: Es gilt die letzte Wahl, auch im Cookie.
  const slow = await slowActions(page, 600);
  const written: string[] = [];
  page.on("response", (answer) => {
    void answer.headerValue("set-cookie").then((value) => {
      const view = /^ansicht=(\w+)/.exec(value ?? "")?.[1];
      if (view) written.push(view);
    });
  });
  await viewSwitch.getByRole("link", { name: "Blasen" }).click();
  await viewSwitch.getByRole("link", { name: "Strom" }).click();
  await viewSwitch.getByRole("link", { name: "Blasen" }).click();
  // Sofort gilt der letzte Tipp – und er bleibt stehen, während die drei Antworten des Servers nacheinander eintreffen.
  await expect(viewSwitch.locator('[aria-current="true"]')).toHaveText("Blasen");
  await expect.poll(() => written).toEqual(["blasen", "strom", "blasen"]);
  await expect(viewSwitch.locator('[aria-current="true"]')).toHaveText("Blasen");
  await expect(page.locator(".space")).not.toHaveClass(/space--off/);
  await expect(page).toHaveURL(/\/\?ansicht=blasen$/);
  expect((await context.cookies()).find((cookie) => cookie.name === "ansicht")?.value).toBe("blasen");
  await expect(note).toBeVisible();
  await slow();
  await reloadPage(page);
  await expect(viewSwitch.locator('[aria-current="true"]')).toHaveText("Blasen");
  expectNoProblems(problems);
});

test("Blasen: keine bleibt leer, wenn der Gedanke mit einer Adresse oder einem sehr langen Wort beginnt; der Name eines Themas ist auf ganzer Höhe antippbar", async ({ page, context }) => {
  const admin = uniqueName("leitung");
  await signInAs(context, admin, { admin: true });
  const made = insertLongWords({ viewer: uniqueName("leserin"), admin });
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await openPage(page, "/?tab=neu&ansicht=blasen");
    // Jede dieser Blasen ist gesetzt (data-fit) und trägt Text: Früher blieben Blasen leer, deren Gedanke mit
    // einem Wort begann, das in keine Zeile passt (eine Adresse, ein Wort aus 63 Buchstaben).
    const texts: Array<{ href: string; text: string; lines: number }> = [];
    for (const id of made.fieldIds) {
      const bubble = page.locator(`a.bubble[href="/t/${id}"]`);
      await expect(bubble, `${width} px: die Blase zu /t/${id}`).toHaveAttribute("data-fit", "");
      texts.push(
        await bubble.evaluate((node) => ({
          href: node.getAttribute("href") ?? "",
          text: [...node.querySelectorAll(".bubble__ln")].map((line) => line.textContent ?? "").join(""),
          lines: node.querySelectorAll(".bubble__ln").length,
        })),
      );
    }
    for (const bubble of texts) {
      expect(bubble.text.length, `${width} px: die Blase ${bubble.href} ist leer`).toBeGreaterThan(3);
    }
    // Ein langes Wort mitten im Satz beendet den Text nicht nach einer Zeile („In den …“): Die Blase nutzt ihren Platz.
    const sentence = texts.find((bubble) => bubble.href === `/t/${made.fieldIds[3]}`);
    expect(sentence?.lines, `${width} px: Zeilen der Blase mit dem langen Wort im Satz`).toBeGreaterThanOrEqual(3);
    expect(await sidewaysOverflow(page), `${width} px: die Seite rollt seitwärts`).toBe(0);
  }

  // /themen: Der Name ist 44 px hoch antippbar – auch in den unteren 6 px, die über dem Anfang der Beschreibung liegen.
  await page.setViewportSize({ width: 320, height: 844 });
  await openPage(page, "/themen");
  const name = page.locator(`#thema-${made.topicSlug} .themarow__name a`);
  await name.scrollIntoViewIfNeeded();
  const box = (await name.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  for (const offset of [2, box.height - 3]) {
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("a")?.getAttribute("href") ?? null, { x: box.x + 20, y: box.y + offset });
    expect(hit, `Tipp ${Math.round(offset)} px unter der Oberkante des Namens`).toBe(`/themen/${made.topicSlug}`);
  }
  await page.mouse.click(box.x + 20, box.y + box.height - 3);
  await expect(page).toHaveURL(new RegExp(`/themen/${made.topicSlug}$`));
});

test("Denkraum: Lässt sich die Wahl der Ansicht nicht speichern, bleibt die Seite still umgeschaltet – das nächste Umschalten speichert wieder", async ({ page, context }) => {
  await openPage(page, "/");
  const viewSwitch = page.getByRole("navigation", { name: "Ansicht" });
  test.skip(!(await viewSwitch.isVisible()), "Der Umschalter ist nur auf schmalen Bildschirmen zu sehen.");

  await context.setOffline(true);
  await viewSwitch.getByRole("link", { name: "Strom" }).click();
  await expect(viewSwitch.locator('[aria-current="true"]')).toHaveText("Strom");
  await expect(page.locator(".space")).toHaveClass(/space--off/);
  // Keine Meldung, keine Fehlerseite: Der Denkraum steht weiter da.
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect((await context.cookies()).map((cookie) => cookie.name)).not.toContain("ansicht");

  await context.setOffline(false);
  const saved = actionAnswered(page);
  await viewSwitch.getByRole("link", { name: "Blasen" }).click();
  await saved;
  const again = actionAnswered(page);
  await viewSwitch.getByRole("link", { name: "Strom" }).click();
  await again;
  await expect.poll(async () => (await context.cookies()).find((cookie) => cookie.name === "ansicht")?.value).toBe("strom");
  await expect(viewSwitch.locator('[aria-current="true"]')).toHaveText("Strom");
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

test("Strom nach „Zurück“: was inzwischen ausgeblendet wurde, zu einem gesperrten Konto gehört, zurückgezogen oder im Editor gelöscht ist, steht nicht mehr in der gemerkten Liste", async ({ page, context, isMobile }) => {
  test.slow();
  const problems = watchForProblems(page);
  const reader = uniqueName("leserin");
  const leaves = uniqueName("geht");
  await signInAs(context, reader);
  // Die 32 neuesten Beiträge: 22 von einem Konto, ein Essay der Leserin, 3 von einem zweiten Konto, 6 vom ersten.
  const made = insertStream({ stays: uniqueName("bleibt"), leaves, reader });
  const expected = [...made.stayIds.slice(0, 22), made.essay.id, ...made.leaveIds, ...made.stayIds.slice(22)];

  await openPage(page, "/?tab=neu&ansicht=strom");
  const cards = page.locator(".stream > article");
  const shown = () => cards.evaluateAll((nodes) => nodes.map((node) => node.id.replace("beitrag-", "")));
  await expect(cards).toHaveCount(20);
  await page.getByRole("link", { name: "Mehr laden" }).click();
  await expect(cards).toHaveCount(40);
  let list = await shown();
  expect(list.slice(0, 32)).toEqual(expected);

  /** Öffnet eine nachgeladene Thinkle über ihre Karte – im Browser, ohne dass die Seite neu lädt. */
  const openCard = async (id: string) => {
    await page.locator(`#beitrag-${id} a[href="/t/${id}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`/t/${id}$`));
    await expect(page.locator("article.root")).toBeVisible();
  };
  const backToStream = async () => {
    await page.goBack();
    await expect(page).toHaveURL(/\?tab=neu&ansicht=strom$/);
  };
  const opened = made.stayIds[27]!;

  // Die Moderation blendet eine nachgeladene Thinkle aus, während eine andere offen ist.
  const hidden = made.stayIds[24]!;
  await openCard(opened);
  moderate("hide", hidden);
  await backToStream();
  await expect(page.locator(`#beitrag-${hidden}`)).toHaveCount(0);
  list = list.filter((id) => id !== hidden);
  await expect(cards).toHaveCount(list.length);
  expect(await shown()).toEqual(list);
  // Die Liste ist sonst, wie sie war: lang wie zuvor, die geöffnete Karte steht im Bild.
  await expect(page.locator(`#beitrag-${opened}`)).toBeInViewport();

  // Ein Konto wird gesperrt: Seine drei Beiträge verschwinden nach „Zurück“ ebenso.
  await openCard(opened);
  moderate("suspend", leaves);
  await backToStream();
  for (const id of made.leaveIds) await expect(page.locator(`#beitrag-${id}`)).toHaveCount(0);
  list = list.filter((id) => !made.leaveIds.includes(id));
  expect(await shown()).toEqual(list);

  // Der eigene Essay (nachgeladen): öffnen, bearbeiten und im Editor zurück in die Entwürfe (Telefon) bzw.
  // löschen (Desktop) – dann zurück zur Liste.
  await page.locator(`#beitrag-${made.essay.id} a[href="/essay/${made.essay.slug}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`/essay/${made.essay.slug}$`));
  await page.getByLabel("Mehr zu diesem Essay").click();
  await page.getByRole("link", { name: "Bearbeiten" }).click();
  await expect(page).toHaveURL(new RegExp(`/schreiben/${made.essay.id}$`));
  await page.getByLabel("Mehr zu diesem Essay").click();
  if (isMobile) {
    await page.getByRole("button", { name: "Zurück in die Entwürfe" }).click();
    await page.getByRole("dialog", { name: "Zurück in die Entwürfe?" }).getByRole("button", { name: "Zurück in die Entwürfe" }).click();
    await expect(page.getByText(/war schon einmal veröffentlicht/)).toBeVisible();
    await page.goBack();
    await backToStream();
  } else {
    await page.getByRole("button", { name: "Löschen" }).click();
    await page.getByRole("dialog", { name: "Essay löschen?" }).getByRole("button", { name: "Löschen" }).click();
    await expect(page).toHaveURL(/\/entwuerfe$/);
    await expect(page.getByRole("heading", { level: 1, name: "Entwürfe" })).toBeAttached();
    // Drei Schritte zurück in einem Zug: Editor und Essay gibt es nicht mehr.
    await page.evaluate(() => history.go(-3));
    await expect(page).toHaveURL(/\?tab=neu&ansicht=strom$/);
  }
  await expect(cards.first()).toBeVisible();
  await expect(page.locator(`#beitrag-${made.essay.id}`)).toHaveCount(0);
  list = list.filter((id) => id !== made.essay.id);
  expect(await shown()).toEqual(list);
  expectNoProblems(problems);
});

test("Resonanz geben, merken, Beitrag öffnen, zurück: die Karten zeigen, was der Server weiß – auch die nachgeladenen", async ({ page, context }) => {
  const problems = watchForProblems(page);
  await signInAs(context, uniqueName("zurueck"));
  await openPage(page, "/?tab=neu&ansicht=strom");
  const cards = page.locator(".stream > article");
  await expect(cards).toHaveCount(20);
  await page.getByRole("link", { name: "Mehr laden" }).click();
  await expect(cards).toHaveCount(40);

  // Eine Karte der ersten Seite und eine nachgeladene: Die eine merkt sich Next.js, die andere die Liste.
  const firstId = await cards.nth(2).getAttribute("id");
  const loadedId = await cards.nth(27).getAttribute("id");
  const first = page.locator(`[id="${firstId}"]`);
  const loaded = page.locator(`[id="${loadedId}"]`);
  const given: Record<string, string> = {};
  for (const [key, card] of [["first", first], ["loaded", loaded]] as const) {
    const before = Number((await card.getByRole("button", { name: /^Resonanz geben/ }).getAttribute("aria-label"))?.match(/Bisher (\d+)/)?.[1] ?? "0");
    const answered = actionAnswered(page);
    await card.getByRole("button", { name: /^Resonanz geben/ }).click();
    await answered;
    given[key] = `Resonanz zurücknehmen. Jetzt ${before + 1} Resonanz.`;
    await expect(card.locator("button.reso")).toHaveAttribute("aria-label", given[key]);
  }
  const kept = actionAnswered(page);
  await loaded.getByRole("button", { name: "In die Bibliothek" }).click();
  await kept;
  // Nichts davon hat die Seite neu geladen.
  await expect(page).toHaveURL(/\?tab=neu&ansicht=strom$/);

  // Den nachgeladenen Beitrag öffnen – dort steht der Stand frisch vom Server – und zurück.
  const link = loaded.locator('a[href^="/t/"], a[href^="/essay/"]').first();
  const href = ((await link.getAttribute("href")) ?? "").split("#")[0]!;
  await link.click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
  await expect(page.getByRole("button", { name: /^Resonanz zurücknehmen/ }).first()).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(page).toHaveURL(/\?tab=neu&ansicht=strom$/);
  await expect(cards).toHaveCount(40);
  await expect(first.locator("button.reso")).toHaveAttribute("aria-label", given.first!);
  await expect(loaded.locator("button.reso")).toHaveAttribute("aria-label", given.loaded!);
  await expect(loaded.getByRole("button", { name: "Aus der Bibliothek entfernen" })).toHaveAttribute("aria-pressed", "true");

  // Auf der Seite des Beitrags zurückgenommen: Die Karte im Strom weiß es nach „Zurück“ ebenfalls.
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
  const taken = actionAnswered(page);
  await page.getByRole("button", { name: /^Resonanz zurücknehmen/ }).first().click();
  await taken;
  await page.goBack();
  await expect(cards).toHaveCount(40);
  await expect(loaded.getByRole("button", { name: /^Resonanz geben/ })).toHaveAttribute("aria-pressed", "false");
  await expect(first.locator("button.reso")).toHaveAttribute("aria-label", given.first!);

  // In einem anderen Tab geändert: Frisch geladene Daten gelten vor dem Gemerkten – ohne dass die Seite neu lädt …
  const other = await context.newPage();
  await openPage(other, "/?tab=neu&ansicht=strom");
  const elsewhere = actionAnswered(other);
  await other.locator(`[id="${firstId}"]`).getByRole("button", { name: /^Resonanz zurücknehmen/ }).click();
  await elsewhere;
  await other.close();
  await page.getByRole("link", { name: "Resonanz", exact: true }).first().click();
  await expect(page).toHaveURL(/tab=resonanz/);
  await page.getByRole("link", { name: "Neu", exact: true }).first().click();
  await expect(page).toHaveURL(/tab=neu/);
  await expect(first.getByRole("button", { name: /^Resonanz geben/ })).toHaveAttribute("aria-pressed", "false");
  // … und nach dem Neuladen erst recht.
  await reloadPage(page);
  await expect(first.getByRole("button", { name: /^Resonanz geben/ })).toHaveAttribute("aria-pressed", "false");
  expectNoProblems(problems);
});

test("einem Kopf und einem Thema in der Liste folgen, öffnen, zurück: die Zeile zeigt „Du folgst“", async ({ page, context }) => {
  const problems = watchForProblems(page);
  await signInAs(context, uniqueName("zeile"));

  await openPage(page, "/koepfe?sort=folgende");
  const row = page.locator(".koepfe__list .kopf").filter({ hasText: KOPF.name });
  const follow = actionAnswered(page);
  await row.getByRole("button", { name: `${KOPF.name} folgen` }).click();
  await follow;
  await row.getByRole("link").first().click();
  await expect(page).toHaveURL(new RegExp(`/koepfe/${KOPF.username}$`));
  const followers = page.locator('.profil [data-stat="folgende"] .num');
  await expect(page.locator(".profil").getByRole("button", { name: `Du folgst ${KOPF.name}. Nicht mehr folgen` })).toBeVisible();
  const count = Number(await followers.innerText());
  await page.goBack();
  await expect(page).toHaveURL(/\/koepfe\?sort=folgende$/);
  await expect(row.getByRole("button", { name: `Du folgst ${KOPF.name}. Nicht mehr folgen` })).toHaveAttribute("aria-pressed", "true");

  // In der Zeile wieder gelöst: Das gemerkte Profil zeigt nach „Vor“ den neuen Stand und die neue Zahl.
  const unfollow = actionAnswered(page);
  await row.getByRole("button", { name: `Du folgst ${KOPF.name}. Nicht mehr folgen` }).click();
  await unfollow;
  await page.goForward();
  await expect(page).toHaveURL(new RegExp(`/koepfe/${KOPF.username}$`));
  await expect(page.locator(".profil").getByRole("button", { name: `${KOPF.name} folgen` })).toHaveAttribute("aria-pressed", "false");
  await expect(followers).toHaveText(String(count - 1));

  // Derselbe Kopf steht zweimal auf der Seite – als Vorschlag und in der Liste: Beide Knöpfe bleiben beieinander.
  await openPage(page, "/koepfe?sort=folgende");
  const twice = await page
    .locator(".koepfe__suggest .kopf")
    .evaluateAll((rows) => rows.map((node) => node.id.replace(/^vorschlag-/, "")).find((id) => document.getElementById(`kopf-${id}`)) ?? null);
  expect(twice, "ein Vorschlag, der auch in der Liste steht").not.toBeNull();
  const suggested = page.locator(`[id="vorschlag-${twice}"]`).getByRole("button");
  const listed = page.locator(`[id="kopf-${twice}"]`).getByRole("button");
  await expect(listed).toHaveAttribute("aria-pressed", "false");
  const together = actionAnswered(page);
  await suggested.click();
  await expect(suggested).toHaveAttribute("aria-pressed", "true");
  await together;
  await expect(listed).toHaveAttribute("aria-pressed", "true");
  await expect(listed).toHaveText("Du folgst");
  const apart = actionAnswered(page);
  await listed.click();
  await apart;
  await expect(suggested).toHaveAttribute("aria-pressed", "false");
  await expect(suggested).toHaveText("Folgen");

  await openPage(page, "/themen");
  const topic = page.locator(".themarow").last();
  const name = (await topic.getByRole("heading").innerText()).trim();
  const topicId = await topic.getAttribute("id");
  const stats = page.locator(`[id="${topicId}"] [data-stat="folgende"] .num`);
  const before = Number(await stats.innerText());
  const followTopic = actionAnswered(page);
  await topic.getByRole("button", { name: `Thema ${name} folgen` }).click();
  await followTopic;
  await topic.getByRole("link", { name }).click();
  await expect(page).toHaveURL(/\/themen\/[a-z0-9-]+$/);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/themen$/);
  await expect(page.locator(`[id="${topicId}"]`).getByRole("button", { name: `Du folgst dem Thema ${name}. Nicht mehr folgen` })).toHaveAttribute("aria-pressed", "true");
  await expect(stats).toHaveText(String(before + 1));
  expectNoProblems(problems);
});

test.describe("ohne JavaScript", () => {
  // Wie auf einem Gerät ohne Skripte – und wie in den Sekunden, bevor die Skripte einer Seite laufen.
  // „Weniger Bewegung“ nur des Werkzeugs wegen (wie in konto.spec.ts): Ohne Skripte kommt der Test-Browser
  // nicht voran, sobald er eine Seite weich rollen soll, um einen Knopf unter dem Bildschirmrand zu erreichen.
  test.use({ javaScriptEnabled: false, contextOptions: { reducedMotion: "reduce" } });

  /**
   * Ein Klick auf einen Knopf, den der Test vorher selbst in die Mitte des Bildschirms rollt: Liegt der Knopf am
   * Telefon gerade halb unter der Tab-Leiste, kommt der Test-Browser ohne Skripte nicht von allein unter ihr hervor.
   */
  async function press(target: Locator): Promise<void> {
    await target.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await target.click();
  }

  test("Resonanz, Bibliothek und Folgen sind Formulare: die Seite kommt an derselben Stelle zurück; Gäste landen bei der Anmeldung", async ({ page, context, browser }) => {
    await signInAs(context, uniqueName("ohneskript"));
    await page.goto("/?tab=neu&ansicht=strom");
    // Eine Karte weit unten: „an derselben Stelle“ heißt, sie steht nach dem Absenden wieder im Bild.
    const cardId = await page.locator(".stream > article").nth(12).getAttribute("id");
    const card = page.locator(`[id="${cardId}"]`);
    const before = Number((await card.getByRole("button", { name: /^Resonanz geben/ }).getAttribute("aria-label"))?.match(/Bisher (\d+)/)?.[1] ?? "0");

    await press(card.getByRole("button", { name: /^Resonanz geben/ }));
    await expect(page).toHaveURL(new RegExp(`/\\?tab=neu&ansicht=strom#${cardId}$`));
    await expect(card.locator("button.reso")).toHaveAttribute("aria-label", `Resonanz zurücknehmen. Jetzt ${before + 1} Resonanz.`);
    await expect(card.locator("button.reso")).toHaveAttribute("aria-pressed", "true");
    await expect(card.locator("button.reso")).toBeInViewport();
    await press(card.getByRole("button", { name: /^Resonanz zurücknehmen/ }));
    await expect(card.locator("button.reso")).toHaveAttribute("aria-label", `Resonanz geben. Bisher ${before} Resonanz.`);

    await press(card.getByRole("button", { name: "In die Bibliothek" }));
    await expect(card.getByRole("button", { name: "Aus der Bibliothek entfernen" })).toHaveAttribute("aria-pressed", "true");
    await expect(card.getByRole("button", { name: "Aus der Bibliothek entfernen" })).toBeInViewport();
    await page.goto("/bibliothek");
    await expect(page.locator("article.post")).toHaveCount(1);
    await press(page.locator("article.post").getByRole("button", { name: "Aus der Bibliothek entfernen" }));
    await expect(page).toHaveURL(new RegExp(`/bibliothek#${cardId}$`));
    await expect(page.getByRole("heading", { name: "Deine Bibliothek ist noch leer." })).toBeVisible();

    // Einem Kopf folgen: im Profil, in der Liste und über einer Thinkle.
    await page.goto(`/koepfe/${KOPF.username}`);
    const followers = page.locator('.profil [data-stat="folgende"] .num');
    const followerCount = Number(await followers.innerText());
    await press(page.locator(".profil").getByRole("button", { name: `${KOPF.name} folgen` }));
    await expect(page).toHaveURL(new RegExp(`/koepfe/${KOPF.username}$`));
    await expect(page.locator(".profil").getByRole("button", { name: `Du folgst ${KOPF.name}. Nicht mehr folgen` })).toHaveAttribute("aria-pressed", "true");
    await expect(followers).toHaveText(String(followerCount + 1));
    await page.goto("/koepfe?sort=folgende");
    const row = page.locator(".koepfe__list .kopf").filter({ hasText: KOPF.name });
    const rowId = await row.getAttribute("id");
    await press(row.getByRole("button", { name: `Du folgst ${KOPF.name}. Nicht mehr folgen` }));
    await expect(page).toHaveURL(new RegExp(`/koepfe\\?sort=folgende#${rowId}$`));
    await expect(row.getByRole("button", { name: `${KOPF.name} folgen` })).toHaveAttribute("aria-pressed", "false");
    await expect(row.getByRole("button", { name: `${KOPF.name} folgen` })).toBeInViewport();

    // Einem Thema folgen: in der Übersicht (das Thema rückt nach „Deine Themen“, die Seite steht bei ihm) und auf seiner Seite.
    await page.goto("/themen");
    const topic = page.locator(".themarow").last();
    const name = (await topic.getByRole("heading").innerText()).trim();
    const topicId = await topic.getAttribute("id");
    await press(topic.getByRole("button", { name: `Thema ${name} folgen` }));
    await expect(page).toHaveURL(new RegExp(`/themen#${topicId}$`));
    const followed = page.locator(`[id="${topicId}"]`);
    await expect(followed.getByRole("button", { name: `Du folgst dem Thema ${name}. Nicht mehr folgen` })).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator(".themarow").first().getByRole("heading")).toHaveText(name);
    await press(followed.getByRole("link", { name }));
    await press(page.locator(".themahead").getByRole("button", { name: `Du folgst dem Thema ${name}. Nicht mehr folgen` }));
    await expect(page.locator(".themahead").getByRole("button", { name: `Thema ${name} folgen` })).toHaveAttribute("aria-pressed", "false");

    // Wie die Seite an der Stelle ankommt, zeigt ein Browser, der sich wie gewohnt bewegt: Zurück von einem
    // Umschalter steht sie sofort dort, statt vom Anfang dorthin zu gleiten …
    const scrolling = (target: Page) => target.evaluate(() => getComputedStyle(document.documentElement).scrollBehavior);
    const movingContext = await browser.newContext({ javaScriptEnabled: false, reducedMotion: "no-preference" });
    const moving = await movingContext.newPage();
    await moving.goto(`/?tab=neu&ansicht=strom#${cardId}`);
    expect(await scrolling(moving)).toBe("auto");
    await expect(moving.locator(`[id="${cardId}"]`)).toBeInViewport();
    // … sonst gleiten Sprünge wie bisher – und mit Skript ändert sich daran nichts.
    await moving.goto("/?tab=neu&ansicht=strom");
    expect(await scrolling(moving)).toBe("smooth");
    await movingContext.close();
    const scriptedContext = await browser.newContext({ javaScriptEnabled: true, reducedMotion: "no-preference" });
    const scripted = await scriptedContext.newPage();
    await scripted.goto(`/?tab=neu&ansicht=strom#${cardId}`);
    expect(await scrolling(scripted)).toBe("smooth");
    await scriptedContext.close();

    // Ein Gast: dieselben Knöpfe führen zur Anmeldung – mit dem Weg zurück an die Stelle.
    const guestContext = await browser.newContext({ javaScriptEnabled: false, reducedMotion: "reduce" });
    const guest = await guestContext.newPage();
    await guest.goto("/?tab=neu&ansicht=strom");
    const guestCard = guest.locator(".stream > article").nth(5);
    const guestCardId = await guestCard.getAttribute("id");
    await press(guestCard.getByRole("button", { name: /^Resonanz geben/ }));
    await expect(guest).toHaveURL(`/anmelden?weiter=${encodeURIComponent(`/?tab=neu&ansicht=strom#${guestCardId}`)}`);
    await expect(guest.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
    await guest.goto(`/koepfe/${KOPF.username}`);
    await press(guest.locator(".profil").getByRole("button", { name: `${KOPF.name} folgen` }));
    await expect(guest).toHaveURL(`/anmelden?weiter=${encodeURIComponent(`/koepfe/${KOPF.username}`)}`);
    await guestContext.close();
  });
});
