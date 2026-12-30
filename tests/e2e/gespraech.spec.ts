import { execFileSync } from "node:child_process";

import { expect, test, type Page, type Route } from "@playwright/test";

import { actionAnswered, cardHeads, CONNECTION_FAILED, dataDir, insertCardHeads, insertConversation, makeActionsStale, openPage, reloadPage, seedDemoContent, sidewaysOverflow, signInAs, uniqueName, watchForProblems, whenAlive, withoutConnectionNoise } from "./support";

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
  await page.getByRole("button", { name: "Antwort teilen" }).click();
  await expect(page.locator("#antworten article").filter({ hasText: text })).toBeVisible();
}

let thinkleId = "";

test.beforeAll(() => {
  seedDemoContent();
  thinkleId = seededThinkleId();
});

test("Melden: lehnt der Server ab, bleiben Grund und Erläuterung gewählt – der zweite Versuch scheitert nicht am Grund", async ({ page, context }) => {
  const problems = watchForProblems(page);
  const { rootId } = insertConversation({ author: uniqueName("gemeldet"), replier: uniqueName("dabei"), replies: 1 });
  await signInAs(context, uniqueName("melderin"));
  await openPage(page, `/t/${rootId}`);
  await page.locator(".topbar--sub summary").click();
  await page.getByRole("button", { name: "Melden" }).click();
  const report = page.getByRole("dialog", { name: "Beitrag melden" });
  await report.getByRole("radio", { name: "Etwas anderes" }).check();
  await report.getByRole("textbox", { name: /Erläuterung/ }).fill("Das gehört hier nicht hin.");
  // Die Sitzung endet, während der Dialog offen ist: Der Server lehnt ab.
  const cookies = await context.cookies();
  await context.clearCookies();
  await report.getByRole("button", { name: "Meldung absenden" }).click();
  await expect(report.getByRole("alert").filter({ hasText: "Melde dich an, um etwas zu melden." })).toBeVisible();
  await expect(report.getByRole("radio", { name: "Etwas anderes" })).toBeChecked();
  await expect(report.getByRole("radio", { checked: true })).toHaveCount(1);
  await expect(report.getByRole("textbox", { name: /Erläuterung/ })).toHaveValue("Das gehört hier nicht hin.");
  // Wieder angemeldet (in einem anderen Tab): derselbe Dialog, nichts angefasst – die Meldung geht durch.
  await context.addCookies(cookies);
  await report.getByRole("button", { name: "Meldung absenden" }).click();
  await expect(report.getByText("Deine Meldung ist bei der Moderation angekommen.")).toBeVisible();
  expectNoProblems(problems);
});

