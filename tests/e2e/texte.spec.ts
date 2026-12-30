import { expect, test } from "@playwright/test";

import { guidelineRules, guidelines } from "../../src/lib/guidelines";
import { openPage, reloadPage, signInAs, uniqueName, watchForProblems } from "./support";

/**
 * Die Textseiten: Über, KI-Agenten, Richtlinien, Impressum, Datenschutz.
 * Der Testserver läuft mit AI_PROVIDER=mock – die KI gilt dort als eingeschaltet.
 */
const pages = [
  { path: "/ueber", footer: "Über", heading: /^Über / },
  { path: "/richtlinien", footer: "Richtlinien", heading: "Richtlinien" },
  { path: "/ki", footer: "KI-Agenten", heading: "KI-Agenten" },
  { path: "/impressum", footer: "Impressum", heading: "Impressum" },
  { path: "/datenschutz", footer: "Datenschutz", heading: "Datenschutz" },
] as const;

/** Fehlgeschlagene Vorab-Anfragen (?_rsc=) an Seiten, die es noch nicht gibt, zählen nicht. */
const relevant = (problems: string[]) => problems.filter((problem) => !/_rsc=|404 \(Not Found\)/.test(problem));

for (const entry of pages) {
  test(`${entry.path} antwortet mit genau einer Hauptüberschrift und ohne Fehler`, async ({ page }) => {
    const problems = watchForProblems(page);
    const response = await openPage(page, entry.path);
    expect(response?.status()).toBe(200);

    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator("h1")).toHaveText(entry.heading);

    // Überschriften in Reihenfolge: keine Ebene wird übersprungen.
    const levels = await page.locator("main :is(h1, h2, h3, h4)").evaluateAll((nodes) => nodes.map((node) => Number(node.tagName.slice(1))));
    expect(levels[0]).toBe(1);
    levels.forEach((level, index) => expect(level - (levels[index - 1] ?? 1)).toBeLessThanOrEqual(1));

    // Titel, Beschreibung und kanonische Adresse.
    await expect(page).toHaveTitle(/ – /);
    expect((await page.locator('meta[name="description"]').getAttribute("content"))?.length).toBeGreaterThan(40);
    expect(await page.locator('link[rel="canonical"]').getAttribute("href")).toMatch(new RegExp(`${entry.path}$`));
    expect(await page.locator('meta[property="og:image"]').getAttribute("content")).toContain("/og/vorschau.jpg");

    expect(relevant(problems)).toEqual([]);
  });
}

test("die Fußzeile führt zu allen fünf Textseiten", async ({ page }) => {
  await openPage(page, "/ueber");
  for (const entry of pages) {
    const link = page.locator("footer.sitefoot").getByRole("link", { name: entry.footer, exact: true });
    await expect(link).toHaveAttribute("href", entry.path);
  }
  // Ein Klick als Stichprobe: von „Über“ zum Datenschutz.
  await page.locator("footer.sitefoot").getByRole("link", { name: "Datenschutz", exact: true }).click();
  await expect(page).toHaveURL(/\/datenschutz$/);
  await expect(page.locator("h1")).toHaveText("Datenschutz");
});

test("die Richtlinien nennen jeden Abschnitt und jede Regel", async ({ page }) => {
  await openPage(page, "/richtlinien");
  for (const section of guidelines.sections) {
    await expect(page.getByRole("heading", { level: 2, name: section.title, exact: true })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Inhalt der Richtlinien" }).getByRole("link", { name: section.title, exact: true })).toHaveAttribute(
      "href",
      `#${section.id}`,
    );
  }
  for (const rule of guidelineRules) {
    await expect(page.getByRole("heading", { level: 3, name: rule.title, exact: true })).toBeVisible();
    await expect(page.getByText(rule.text, { exact: true })).toBeVisible();
  }
  await expect(page.locator(`time[datetime="${guidelines.updated}"]`)).toBeVisible();
});

test("die Seite KI-Agenten sagt, dass die KI hier eingeschaltet ist", async ({ page }) => {
  await openPage(page, "/ki");
  const state = page.locator("[data-ki]");
  await expect(state).toHaveAttribute("data-ki", "an");
  await expect(state).toContainText("KI ist auf dieser Plattform eingeschaltet");
  await expect(state).toContainText("Beispiel-Anbieter");
  for (const role of ["Rückfrage", "Gegenrede", "Zusammenfassung"]) {
    await expect(page.locator(".textfacts dt", { hasText: role }).first()).toBeVisible();
  }
});

test("den Hinweis auf die Vorlage sieht nur die Moderation", async ({ page, context }) => {
  const note = page.getByText("Nur für die Moderation sichtbar.");
  for (const path of ["/impressum", "/datenschutz"]) {
    await openPage(page, path);
    await expect(note).toHaveCount(0);
  }
  await signInAs(context, uniqueName("chefin"), { admin: true });
  for (const path of ["/impressum", "/datenschutz"]) {
    await openPage(page, path);
    await expect(note).toBeVisible();
  }
});

