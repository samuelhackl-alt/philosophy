import { expect, test, type Page } from "@playwright/test";

import { signInAs, uniqueName, watchForProblems } from "./support";

/**
 * Eine Thinkle erstellen: als Text aus dem Blatt, als Audio und Video auf /neu, als Antwort –
 * und was Gäste stattdessen erleben. Mikrofon und Kamera sind im Test-Browser Attrappen
 * (playwright.config.ts).
 */

/** Vorab geladene Seiten anderer Bereiche zählen nicht. */
function expectNoProblems(problems: string[]): void {
  expect(problems.filter((problem) => !problem.includes("_rsc=") && !problem.includes("404"))).toEqual([]);
}

/** Das Bedienelement, das den Composer öffnet: am iPhone das „+“ der Tab-Leiste, am Mac „Neue Thinkle“ links. */
function createLink(page: Page) {
  return page.getByRole("navigation", { name: "Hauptnavigation" }).or(page.getByRole("banner")).getByRole("link", { name: "Neue Thinkle" }).first();
}

/** Teilt auf /neu eine Text-Thinkle und liefert ihre Kennung. */
async function shareText(page: Page, text: string): Promise<string> {
  await page.goto("/neu");
  await page.getByRole("textbox", { name: "Dein Gedanke" }).fill(text);
  await page.getByRole("button", { name: "Teilen" }).click();
  await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
  return new URL(page.url()).pathname.split("/").pop() ?? "";
}

/** Eine kurze WAV-Datei mit einem Ton – der Server wandelt sie um wie jede Aufnahme. */
function wavTone(seconds: number): Buffer {
  const rate = 16_000;
  const data = Buffer.alloc(rate * seconds * 2);
  for (let index = 0; index < rate * seconds; index++) data.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 220 * index) / rate) * 12_000), index * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