test("Anwesenheit: ein Gast, den der Server gerade nicht mitzählt, sieht kein „0 hier“ neben dem grünen Punkt", async ({ browser, request, baseURL, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor }) => {
  // Je Anschluss zählen höchstens fünf neue Gastwerte pro Minute mit. Der nächste Gast bekam auf einem Beitrag,
  // den sonst niemand liest (Thinkle wie Essay), die Antwort „hier: 0“ – und die Seite zeigte bis zum nächsten
  // Herzschlag „0 hier“. Hier: eine frische Thinkle, die sicher niemand sonst offen hat.
  const { rootId } = insertConversation({ author: uniqueName("still"), replier: uniqueName("leise"), replies: 1 });
  const address = "203.0.113.91";
  const origin = new URL(baseURL!).origin;
  // jedes Mal neue Gastwerte: Bekannte zählten nicht gegen die Grenze
  const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`.padEnd(20, "x");
  for (let guest = 0; guest < 6; guest += 1) {
    const answer = await request.post("/api/pulse", { data: { guest: `${run}${guest}` }, headers: { origin, "x-forwarded-for": address } });
    expect(answer.status()).toBe(200);
  }
  const context = await browser.newContext({ baseURL, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor, extraHTTPHeaders: { "x-forwarded-for": address } });
  const page = await context.newPage();
  const beat = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/pulse" && (response.request().postData() ?? "").includes("postId"));
  await openPage(page, `/t/${rootId}`);
  // Die Antwort des Servers nennt 0 – dieser Besuch zählt (noch) nicht mit.
  expect(((await (await beat).json()) as { here: number }).here).toBe(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // Die Anzeige „online“ ist da (die Antwort ist also verarbeitet), „hier“ fehlt – statt „0 hier“.
  await expect(page.locator(".live").filter({ hasText: "online" }).first()).toBeAttached();
  await expect(page.locator(".live").filter({ hasText: "hier" })).toHaveCount(0);
  await context.close();
});

test("ein Gast sieht das Gespräch und Einladungen statt Formularen", async ({ page }) => {
  const problems = watchForProblems(page);
  await openPage(page, `/t/${thinkleId}`);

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
  await openPage(page, `/t/${thinkleId}`);

  // Kennzeichen und „Folgen“ rücken unter den Namen, statt ihn auf wenige Buchstaben zu kürzen
  const name = page.locator(".root__head .root__name");
  await expect(name).toBeVisible();
  // (die Höhe einer Zeile ist kein ganzer Pixel: ein Pixel Rundung zählt nicht, eine fehlende Zeile schon)
  const cut = await name.evaluate((node) => node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight + 1);
  expect(cut, "der Name ist abgeschnitten").toBe(false);
  await expect(page.locator(".root__head").getByRole("button", { name: /folgen$/ })).toBeInViewport({ ratio: 1 });
  expect(await sidewaysOverflow(page), "die Seite rollt seitwärts").toBe(0);

  // Was auf dem Knopf steht, steht auch in seinem Namen – in derselben Reihenfolge (Sprachsteuerung)
  const resonance = page.locator("article.root").getByRole("button", { name: /Resonanz geben/ });
  const label = (await resonance.getAttribute("aria-label")) ?? "";
  const shown = (await resonance.innerText()).replace(/\s+/g, " ").trim();
  expect(shown).toMatch(/^\d[\d.]* Resonanz$/);
  expect(label).toContain(shown);
});

/** Ein freigegebener KI-Beitrag aus den Beispielinhalten. */
function seededAgentPostId(): string {
  const script = `
    const Database = require("better-sqlite3");
    const db = new Database(process.argv[1] + "/thinkle.db", { readonly: true });
    const row = db.prepare("select id from posts where agent_role is not null and status = 'published' order by published_at desc limit 1").get();
    process.stdout.write(row ? row.id : "");
  `;
  const id = execFileSync("node", ["-e", script, dataDir], { encoding: "utf8" }).trim();
  if (!id) throw new Error("Kein freigegebener KI-Beitrag in den Beispielinhalten.");
  return id;
}

test("Antwortkarten: „Mehr“ steht in jeder Breite rechts oben, kein Name bricht den Kopf um, am Mac wird keiner gekürzt", async ({ page, context }) => {
  // Ein langer Name und „gerade eben · Antwort“: genau das schob den Menüknopf am Telefon in eine zweite Zeile.
  const name = uniqueName("veronikaprob");
  await signInAs(context, name);
  await page.setViewportSize({ width: 375, height: 667 });
  await openPage(page, `/t/${thinkleId}`);
  const text = `Eine frische Antwort von ${name}.`;
  await answer(page, text);

  const heads = () =>
    page.locator("#antworten article.post:not(.post--ki) > .post__head").evaluateAll((nodes) =>
      nodes.map((head) => {
        const box = head.getBoundingClientRect();
        const more = head.querySelector(".post__more")?.getBoundingClientRect();
        const who = head.querySelector(".who__name");
        return {
          height: Math.round(box.height),
          demo: head.querySelector(".post__demo") !== null,
          moreTop: more ? Math.round(more.top - box.top) : null,
          moreRight: more ? Math.round(more.right - box.right) : null,
          nameCut: who ? who.scrollWidth > who.clientWidth + 1 || who.scrollHeight > who.clientHeight + 1 : null,
        };
      }),
    );

  for (const width of [375, 393]) {
    await page.setViewportSize({ width, height: 700 });
    const phone = await heads();
    expect(phone.length).toBeGreaterThanOrEqual(3);
    for (const head of phone) {
      // eine Zeile (44 px), mit „Beispielprofil“ darunter 74 px – nie eine dritte für das Menü
      expect(head.height, `${width} px: ${JSON.stringify(head)}`).toBeLessThanOrEqual(head.demo ? 76 : 46);
      expect(head.moreTop, `${width} px: ${JSON.stringify(head)}`).toBeLessThanOrEqual(1);
      // der Knopf ragt um seinen Innenabstand über den Rand der Spalte – wie bei allen Karten
      expect(Math.abs((head.moreRight ?? 99) - 10), `${width} px: ${JSON.stringify(head)}`).toBeLessThanOrEqual(1);
    }
  }

  // Menü und Melden-Dialog liegen im Kopf, belegen aber keinen Platz darin
  const own = page.locator("#antworten article.post").filter({ hasText: text });
  const ownHead = own.locator(".post__head");
  const closed = (await ownHead.boundingBox())?.height;
  await own.locator("details.menu summary").click();
  await expect(own.getByRole("button", { name: "Link kopieren" })).toBeVisible();
  expect((await ownHead.boundingBox())?.height).toBe(closed);
  await page.keyboard.press("Escape");
  const other = page.locator("#antworten article.post:not(.post--ki)").filter({ hasNotText: text }).first();
  const otherHead = other.locator(".post__head");
  const otherClosed = (await otherHead.boundingBox())?.height;
  await other.locator("details.menu summary").click();
  await other.getByRole("button", { name: "Melden" }).click();
  await expect(page.getByRole("dialog", { name: /melden/i })).toBeVisible();
  expect((await otherHead.boundingBox())?.height).toBe(otherClosed);
  await page.keyboard.press("Escape");

  // Am Mac steht der Kopf als Spalte links: Namen bekommen eine zweite Zeile statt Auslassungspunkten.
  await page.setViewportSize({ width: 1440, height: 900 });
  const desk = await heads();
  expect(desk.filter((head) => head.nameCut)).toEqual([]);
  expect(await sidewaysOverflow(page), "die Seite rollt seitwärts").toBe(0);
});

test("Antwortkarten am Telefon: der Name gewinnt – das Kennzeichen weicht zuerst, ein Datum aus dem Vorjahr steht kurz da", async ({ page, isMobile }) => {
  // 20 Zeichen, Antworten als Text und Audio („vor 5 Tagen“) und eine aus dem Vorjahr: Vom Namen blieb hier
  // bei 320 px nichts und bei 375 px ein Drittel, weil Zeit und Kennzeichen ihre volle Breite behielten.
  const name = "Maximiliane Hofstett";
  const made = insertCardHeads(name);
  const lastYear = new Date().getUTCFullYear() - 1;
  const wanted = [
    // fünf Tage alt – eine Sekunde nach Mitternacht sind das sechs Kalendertage
    { id: made.replies.text, label: "Antwort", time: /^vor [56]\u00a0Tagen$/ },
    { id: made.replies.audio, label: "Antwort · Audio", time: /^vor [56]\u00a0Tagen$/ },
    { id: made.replies.lastYear, label: "Antwort", time: new RegExp(`^23\\.11\\.${lastYear}$`) },
  ];
  for (const width of [320, 375, 393]) {
    await page.setViewportSize({ width, height: 700 });
    await openPage(page, `/t/${made.rootId}`);
    const heads = await cardHeads(page, "#antworten article.post:not(.post--ki) > .post__head");
    // Der ganze Name ab 375 px gilt für das Telefon: Im Fenster am Mac nimmt die Rollleiste 15 px weg.
    const whole = isMobile && width >= 375;
    for (const reply of wanted) {
      const head = heads.find((entry) => entry.postId === reply.id);
      const where = `${width} px, ${reply.label}: ${JSON.stringify(head)}`;
      if (!head) throw new Error(`Die Antwort ${reply.id} steht nicht im Gespräch.`);
      expect(head.name, where).toBe(name);
      // am kleinsten Telefon mindestens acht Zeichen, ab 375 px der ganze Name
      expect(head.nameShown, where).toBeGreaterThanOrEqual(whole ? name.length : 8);
      expect(head.time, where).toMatch(reply.time);
      // eine Zeile, „Mehr“ rechts oben, nichts liegt übereinander
      expect(head.height, where).toBeLessThanOrEqual(46);
      expect(head.moreTop, where).toBeLessThanOrEqual(1);
      expect(Math.abs((head.moreRight ?? 99) - 10), where).toBeLessThanOrEqual(1);
      expect(head.overlaps, where).toEqual([]);
      // vom Kennzeichen bleibt das Symbol; seine Wörter stehen ganz da oder gar nicht – und heißen für Screenreader weiter so
      expect(head.kind, where).toBe(reply.label);
      expect(head.kindLabel, where).toBe(reply.label);
      expect(head.kindIcon, where).toBe(true);
      expect(head.kindText, where).not.toBe("cut");
    }
    // das lange Datum steht weiter im title und maschinenlesbar im <time>
    const old = page.locator(`#beitrag-${made.replies.lastYear} .post__head time`);
    await expect(old).toHaveAttribute("title", new RegExp(`^23\\. November ${lastYear} um \\d{2}:\\d{2}$`));
    await expect(old).toHaveAttribute("datetime", new RegExp(`^${lastYear}-11-23T12:00:00`));
    expect(await sidewaysOverflow(page), `${width} px: die Seite rollt seitwärts`).toBe(0);
  }

  // Wo Platz ist, stehen die Wörter des Kennzeichens da – und am Mac das Datum in derselben kurzen Form.
  await page.setViewportSize({ width: 820, height: 900 });
  for (const head of (await cardHeads(page, "#antworten article.post:not(.post--ki) > .post__head")).filter((entry) => wanted.some((reply) => reply.id === entry.postId))) {
    expect(head.kindText, JSON.stringify(head)).toBe("whole");
    expect(head.nameShown, JSON.stringify(head)).toBe(name.length);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.locator(`#beitrag-${made.replies.lastYear} .post__head time`)).toHaveText(`23.11.${lastYear}`);
  await expect(page.locator(`#beitrag-${made.replies.audio} .post__head .post__kindtext`)).toBeVisible();
});