test("eine Adresse mit kaputter Prozentkodierung ergibt eine gewöhnliche Fehlerantwort, keinen Serverfehler", async ({ request }) => {
  for (const path of ["/t/%ff", "/koepfe/%E0%A4%A", "/essay/%E0%A4%A", "/themen/%ff", "/api/media/%ff", "/media/%ff"]) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(400);
    expect(response.headers()["content-type"], path).toContain("text/html");
    expect(response.headers()["x-content-type-options"], path).toBe("nosniff");
    expect(response.headers()["x-frame-options"], path).toBe("DENY");
    expect(await response.text(), path).toContain("Diese Adresse gibt es nicht");
  }
  // Eine lesbare, aber unbekannte Adresse bekommt weiter die gewöhnliche 404-Seite.
  expect((await request.get("/koepfe/J%C3%B6rg")).status()).toBe(404);
});

test("die Seite zu einer kaputten Adresse: im dunklen Modus dunkel, der Link „Zum Denkraum“ 44 px hoch, nichts wird blockiert", async ({ page }) => {
  const problems = watchForProblems(page);
  const luminance = () =>
    page.evaluate(() => {
      // Die Farbe, die der Browser für den Grund der Seite nimmt (`Canvas`), als Helligkeit von 0 bis 255
      const probe = document.createElement("div");
      probe.style.cssText = "position:fixed;inset:0 auto auto 0;width:1px;height:1px;background:Canvas";
      document.body.append(probe);
      const [r = 0, g = 0, b = 0] = (getComputedStyle(probe).backgroundColor.match(/\d+/g) ?? []).map(Number);
      probe.remove();
      return Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    const response = await page.goto("/t/%ff");
    expect(response?.status()).toBe(400);
    await expect(page.getByRole("heading", { level: 1, name: "Diese Adresse gibt es nicht" })).toBeVisible();
    const link = page.getByRole("link", { name: "Zum Denkraum" });
    const box = (await link.boundingBox())!;
    expect(box.height, scheme).toBeGreaterThanOrEqual(44);
    // Der Text sitzt in der Mitte der Tippfläche, und ein Tipp an ihrem oberen und unteren Rand trifft den Link.
    for (const y of [box.y + 2, box.y + box.height - 2]) {
      expect(await page.evaluate(([x, top]) => document.elementFromPoint(x!, top!)?.closest("a")?.getAttribute("href") ?? null, [box.x + box.width / 2, y]), scheme).toBe("/");
    }
    if (scheme === "dark") expect(await luminance(), "dunkler Modus: der Grund der Seite ist dunkel").toBeLessThan(60);
    else expect(await luminance(), "heller Modus: der Grund der Seite ist hell").toBeGreaterThan(200);
  }
  await page.getByRole("link", { name: "Zum Denkraum" }).click();
  await expect(page).toHaveURL(/\/$/);
  // Die 400 selbst meldet der Browser in der Konsole; die Content-Security-Policy hat nichts abgewiesen.
  expect(problems.filter((line) => !/status of 400/.test(line))).toEqual([]);
});

test("Datenschutz, Anwesenheit: „online“ zählt Menschen, nicht Seitenaufrufe – Neuladen ändert die Zahl nicht", async ({ browser, baseURL, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor }) => {
  // Ein Gast an einem eigenen Anschluss: neue Gastwerte zählen je Anschluss nur begrenzt mit (fünf je Minute).
  // Die Adresse ist in jedem Lauf eine andere, und es wird nur viermal neu geladen – fünf Gastwerte passen in
  // die Grenze. Mehr ginge hier schief, obwohl die Plattform richtig zählt: Playwright gibt die Kopfzeile dem
  // Abschied der alten Seite (sendBeacon bei „pagehide“) nicht mit, der Platz käme also an einem anderen
  // Anschluss zurück. Dass der Abschied den Platz zurückgibt, prüft tests/unit/presence.test.ts („rechnet Neuladen nicht an“).
  const part = () => 1 + Math.floor(Math.random() * 250);
  const context = await browser.newContext({ baseURL, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor, extraHTTPHeaders: { "x-forwarded-for": `10.${part()}.${part()}.${part()}` } });
  const page = await context.newPage();
  const problems = watchForProblems(page);
  const online = page.locator(".live").filter({ visible: true }).first();
  const count = async () => Number((await online.innerText()).replace(/\D+/g, ""));

  await openPage(page, "/datenschutz");
  await expect(page.getByText("ist nach dem Neuladen ein anderer")).toBeVisible();
  await expect(online).toContainText(/\d+\sonline/);
  // Wer sonst noch da ist (Tests davor), fällt mit der Zeit heraus – mehr werden es durch Neuladen nie.
  const first = await count();
  expect(first).toBeGreaterThanOrEqual(1);
  for (let reload = 0; reload < 4; reload += 1) {
    await reloadPage(page);
    await expect(online).toContainText(/\d+\sonline/);
    expect(await count()).toBeLessThanOrEqual(first);
    expect(await count()).toBeGreaterThanOrEqual(1);
  }
  expect(relevant(problems)).toEqual([]);
  await context.close();
});