test.describe("Thinkle erstellen", () => {
  test("Text aus dem Blatt teilen und unter „Neu“ finden", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("texterin"));
    const text = `Ein Gedanke braucht Widerspruch, sonst bleibt er eine Meinung. ${uniqueName("t")}`;

    await page.goto("/");
    await createLink(page).click();
    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    await expect(sheet).toBeVisible();
    await expect(page).toHaveURL(/\/$/);

    const field = sheet.getByRole("textbox", { name: "Dein Gedanke" });
    await expect(field).toBeFocused();
    await field.fill(text);
    await sheet.getByRole("button", { name: "Teilen" }).click();

    await expect(sheet).toBeHidden();
    const toast = page.locator(".toast").filter({ hasText: "Geteilt" });
    await expect(toast).toBeVisible();
    await expect(toast.getByRole("link", { name: "Ansehen" })).toHaveAttribute("href", /^\/t\/[A-Za-z0-9_-]+$/);

    await page.goto("/?tab=neu&ansicht=strom");
    await expect(page.locator("article").filter({ hasText: text }).first()).toBeVisible();
    expectNoProblems(problems);
  });

  test("Blatt: Schließen fragt nach, Geschriebenes bleibt für später", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("zoegernd"));
    await page.goto("/");

    const opener = createLink(page);
    await opener.click();
    const sheet = page.getByRole("dialog", { name: "Thinkle erstellen" });
    const field = sheet.getByRole("textbox", { name: "Dein Gedanke" });
    await field.fill("Noch nicht fertig gedacht");

    // Escape schließt nicht einfach: erst die Rückfrage.
    await page.keyboard.press("Escape");
    const question = page.getByRole("dialog", { name: "Verwerfen?" });
    await expect(question).toBeVisible();
    await question.getByRole("button", { name: "Später weiterschreiben" }).click();
    await expect(sheet).toBeHidden();
    await expect(opener).toBeFocused();

    // Wieder geöffnet, steht der Text noch da.
    await opener.click();
    await expect(field).toHaveValue("Noch nicht fertig gedacht");

    // Verwerfen leert den Composer.
    await sheet.getByRole("button", { name: "Schließen" }).click();
    await question.getByRole("button", { name: "Verwerfen" }).click();
    await expect(sheet).toBeHidden();
    await opener.click();
    await expect(field).toHaveValue("");

    // Leer schließt er ohne Rückfrage.
    await page.keyboard.press("Escape");
    await expect(sheet).toBeHidden();
    await expect(question).toBeHidden();
    expectNoProblems(problems);
  });

  test("Audio auf /neu aufnehmen und teilen", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("sprecherin"));
    const caption = `Warum Zweifel eine Tugend ist ${uniqueName("a")}`;

    await page.goto("/neu?art=audio");
    await expect(page.getByRole("button", { name: "Audio", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Aufnahme starten" }).click();
    await expect(page.getByText("Aufnahme läuft", { exact: true })).toBeVisible();
    await page.waitForTimeout(2000);
    await page.getByRole("button", { name: "Aufnahme stoppen" }).click();

    await page.getByRole("textbox", { name: "Worum geht es?" }).fill(caption);
    await expect(page.getByText("Bereit zum Teilen")).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: "Teilen" }).click();

    await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
    await expect(page.getByText(caption).first()).toBeVisible();
    await expect(page.locator("main audio, main [class*='aplayer'], main .player").first()).toBeAttached();
    expectNoProblems(problems);
  });

  test("Video auf /neu aufnehmen und teilen – nicht ohne Beschreibung", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("filmerin"));
    const caption = `Ein Blick auf den Schreibtisch ${uniqueName("v")}`;

    await page.goto("/neu?art=video");
    await page.getByRole("button", { name: "Kamera einschalten" }).click();
    await page.getByRole("button", { name: "Aufnahme starten" }).click();
    await expect(page.getByText("Aufnahme läuft", { exact: true })).toBeVisible();
    await page.waitForTimeout(2000);
    await page.getByRole("button", { name: "Aufnahme stoppen" }).click();

    // Ohne Beschreibung geht es nicht: die Meldung sagt, was fehlt.
    const captionField = page.getByRole("textbox", { name: "Worum geht es?" });
    await expect(captionField).toBeVisible();
    await page.getByRole("button", { name: "Teilen" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "worum es geht" })).toBeVisible();
    await expect(captionField).toBeFocused();

    // Mit Beschreibung: gleich teilen – ist die Aufnahme noch nicht bereit, wartet der Knopf auf sie.
    await captionField.fill(caption);
    await page.getByRole("button", { name: "Teilen" }).click();

    await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/, { timeout: 60_000 });
    await expect(page.getByText(caption).first()).toBeVisible();
    await expect(page.locator("main video").first()).toBeAttached();
    expectNoProblems(problems);
  });

  test("Antworten über /neu?antwort=", async ({ page, context }) => {
    const problems = watchForProblems(page);
    const author = uniqueName("fragende");
    await signInAs(context, author);
    const thought = `Ist Langeweile der Anfang jedes Gedankens? ${uniqueName("q")}`;
    const parentId = await shareText(page, thought);

    await signInAs(context, uniqueName("antwortend"));
    const answer = `Eher der Anfang jeder Ausrede. ${uniqueName("r")}`;
    await page.goto(`/neu?antwort=${parentId}`);
    await expect(page.getByText(`Antwort an ${author}`)).toBeVisible();
    await expect(page.locator(".re__quote")).toContainText("Ist Langeweile der Anfang");
    // Antworten übernehmen die Themen des Gesprächs: keine Themenwahl.
    await expect(page.getByRole("group", { name: /Themen wählen/ })).toHaveCount(0);

    await page.getByRole("textbox", { name: "Deine Antwort" }).fill(answer);
    await page.getByRole("button", { name: "Antwort teilen" }).click();

    await page.waitForURL(new RegExp(`/t/${parentId}#beitrag-[A-Za-z0-9_-]+$`));
    await expect(page.getByText(answer).first()).toBeVisible();

    // Eine Kennung, die es nicht gibt, wird übergangen: es bleibt eine eigene Thinkle.
    await page.goto("/neu?antwort=gibtesnicht123");
    await expect(page.getByRole("textbox", { name: "Dein Gedanke" })).toBeVisible();
    await expect(page.getByText("nicht mehr verfügbar")).toBeVisible();
    expectNoProblems(problems);
  });

  test("Unsichtbare Zeichen sind kein Gedanke – ein Emoji schon", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("leer"));
    await page.goto("/neu");
    const field = page.getByRole("textbox", { name: "Dein Gedanke" });
    const share = page.getByRole("button", { name: "Teilen" });

    // Hangul-Füllzeichen, breitenloses Leerzeichen, Richtungszeichen: nichts davon ist zu sehen.
    await field.fill("\u3164\u3164 \u200b\u202e");
    await expect(share).toHaveAttribute("aria-disabled", "true");
    // Der Knopf ist matt; wer mit Strg + Eingabe trotzdem teilt, erfährt, was fehlt.
    await field.press("Control+Enter");
    await expect(page.getByText("Schreib zuerst einen Gedanken – eine leere Thinkle lässt sich nicht teilen.")).toBeVisible();
    await expect(page).toHaveURL(/\/neu$/);

    await field.fill("\u{1F914}");
    await expect(share).not.toHaveAttribute("aria-disabled", "true");
    await share.click();
    await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
    await expect(page.locator("main")).toContainText("\u{1F914}");
    expectNoProblems(problems);
  });

  test("Gäste: „+“ führt zur Anmeldung und danach zurück zum Composer", async ({ page }) => {
    const problems = watchForProblems(page);
    await page.goto("/");
    await createLink(page).click();
    await page.waitForURL(/\/anmelden\?weiter=%2Fneu$/);
    await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Thinkle erstellen" })).toHaveCount(0);
    expectNoProblems(problems);
  });
});