test("KI-Beitrag am Telefon: „hat diesen KI-Beitrag freigegeben“ ist ganz zu lesen", async ({ page }) => {
  const id = seededAgentPostId();
  for (const width of [320, 375, 393, 430]) {
    await page.setViewportSize({ width, height: 700 });
    await openPage(page, `/t/${id}`);
    const line = page.locator(".root__head .root__bio");
    await expect(line).toHaveText("hat diesen KI-Beitrag freigegeben");
    const cut = await line.evaluate((node) => node.scrollWidth > node.clientWidth + 1 || node.scrollHeight > node.clientHeight + 1 || getComputedStyle(node).whiteSpace === "nowrap");
    expect(cut, `${width} px: die Zeile ist gekürzt`).toBe(false);
    await expect(line).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".root__head").getByRole("button", { name: /folgen$/ })).toBeInViewport({ ratio: 1 });
    expect(await sidewaysOverflow(page), `${width} px: die Seite rollt seitwärts`).toBe(0);
  }
});

test("ein Mitglied antwortet, gibt Resonanz, meldet und löscht die eigene Antwort", async ({ page, context }) => {
  const problems = watchForProblems(page);
  await signInAs(context, uniqueName("gespraech"));
  await openPage(page, `/t/${thinkleId}`);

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
  // Der Knopf schaltet sofort um, der Server bestätigt im Hintergrund: erst nach seiner Antwort neu laden.
  const saved = actionAnswered(page);
  await other.getByRole("button", { name: /Resonanz geben/ }).click();
  await expect(page.locator(`#${otherId}`).getByRole("button", { name: /Resonanz zurücknehmen/ })).toBeVisible();
  await saved;
  await reloadPage(page);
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

test("Langsame Verbindung: das Menü „Mehr“ bleibt offen, wenn es angetippt wurde, bevor die Skripte liefen", async ({ page, context }) => {
  const problems = watchForProblems(page);
  await signInAs(context, uniqueName("ungeduldig"));

  // Die Skripte bleiben hängen, bis der Test sie freigibt – wie bei einer langsamen Verbindung.
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    await gate;
    await route.continue();
  });

  // Die Seite ist zu sehen, lebt aber noch nicht: Das Menü ist ein <details> und öffnet trotzdem.
  const alive = whenAlive(page, () => page.goto(`/t/${thinkleId}`, { waitUntil: "commit" }));
  const menu = page.locator("#antworten article details.menu").first();
  await menu.locator("summary").click();
  await expect(menu).toHaveAttribute("open", "");
  await expect(menu.getByRole("button", { name: "Melden" })).toBeVisible();

  // Jetzt laufen die Skripte: Das Menü bleibt offen (früher klappte es in diesem Augenblick von selbst zu) …
  release();
  await alive;
  await expect(menu).toHaveAttribute("open", "");
  // … und seine Einträge reagieren.
  await menu.getByRole("button", { name: "Melden" }).click();
  const report = page.getByRole("dialog", { name: "Beitrag melden" });
  await expect(report).toBeVisible();
  await report.getByRole("button", { name: "Abbrechen" }).click();
  await expect(report).toBeHidden();

  await page.unroute(/\/_next\/static\/.*\.js/);
  expectNoProblems(problems);
});

