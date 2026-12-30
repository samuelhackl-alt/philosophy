import { expect, type Page, test } from "@playwright/test";

import { actionAnswered, cardHeads, insertCardHeads, insertStream, openPage, reloadPage, seedDemoContent, sidewaysOverflow, signInAs, uniqueName, watchForProblems } from "./support";

/**
 * Bibliothek, Mitteilungen, Suche und Schnellsuche: einen Beitrag merken, wiederfinden und
 * entfernen; Resonanz und Folgen kommen als Mitteilungen an und gelten nach dem Besuch als
 * gelesen; die Suche findet einen Essay an einem Wort aus seinem Text, ein Thema und einen
 * Kopf; die Schnellsuche öffnet sich mit dem Kürzel und führt zu einem Treffer.
 */

/** Ein Beispielprofil und sein Essay (aus den Beispielinhalten). */
const KOPF = { username: "helenebrandt", name: "Helene Brandt" };
const ESSAY = { title: "Die Maschine zweifelt nicht", word: "zweifelt" };

/** Prüft am Ende, dass die Konsole sauber blieb (vorab geladene Seiten anderer Bereiche zählen nicht). */
function expectNoProblems(problems: string[]): void {
  expect(problems.filter((problem) => !problem.includes("_rsc=") && !problem.includes("404") && !problem.includes("429"))).toEqual([]);
}

/** Teilt eine Thinkle über die Seite /neu. */
async function shareThinkle(page: Page, text: string): Promise<void> {
  await openPage(page, "/neu");
  await page.getByRole("textbox", { name: "Dein Gedanke" }).fill(text);
  await page.getByRole("button", { name: "Teilen" }).click();
  await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
}

test.beforeAll(() => {
  seedDemoContent();
});