test.describe("Aufnahmen abspielen", () => {
  // Safari fragt Aufnahmen in Bereichen ab und braucht dazu die Länge jeder Antwort. Next.js
  // entfernt `Content-Length` aus den Antworten von Route Handlern – der Server setzt ihn wieder ein.
  test("Eine Aufnahme geht mit ihrer Länge hinaus – ganz, in Bereichen und bei HEAD", async ({ context, baseURL }) => {
    await signInAs(context, uniqueName("hoererin"));
    const wav = wavTone(3);
    const uploaded = await context.request.post("/api/media?kind=audio", {
      data: wav,
      headers: { Origin: new URL(baseURL ?? "http://127.0.0.1").origin, "Content-Type": "application/octet-stream", "X-Upload-Length": String(wav.length) },
    });
    expect(uploaded.status()).toBe(201);
    const { id } = (await uploaded.json()) as { id: string };
    await expect
      .poll(async () => ((await (await context.request.get(`/api/media/${id}`)).json()) as { status: string }).status, { timeout: 60_000 })
      .toBe("ready");

    const whole = await context.request.get(`/media/${id}`);
    expect(whole.status()).toBe(200);
    const bytes = await whole.body();
    const size = bytes.length;
    expect(size).toBeGreaterThan(2000);
    expect(whole.headers()["content-length"]).toBe(String(size));
    expect(whole.headers()["transfer-encoding"]).toBeUndefined();
    expect(whole.headers()["x-media-length"]).toBeUndefined();
    expect(whole.headers()["accept-ranges"]).toBe("bytes");

    const ranges: Array<{ range: string; start: number; end: number }> = [
      { range: "bytes=0-1", start: 0, end: 1 },
      { range: "bytes=1000-1499", start: 1000, end: 1499 },
      { range: "bytes=-300", start: size - 300, end: size - 1 },
      { range: "bytes=0-", start: 0, end: size - 1 },
    ];
    for (const { range, start, end } of ranges) {
      const part = await context.request.get(`/media/${id}`, { headers: { Range: range } });
      expect(part.status(), range).toBe(206);
      expect(part.headers()["content-range"], range).toBe(`bytes ${start}-${end}/${size}`);
      // Die Länge des Bereichs, nicht die der Datei – und genau so viele Bytes kommen an.
      expect(part.headers()["content-length"], range).toBe(String(end - start + 1));
      expect(part.headers()["transfer-encoding"], range).toBeUndefined();
      expect((await part.body()).equals(bytes.subarray(start, end + 1)), range).toBe(true);
    }

    const head = await context.request.head(`/media/${id}`);
    expect(head.status()).toBe(200);
    expect(head.headers()["content-length"]).toBe(String(size));
    expect(head.headers()["transfer-encoding"]).toBeUndefined();
    const headPart = await context.request.head(`/media/${id}`, { headers: { Range: "bytes=10-19" } });
    expect(headPart.status()).toBe(206);
    expect(headPart.headers()["content-length"]).toBe("10");
  });
});