test("ein langes Gespräch: die Überschrift zählt alle Antworten, „Mehr laden“ holt weitere, die eigene steht sofort da", async ({ page, context }) => {
  test.slow();
  const problems = watchForProblems(page);
  // 120 Antworten: drei Seiten zu je 50, die letzte mit 20.
  const { rootId, replyIds } = insertConversation({ author: uniqueName("fragt"), replier: uniqueName("viele"), replies: 120 });
  await signInAs(context, uniqueName("spaet"));
  await openPage(page, `/t/${rootId}`);

  const title = page.locator("#antworten-titel");
  const cards = page.locator("#antworten article");
  const more = page.locator("#antworten").getByRole("link", { name: "Mehr laden" });
  /** Die Kennungen der Antworten, wie sie untereinander stehen. */
  const shownIds = () => cards.evaluateAll((list) => list.map((card) => card.id.replace("beitrag-", "")));

  // Die Überschrift nennt, was es gibt – nicht, was geladen ist.
  await expect(title).toHaveText("Antworten 120");
  await expect(page.locator("article.root").getByRole("link", { name: /120 Antworten/ })).toBeVisible();
  await expect(cards).toHaveCount(50);
  expect(await shownIds()).toEqual(replyIds.slice(0, 50));
  // „Mehr laden“ ist ein Link, der auch ohne Skript weiterführt.
  await expect(more).toHaveAttribute("href", new RegExp(`^/t/${rootId}\\?vor=\\d+_[a-z0-9]+#antworten$`));
  const secondPage = (await more.getAttribute("href")) ?? "";

  // Die nächste Seite kommt dazu: im Verlauf, ohne Doppelte.
  await more.click();
  await expect(cards).toHaveCount(100);
  expect(await shownIds()).toEqual(replyIds.slice(0, 100));
  await expect(page.locator("#antworten").getByRole("status").filter({ hasText: "50 weitere Beiträge geladen." })).toHaveCount(1);

  // Antworten: Die eigene Antwort gehört ans Ende – 20 Antworten weiter, als geladen ist – und steht trotzdem da.
  const text = `Spät dazugekommen ${Date.now()}: und doch gleich zu sehen.`;
  await answer(page, text);
  const own = cards.filter({ hasText: text });
  await expect(own).toBeInViewport();
  await expect(page.locator("#antworten").getByRole("status").filter({ hasText: "Deine Antwort steht im Gespräch." })).toHaveCount(1);
  await expect(title).toHaveText("Antworten 121");
  const tail = page.getByRole("region", { name: "Zuletzt von dir" });
  await expect(tail.locator("article")).toHaveCount(1);
  await expect(tail).toContainText(text);
  // Was nachgeladen war, bleibt stehen; „Mehr laden“ steht zwischen dem Geladenen und der eigenen Antwort.
  await expect(cards).toHaveCount(101);
  expect((await shownIds()).slice(0, 100)).toEqual(replyIds.slice(0, 100));
  await expect(more).toBeVisible();
  const ownId = ((await own.getAttribute("id")) ?? "").replace("beitrag-", "");
  expect(ownId).not.toBe("");

  // Erreicht die Liste die eigene Antwort, steht sie einmal da – an ihrer Stelle, am Ende.
  await more.click();
  await expect(cards).toHaveCount(121);
  expect(await shownIds()).toEqual([...replyIds, ownId]);
  await expect(tail).toHaveCount(0);
  await expect(more).toHaveCount(0);

  // Die eigene Antwort löschen: Sie verschwindet, alles Nachgeladene bleibt stehen.
  await page.locator(`#beitrag-${ownId} summary`).click();
  await page.locator(`#beitrag-${ownId}`).getByRole("button", { name: "Löschen" }).click();
  const confirm = page.getByRole("dialog", { name: "Die Antwort löschen?" });
  await confirm.getByRole("button", { name: "Löschen" }).click();
  await expect(confirm).toBeHidden();
  await expect(page.locator(`#beitrag-${ownId}`)).toHaveCount(0);
  await expect(title).toHaveText("Antworten 120");
  await expect(cards).toHaveCount(120);
  expect(await shownIds()).toEqual(replyIds);

  // Noch einmal antworten, jetzt am Ende der ganz geladenen Liste: die Antwort schließt unten an.
  const again = `Zweiter Anlauf ${Date.now()}: am Ende des Gesprächs.`;
  await answer(page, again);
  await expect(title).toHaveText("Antworten 121");
  await expect(cards).toHaveCount(121);
  expect((await shownIds()).slice(0, 120)).toEqual(replyIds);
  const againId = ((await cards.filter({ hasText: again }).getAttribute("id")) ?? "").replace("beitrag-", "");
  expect(againId).not.toBe("");

  // Neu geladen: wieder die erste Seite, die Zahl aller Antworten – und die eigene darunter.
  await reloadPage(page);
  await expect(title).toHaveText("Antworten 121");
  await expect(cards).toHaveCount(51);
  await expect(page.getByRole("region", { name: "Zuletzt von dir" })).toContainText(again);
  // Dorthin führt auch der Anker, mit dem der Composer nach dem Teilen zurückkommt
  // (ein Sprung innerhalb derselben Seite: nichts lädt neu, darum ohne `openPage`).
  await page.goto(`/t/${rootId}#beitrag-${againId}`);
  await expect(page.locator(`#beitrag-${againId}`)).toBeInViewport();

  // Die Adresse hinter „Mehr laden“ (ohne Skript, in neuem Tab): die Antworten ab dort, mit Weg zum Anfang.
  await openPage(page, secondPage);
  await expect(title).toHaveText("Antworten 121");
  await expect(page.locator("#antworten")).toContainText("Du bist weiter hinten im Gespräch.");
  await expect(cards.first()).toHaveAttribute("id", `beitrag-${replyIds[50]}`);
  expect((await shownIds()).slice(0, 50)).toEqual(replyIds.slice(50, 100));
  // „Zum Anfang“ ist ein Wort im Satz – und trotzdem eine Tippfläche von 44 px Höhe.
  const toStart = page.locator("#antworten").getByRole("link", { name: "Zum Anfang" });
  expect((await toStart.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await toStart.click();
  await expect(cards.first()).toHaveAttribute("id", `beitrag-${replyIds[0]}`);
  await expect(page.locator("#antworten")).not.toContainText("Du bist weiter hinten im Gespräch.");

  // Ein Cursor vor dem Anfang (ausgedachter Link): die erste Seite – ohne den Hinweis „weiter hinten“.
  await openPage(page, `/t/${rootId}?vor=0_aaaaaa`);
  await expect(cards.first()).toHaveAttribute("id", `beitrag-${replyIds[0]}`);
  await expect(page.locator("#antworten")).not.toContainText("Du bist weiter hinten im Gespräch.");

  // Gäste sehen dieselbe Zahl und dieselbe erste Seite, aber nichts „von dir“.
  await context.clearCookies();
  await openPage(page, `/t/${rootId}`);
  await expect(title).toHaveText("Antworten 121");
  await expect(cards).toHaveCount(50);
  await expect(page.getByRole("region", { name: "Zuletzt von dir" })).toHaveCount(0);
  expectNoProblems(problems);
});

test("zwei Konten im selben Gespräch: ist alles geladen, holt „Mehr laden“ die Antwort der anderen Person; im kurzen Gespräch bleibt nichts Gelöschtes stehen", async ({ page, context, browser, baseURL, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor }) => {
  test.slow();
  const problems = watchForProblems(page);
  await signInAs(context, uniqueName("mia"));
  // Die zweite Person in einem eigenen Browser.
  const otherContext = await browser.newContext({ baseURL, viewport, userAgent, isMobile, hasTouch, deviceScaleFactor });
  await signInAs(otherContext, uniqueName("otto"));
  const other = await otherContext.newPage();
  const otherProblems = watchForProblems(other);

  const title = page.locator("#antworten-titel");
  const cards = page.locator("#antworten article");
  const more = page.locator("#antworten").getByRole("link", { name: "Mehr laden" });
  const tail = page.getByRole("region", { name: "Zuletzt von dir" });
  const shownIds = () => cards.evaluateAll((list) => list.map((card) => card.id.replace("beitrag-", "")));
  const idOf = async (on: Page, text: string) => ((await on.locator("#antworten article").filter({ hasText: text }).getAttribute("id")) ?? "").replace("beitrag-", "");
  /** Löscht die eigene Antwort über das Menü „Mehr“. */
  const remove = async (on: Page, id: string) => {
    await on.locator(`#beitrag-${id} summary`).click();
    await on.locator(`#beitrag-${id}`).getByRole("button", { name: "Löschen" }).click();
    const confirm = on.getByRole("dialog", { name: "Die Antwort löschen?" });
    await confirm.getByRole("button", { name: "Löschen" }).click();
    await expect(confirm).toBeHidden();
    await expect(on.locator(`#beitrag-${id}`)).toHaveCount(0);
  };

  // Ein langes Gespräch: 60 Antworten, die erste Person lädt alle.
  const long = insertConversation({ author: uniqueName("fragt"), replier: uniqueName("viele"), replies: 60 });
  await openPage(page, `/t/${long.rootId}`);
  await more.click();
  await expect(cards).toHaveCount(60);
  await expect(more).toHaveCount(0);

  // Die zweite Person antwortet – die erste erfährt davon erst mit ihrer nächsten Anfrage.
  await openPage(other, `/t/${long.rootId}`);
  const fromOther = `Von nebenan ${Date.now()}: ich sehe das anders.`;
  await answer(other, fromOther);
  const otherId = await idOf(other, fromOther);

  // Die erste Person antwortet selbst: Die Zahl zählt beide neuen Antworten, die eigene steht da –
  // und „Mehr laden“ ist wieder da, denn die Liste endet vor der Antwort der anderen Person.
  const mine = `Und ich ${Date.now()}: dazu gleich noch etwas.`;
  await answer(page, mine);
  const mineId = await idOf(page, mine);
  await expect(title).toHaveText("Antworten 62");
  await expect(tail).toContainText(mine);
  expect((await shownIds()).slice(0, 60)).toEqual(long.replyIds);
  await expect(more).toBeVisible();
  await more.click();
  await expect(cards).toHaveCount(62);
  expect(await shownIds()).toEqual([...long.replyIds, otherId, mineId]);
  await expect(tail).toHaveCount(0);
  await expect(more).toHaveCount(0);

  // Die eigene Antwort löschen: Alles andere bleibt stehen, Zahl und Liste stimmen überein – nichts ist nachzuladen.
  await remove(page, mineId);
  await expect(title).toHaveText("Antworten 61");
  expect(await shownIds()).toEqual([...long.replyIds, otherId]);
  await expect(more).toHaveCount(0);

  // Ein kurzes Gespräch: Beide antworten, die zweite Person löscht ihre Antwort wieder.
  const short = insertConversation({ author: uniqueName("fragt"), replier: uniqueName("wenige"), replies: 10 });
  await openPage(page, `/t/${short.rootId}`);
  await openPage(other, `/t/${short.rootId}`);
  const shortOther = `Kurz von nebenan ${Date.now()}.`;
  await answer(other, shortOther);
  const shortOtherId = await idOf(other, shortOther);
  const shortMine = `Kurz von mir ${Date.now()}.`;
  await answer(page, shortMine);
  const shortMineId = await idOf(page, shortMine);
  expect(await shownIds()).toEqual([...short.replyIds, shortOtherId, shortMineId]);
  await remove(other, shortOtherId);
  // Löscht nun die erste Person ihre eigene, kommt die Liste frisch vom Server: Auch die Karte der anderen ist fort.
  await remove(page, shortMineId);
  await expect(title).toHaveText("Antworten 10");
  await expect(cards).toHaveCount(10);
  expect(await shownIds()).toEqual(short.replyIds);

  expectNoProblems(problems);
  expectNoProblems(otherProblems);
  await otherContext.close();
});

test("Knöpfe ohne Formular auf einer veralteten Seite: Resonanz, Folgen und Löschen sagen „Lade die Seite neu“, nicht „Prüf deine Verbindung“", async ({ page, context }) => {
  const problems = watchForProblems(page);
  const me = uniqueName("altseite");
  const { rootId, replyIds } = insertConversation({ author: uniqueName("gastgeber"), replier: me, replies: 1 });
  await signInAs(context, me);
  await openPage(page, `/t/${rootId}`);
  const STALE = "Thinkle wurde gerade aktualisiert. Lade die Seite neu und versuch es dann noch einmal.";
  const toasts = page.locator(".toast");

  // Die Seite ist älter als der Server (neue Version eingespielt): Kein zweiter Versuch hilft, nur Neuladen.
  const fresh = await makeActionsStale(page);
  const root = page.locator(`#beitrag-${rootId}`);
  await root.getByRole("button", { name: /Resonanz geben/ }).click();
  await expect(toasts.filter({ hasText: STALE })).toBeVisible();
  // … und der Umschalter springt zurück.
  await expect(root.getByRole("button", { name: /Resonanz geben/ })).toBeVisible();
  await expect(page.getByText(CONNECTION_FAILED)).toHaveCount(0);

  await root.getByRole("button", { name: /folgen$/i }).first().click();
  await expect(toasts.filter({ hasText: STALE }).first()).toBeVisible();

  const own = page.locator(`#beitrag-${replyIds[0]}`);
  await own.locator("summary").click();
  await own.getByRole("button", { name: "Löschen" }).click();
  const confirm = page.getByRole("dialog", { name: "Die Antwort löschen?" });
  await confirm.getByRole("button", { name: "Löschen" }).click();
  await expect(confirm.getByText(STALE)).toBeVisible();
  await expect(confirm.getByText(CONNECTION_FAILED)).toHaveCount(0);
  await fresh();

  // Mit der Seite von heute geht derselbe Klick durch.
  await confirm.getByRole("button", { name: "Löschen" }).click();
  await expect(toasts.filter({ hasText: "Die Antwort ist gelöscht." })).toBeVisible();
  expectNoProblems(withoutConnectionNoise(problems));
});

test("Antwortleiste im Funkloch, nach einer neuen Version und ohne Sitzung: der Text bleibt", async ({ page, context }) => {
  const problems = watchForProblems(page);
  const member = uniqueName("funkloch");
  await signInAs(context, member);
  await openPage(page, `/t/${thinkleId}`);
  const field = page.getByRole("textbox", { name: /als Text schreiben/ });
  const send = page.getByRole("button", { name: "Antwort teilen" });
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

  // Der Server antwortet, aber mit einem Fehler (hier wie die Fehlerseite eines Proxys, 502): Der Satz macht
  // nicht die Verbindung des Menschen verantwortlich, und der Text bleibt.
  const failing = async (route: Route) => {
    if (route.request().method() !== "POST" || !route.request().headers()["next-action"]) return route.continue();
    return route.fulfill({ status: 502, contentType: "text/html", body: "<h1>502 Bad Gateway</h1>" });
  };
  await page.route("**/*", failing);
  await send.click();
  await expect(message).toHaveText("Das hat bei uns gerade nicht geklappt. Dein Text bleibt hier stehen – versuch es gleich noch einmal.");
  await expect(field).toHaveValue(text);
  await page.unroute("**/*", failing);

  // Die Sitzung ist weg: der Hinweis spricht vom Antworten und führt zur Anmeldung.
  await context.clearCookies();
  await send.click();
  await expect(message).toContainText("Melde dich an, um zu antworten.");
  const login = message.getByRole("link", { name: "Anmelden" });
  await expect(login).toHaveAttribute("href", `/anmelden?weiter=${encodeURIComponent(`/t/${thinkleId}#antworten-feld`)}`);
  await expect(field).toHaveValue(text);
  // Der Link ist eine Tippfläche von 44 px, und auf ganzer Höhe trifft der Tipp ihn – nicht das Feld darunter.
  const loginBox = (await login.boundingBox())!;
  expect(loginBox.height).toBeGreaterThanOrEqual(44);
  for (const offset of [2, loginBox.height / 2, loginBox.height - 2]) {
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("a")?.textContent ?? null, { x: loginBox.x + loginBox.width / 2, y: loginBox.y + offset });
    expect(hit, `${Math.round(offset)} px unter der Oberkante`).toBe("Anmelden");
  }
  expect(await sidewaysOverflow(page)).toBe(0);
  await login.click();
  await expect(page).toHaveURL(/\/anmelden\?weiter=/);

  // Wieder angemeldet (hier per Cookie) und zurück im Gespräch: der Text ist mitgereist und geht jetzt durch.
  await signInAs(context, member);
  await openPage(page, `/t/${thinkleId}#antworten-feld`);
  await expect(page.getByRole("textbox", { name: /als Text schreiben/ })).toHaveValue(text);
  await page.getByRole("button", { name: "Antwort teilen" }).click();
  await expect(page.locator("#antworten article").filter({ hasText: text })).toBeVisible();
  await expect(page.getByRole("textbox", { name: /als Text schreiben/ })).toHaveValue("");
  // Die Antwort 502 hat der Test selbst gegeben; der Browser vermerkt sie in der Konsole.
  expectNoProblems(withoutConnectionNoise(problems).filter((problem) => !problem.includes("status of 502")));
});

test("KI-Agent: Rückfrage anfordern, Entwurf lesen, freigeben", async ({ page, context }) => {
  const problems = watchForProblems(page);
  const name = uniqueName("agent");
  await signInAs(context, name);
  await openPage(page, `/t/${thinkleId}`);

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
  await reloadPage(page);
  await expect(page.locator("#ki").getByRole("button", { name: "Freigeben" })).toBeVisible();

  // die Mitteilung dazu führt zum Entwurf
  await openPage(page, "/mitteilungen");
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
  await openPage(page, "/mitteilungen");
  await expect(page.getByRole("heading", { level: 1, name: "Mitteilungen" })).toBeVisible();
  await expect(page.getByText("wartet auf deine Freigabe")).toHaveCount(0);
  expectNoProblems(problems);
});