test("einen Beitrag merken, in der Bibliothek finden und wieder entfernen", async ({ page, context }) => {
  const problems = watchForProblems(page);
  await signInAs(context, uniqueName("leserin"));

  await openPage(page, "/bibliothek");
  await expect(page.getByRole("heading", { level: 1, name: "Bibliothek" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Deine Bibliothek ist noch leer." })).toBeVisible();

  await openPage(page, "/?tab=neu&ansicht=strom");
  const card = page.locator("article.post").first();
  const cardId = await card.getAttribute("id");
  expect(cardId).toMatch(/^beitrag-/);
  // Der Knopf schaltet sofort um, der Server bestätigt im Hintergrund: erst nach seiner Antwort zur Bibliothek.
  const kept = actionAnswered(page);
  await card.getByRole("button", { name: "In die Bibliothek" }).click();
  await expect(card.getByRole("button", { name: "Aus der Bibliothek entfernen" })).toBeVisible();
  await kept;

  const saved = page.locator(`[id="${cardId}"]`);
  await openPage(page, "/bibliothek");
  await expect(saved).toBeVisible();
  await expect(page.getByRole("region", { name: "Deine Bibliothek" }).locator("article.post")).toHaveCount(1);

  // entfernen: die Karte verschwindet, „Rückgängig“ holt sie zurück
  // (die Liste schickt Entfernen und Zurückholen nacheinander an den Server: je Klick eine Antwort abwarten)
  const removed = actionAnswered(page);
  await saved.getByRole("button", { name: "Aus der Bibliothek entfernen" }).click();
  await expect(saved).toHaveCount(0);
  await expect(page.getByText("Aus deiner Bibliothek entfernt.")).toBeVisible();
  await removed;
  const restored = actionAnswered(page);
  await page.getByRole("button", { name: "Rückgängig" }).click();
  await expect(saved).toBeVisible();
  await restored;

  // endgültig entfernen: auch nach dem Neuladen ist die Bibliothek leer
  const removedForGood = actionAnswered(page);
  await saved.getByRole("button", { name: "Aus der Bibliothek entfernen" }).click();
  await expect(saved).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Deine Bibliothek ist noch leer." })).toBeVisible();
  await removedForGood;
  await reloadPage(page);
  await expect(page.locator("article.post")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Deine Bibliothek ist noch leer." })).toBeVisible();
  expectNoProblems(problems);
});

test("Bibliothek: einen Beitrag herausnehmen, „Mehr laden“, einen Beitrag öffnen, zurück – die Liste ist so lang wie zuvor, das Herausgenommene bleibt draußen", async ({ page, context }) => {
  const problems = watchForProblems(page);
  const reader = uniqueName("sammlerin");
  await signInAs(context, reader);
  // 28 Lesezeichen: eine volle Seite (20) und acht dahinter.
  const { stayIds: saved } = insertStream({ stays: uniqueName("gemerkt"), leaves: uniqueName("andere"), reader });
  await openPage(page, "/bibliothek");
  const cards = page.getByRole("region", { name: "Deine Bibliothek" }).locator("article.post");
  const shown = () => cards.evaluateAll((nodes) => nodes.map((node) => node.id.replace("beitrag-", "")));
  await expect(cards).toHaveCount(20);
  expect(await shown()).toEqual(saved.slice(0, 20));

  // Einen Beitrag der ersten Seite herausnehmen (der Server bestätigt im Hintergrund), dann nachladen.
  const out = saved[2]!;
  const removed = actionAnswered(page);
  await page.locator(`#beitrag-${out}`).getByRole("button", { name: "Aus der Bibliothek entfernen" }).click();
  await expect(page.locator(`#beitrag-${out}`)).toHaveCount(0);
  await removed;
  await page.getByRole("link", { name: "Mehr laden" }).click();
  const rest = saved.filter((id) => id !== out);
  await expect(cards).toHaveCount(rest.length);
  expect(await shown()).toEqual(rest);

  // Einen nachgeladenen Beitrag öffnen und zurück: Alles Nachgeladene steht wieder da – ohne den herausgenommenen.
  const opened = saved[25]!;
  await page.locator(`#beitrag-${opened} a[href="/t/${opened}"]`).first().click();
  await expect(page).toHaveURL(new RegExp(`/t/${opened}$`));
  await expect(page.locator("article.root")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/bibliothek$/);
  await expect(cards).toHaveCount(rest.length);
  expect(await shown()).toEqual(rest);
  await expect(page.locator(`#beitrag-${out}`)).toHaveCount(0);
  await expect(page.locator(`#beitrag-${opened}`)).toBeInViewport();

  // Neu geladen sagt der Server dasselbe: 27 Lesezeichen, die erste Seite ohne den Beitrag.
  await reloadPage(page);
  await expect(cards).toHaveCount(20);
  expect(await shown()).toEqual(rest.slice(0, 20));
  expectNoProblems(problems);
});

test("Gäste werden von Bibliothek und Mitteilungen zur Anmeldung geführt", async ({ page }) => {
  await openPage(page, "/bibliothek");
  await expect(page).toHaveURL(/\/anmelden\?weiter=%2Fbibliothek$/);
  await openPage(page, "/mitteilungen");
  await expect(page).toHaveURL(/\/anmelden\?weiter=%2Fmitteilungen$/);
});

test("Resonanz und Folgen kommen als Mitteilungen an und sind nach dem Besuch gelesen", async ({ page, browser, baseURL }) => {
  const problems = watchForProblems(page);
  const author = uniqueName("autorin");
  const reader = uniqueName("leser");
  const thought = `Ein Gedanke zum Wiederfinden ${author}`;

  await signInAs(page.context(), author);
  await openPage(page, "/mitteilungen");
  await expect(page.getByRole("heading", { name: "Noch ist es still." })).toBeVisible();
  await shareThinkle(page, thought);

  // Das zweite Mitglied gibt Resonanz und folgt – über die Suche.
  const other = await browser.newContext({ baseURL });
  await signInAs(other, reader);
  const otherPage = await other.newPage();
  await openPage(otherPage, "/?tab=neu&ansicht=strom");
  const post = otherPage.locator("article.post").filter({ hasText: thought });
  // Beide Schalter speichern im Hintergrund: erst nach der Antwort des Servers weitergehen bzw. das Fenster schließen.
  const resonated = actionAnswered(otherPage);
  await post.getByRole("button", { name: /^Resonanz geben/ }).click();
  await expect(post.getByRole("button", { name: /^Resonanz zurücknehmen/ })).toBeVisible();
  await resonated;
  await openPage(otherPage, `/suche?q=${author}&art=koepfe`);
  const row = otherPage.locator(".suche__koepfe .kopf");
  await expect(row).toHaveCount(1);
  const followed = actionAnswered(otherPage);
  await row.getByRole("button", { name: /folgen$/ }).click();
  await expect(row.getByRole("button", { name: /^Du folgst/ })).toBeVisible();
  await followed;
  await other.close();

  // Die Autorin sieht beides, markiert als ungelesen; der Zähler in der Navigation steht auf 2.
  const unreadBadge = page.getByRole("navigation", { name: "Hauptnavigation" }).getByText("2 ungelesen");
  await openPage(page, "/mitteilungen");
  await expect(page.locator(".mitt")).toHaveCount(2);
  await expect(page.locator(".mitt.is-unread")).toHaveCount(2);
  await expect(page.getByText("2 neue Mitteilungen")).toBeVisible();
  await expect(page.getByRole("heading", { level: 2, name: "Heute" })).toBeVisible();
  const follow = page.locator(".mitt").filter({ hasText: "folgt dir jetzt." });
  await expect(follow.getByRole("link")).toHaveAttribute("href", `/koepfe/${reader}`);
  const resonance = page.locator(".mitt").filter({ hasText: "hat deiner Thinkle Resonanz gegeben." });
  await expect(resonance).toContainText(thought);
  await expect(resonance.getByRole("link")).toHaveAttribute("href", /^\/t\//);

  // Nach dem Besuch: der Zähler ist weg, die Markierung bleibt für diesen Besuch stehen.
  await expect(unreadBadge).toHaveCount(0);
  await expect(page.locator(".mitt.is-unread")).toHaveCount(2);
  await reloadPage(page);
  await expect(page.locator(".mitt")).toHaveCount(2);
  await expect(page.locator(".mitt.is-unread")).toHaveCount(0);
  await expect(unreadBadge).toHaveCount(0);
  expectNoProblems(problems);
});

test("die Suche findet einen Essay an einem Wort, ein Thema und einen Kopf", async ({ page }) => {
  const problems = watchForProblems(page);
  await openPage(page, "/suche");
  await expect(page.getByRole("heading", { level: 1, name: "Suche" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Wonach suchst du?" })).toBeVisible();

  // über das Formular suchen: ein Wort aus dem Essay, die Fundstelle ist markiert
  const field = page.getByRole("main").getByRole("searchbox", { name: "Suche" });
  await field.fill(ESSAY.word);
  await field.press("Enter");
  await expect(page).toHaveURL(/\/suche\?q=zweifelt$/);
  const hit = page.locator("article.hit").filter({ hasText: ESSAY.title });
  await expect(hit.getByRole("heading", { level: 3 })).toContainText(ESSAY.title);
  await expect(hit.locator("mark").first()).toHaveText(/zweifel/i);
  await expect(hit.locator("a.hit__body")).toHaveAttribute("href", /^\/essay\//);
  await expect(page.getByRole("navigation", { name: "Art der Ergebnisse" }).getByRole("link", { name: /^Beiträge/ })).toHaveAttribute("aria-current", "page");

  // ein Thema, mit „Folgen“ (Gäste bekommen die Einladung)
  await openPage(page, "/suche?q=Zeit&art=themen");
  const topic = page.locator(".suche__themen .themarow").filter({ hasText: "Zeit" }).first();
  await expect(topic.getByRole("link", { name: "Zeit" })).toHaveAttribute("href", "/themen/zeit");
  await topic.getByRole("button", { name: /folgen$/ }).click();
  await expect(page.getByRole("dialog")).toContainText("brauchst du ein Konto");
  await page.keyboard.press("Escape");

  // ein Kopf – über den Reiter
  await openPage(page, `/suche?q=${encodeURIComponent(KOPF.name)}`);
  await page.getByRole("navigation", { name: "Art der Ergebnisse" }).getByRole("link", { name: /^Köpfe/ }).click();
  await expect(page).toHaveURL(/art=koepfe/);
  await expect(page.locator(".suche__koepfe .kopf").getByRole("link", { name: new RegExp(KOPF.name) })).toHaveAttribute("href", `/koepfe/${KOPF.username}`);

  // klare Zustände: zu kurz, nichts gefunden
  await openPage(page, "/suche?q=z");
  await expect(page.getByRole("heading", { name: "Das ist noch zu kurz." })).toBeVisible();
  await openPage(page, "/suche?q=xyzzyqqplugh");
  await expect(page.getByRole("heading", { name: "Nichts gefunden für „xyzzyqqplugh“." })).toBeVisible();
  expectNoProblems(problems);
});

test("Treffer der Suche am Telefon: im Kopf liegt nichts übereinander – auch nicht bei „KI-Agent · Gegenrede“", async ({ page, isMobile }) => {
  // Treffer haben kein Menü „Mehr“: Das Kennzeichen lag dort über der Zeitangabe, bei „KI-Agent · Gegenrede“ um 58 px.
  const name = "Maximiliane Hofstett";
  const made = insertCardHeads(name);
  const labels = ["Antwort", "Antwort", "Antwort · Audio", "KI-Agent · Gegenrede", "Thinkle"];
  for (const width of [320, 375, 393]) {
    await page.setViewportSize({ width, height: 700 });
    for (const query of [made.word, "nicht"]) {
      await openPage(page, `/suche?q=${query}`);
      const heads = await cardHeads(page, ".hit > .post__head");
      // Der ganze Name ab 375 px gilt für das Telefon: Im Fenster am Mac nimmt die Rollleiste 15 px weg.
      const whole = isMobile && width >= 375;
      if (query === made.word) expect(heads.map((head) => head.kind).sort(), `${width} px`).toEqual(labels);
      else expect(heads.length, `${width} px „${query}“`).toBeGreaterThan(0);
      for (const head of heads) {
        const where = `${width} px „${query}“: ${JSON.stringify(head)}`;
        expect(head.overlaps, where).toEqual([]);
        // eine Zeile (mit „Beispielprofil“ darunter zwei), das Kennzeichen bündig am rechten Rand
        expect(head.height, where).toBeLessThanOrEqual(head.demo ? 76 : 46);
        expect(Math.abs(head.kindRight ?? 99), where).toBeLessThanOrEqual(1);
        // das Symbol (bei der KI das Zeichen „KI“) bleibt; die Wörter stehen ganz da oder gar nicht
        expect(head.kindIcon, where).toBe(true);
        expect(head.kindText, where).not.toBe("cut");
        expect(head.kindLabel, where).toBe(head.kind);
        if (head.name === name) expect(head.nameShown, where).toBeGreaterThanOrEqual(whole ? name.length : 8);
      }
      expect(await sidewaysOverflow(page), `${width} px „${query}“: die Seite rollt seitwärts`).toBe(0);
    }
  }
  // Wo Platz ist, steht jedes Kennzeichen ausgeschrieben da.
  await page.setViewportSize({ width: 820, height: 900 });
  await openPage(page, `/suche?q=${made.word}`);
  const wide = await cardHeads(page, ".hit > .post__head");
  expect(wide.map((head) => head.kind).sort()).toEqual(labels);
  for (const head of wide) expect(head.kindText, JSON.stringify(head)).toBe("whole");
});

test("das Suchfeld im Kopf des Denkraums zeigt seinen Platzhalter ganz – neben dem Kürzel", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Das Feld mit Kürzel gibt es nur am Mac.");
  // 1366 px ist eine häufige Breite am Laptop: Dort rutschte das Feld (fest 304 px) in eine eigene Zeile unter den Titel.
  for (const width of [1366, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await openPage(page, "/");
    const form = page.locator(".pagehead__tools .search");
    // erst mit der Anwesenheit („1 online“) ist die Zeile so voll, wie sie wird
    await expect(page.locator(".pagehead .live")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const fit = await form.locator("input").evaluate((input: HTMLInputElement) => {
      const style = getComputedStyle(input);
      const pen = document.createElement("canvas").getContext("2d");
      if (!pen) return null;
      pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const text = pen.measureText(input.placeholder).width;
      const box = input.getBoundingClientRect();
      const start = box.left + Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.paddingLeft);
      const room = box.width - 2 * Number.parseFloat(style.borderLeftWidth) - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
      const key = input.form?.querySelector(".search__key");
      const hint = key && getComputedStyle(key).display !== "none" ? key.getBoundingClientRect() : null;
      const title = input.closest(".pagehead")?.querySelector(".pagehead__title")?.getBoundingClientRect();
      return { placeholder: input.placeholder, text, room, width: box.width, key: hint !== null, gap: hint ? hint.left - (start + text) : null, sameRow: title ? Math.abs(title.top + title.height / 2 - (box.top + box.height / 2)) < 12 : null };
    });
    const where = `${width} px: ${JSON.stringify(fit)}`;
    expect(fit?.placeholder, where).toBe("Gedanken, Köpfe, Themen");
    // Feld und Titel stehen in einer Zeile
    expect(fit?.sameRow, where).toBe(true);
    expect(fit && fit.text <= fit.room, where).toBe(true);
    if (width >= 1440) {
      // wo Platz ist, hat das Feld seine volle Breite – und das Kürzel („Strg K“ ist das breitere) liegt hinter dem Text, nicht darauf
      await expect(form.locator(".search__key")).toBeVisible();
      expect(fit?.width, where).toBe(304);
    }
    if (fit?.key) expect(fit.gap ?? -1, where).toBeGreaterThanOrEqual(4);
  }
});

test("die Schnellsuche öffnet sich mit dem Kürzel und führt zu einem Treffer", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Das Kürzel gibt es nur mit Tastatur.");
  const problems = watchForProblems(page);
  await openPage(page, "/");
  await expect(page.getByRole("heading", { level: 1, name: "Denkraum" })).toBeVisible();

  const palette = page.getByRole("dialog", { name: "Schnellsuche" });
  const input = palette.getByRole("combobox");
  // `openPage` hat gewartet, bis die Seite lebt: das Kürzel wirkt beim ersten Mal.
  await page.keyboard.press("Control+k");
  await expect(palette).toBeVisible();
  await expect(input).toBeFocused();
  await expect(palette.getByRole("option", { name: /Themen/ })).toBeVisible();

  // Escape schließt; „/“ öffnet wieder
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await page.keyboard.press("/");
  await expect(input).toBeFocused();

  await input.fill(KOPF.name);
  const person = palette.locator(`[role="option"][href="/koepfe/${KOPF.username}"]`);
  await expect(person).toBeVisible();
  await expect(person).toContainText(KOPF.name);
  await expect(palette.getByRole("option", { name: `Alle Ergebnisse für „${KOPF.name}“ Suche` })).toBeVisible();

  // Pfeiltasten: eine Zeile weiter, dann bis zum Kopf wandern – der Fokus bleibt im Feld
  await page.keyboard.press("ArrowDown");
  await expect(palette.locator('[role="option"][aria-selected="true"]')).toHaveCount(1);
  await expect(person).toHaveAttribute("aria-selected", "false");
  for (let step = 0; step < 12 && (await person.getAttribute("aria-selected")) !== "true"; step += 1) {
    await page.keyboard.press("ArrowDown");
  }
  await expect(person).toHaveAttribute("aria-selected", "true");
  await expect(input).toBeFocused();
  expect(await input.getAttribute("aria-activedescendant")).toBe(await person.getAttribute("id"));
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/koepfe/${KOPF.username}$`));
  await expect(palette).toBeHidden();

  // Ein Klick in das Suchfeld des Seitenkopfs öffnet die Schnellsuche; Enter ohne Auswahl führt zur Suche.
  await openPage(page, "/");
  await page.getByRole("main").getByRole("searchbox", { name: "Suche" }).click();
  await expect(input).toBeFocused();
  await input.fill("zeit");
  await expect(palette.getByRole("option", { name: /Alle Ergebnisse/ })).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await expect(palette.getByRole("option", { name: /Alle Ergebnisse/ })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/suche\?q=zeit$/);
  expectNoProblems(problems);
});
