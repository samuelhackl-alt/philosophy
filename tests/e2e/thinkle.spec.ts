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

/** Teilt auf /neu eine Audio-Thinkle aus einer gewählten Datei und liefert ihre Kennung. */
async function shareAudioFile(page: Page, caption: string, seconds: number): Promise<string> {
  await page.goto("/neu");
  // Erst wenn der Umschalter reagiert, ist die Seite bereit für die Dateiwahl.
  await page.getByRole("button", { name: "Audio", exact: true }).click();
  await expect(page.getByRole("button", { name: "Audio", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.locator(".mrec--audio input[type=file]").setInputFiles({ name: "ton.wav", mimeType: "audio/wav", buffer: wavTone(seconds) });
  await page.getByRole("textbox", { name: "Worum geht es?" }).fill(caption);
  await expect(page.getByText("Bereit zum Teilen")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Teilen" }).click();
  await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/);
  return new URL(page.url()).pathname.split("/").pop() ?? "";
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

  test("Video nur mit der Tastatur: der Fokus folgt jedem Schritt bis ins laufende Video", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("tastatur"));
    const caption = `Ohne Maus gefilmt ${uniqueName("k")}`;

    // Jeder Schritt ersetzt den gedrückten Knopf – der Fokus geht auf den, der an seine Stelle tritt.
    await page.goto("/neu?art=video");
    await page.getByRole("button", { name: "Kamera einschalten" }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "Aufnahme starten" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText("Aufnahme läuft", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Aufnahme stoppen" })).toBeFocused();
    await page.waitForTimeout(2000);
    await page.keyboard.press("Enter");

    // Die Aufnahme steht: der Fokus liegt auf ihrem Abspielknopf, nach dem Start auf dem Video.
    const preview = page.locator(".mrec__watch");
    await expect(preview.getByRole("button", { name: /^Video abspielen: dein Video/ })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(preview.locator("video")).toBeFocused();
    await expect.poll(() => preview.locator("video").evaluate((video: HTMLVideoElement) => video.paused)).toBe(false);
    await page.keyboard.press("Space");
    await expect.poll(() => preview.locator("video").evaluate((video: HTMLVideoElement) => video.paused)).toBe(true);

    await page.getByRole("textbox", { name: "Worum geht es?" }).fill(caption);
    await page.getByRole("button", { name: "Teilen" }).click();
    await page.waitForURL(/\/t\/[A-Za-z0-9_-]+$/, { timeout: 60_000 });

    // Im Beitrag: Enter startet, die Leertaste hält an – und rollt nicht die Seite.
    const video = page.locator("main video").first();
    await page.getByRole("button", { name: `Video abspielen: ${caption}` }).first().focus();
    await page.keyboard.press("Enter");
    await expect(video).toBeFocused();
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(false);
    const before = await page.evaluate(() => window.scrollY);
    await page.keyboard.press("Space");
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.paused)).toBe(true);
    expect(await page.evaluate(() => window.scrollY)).toBe(before);
    expectNoProblems(problems);
  });

  test("Eine zu lange Datei wird nicht erst hochgeladen – die Meldung nennt die Grenze", async ({ page, context }) => {
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("waehlerin"));
    const uploads: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().includes("/api/media")) uploads.push(request.url());
    });

    await page.goto("/neu");
    // Erst wenn der Umschalter reagiert, ist die Seite bereit für die Dateiwahl.
    await page.getByRole("button", { name: "Audio", exact: true }).click();
    await expect(page.getByRole("button", { name: "Audio", exact: true })).toHaveAttribute("aria-pressed", "true");
    const recorder = page.locator(".mrec--audio");

    // 3:20 – erlaubt sind 3 Minuten. Der Browser liest die Länge und lehnt sofort ab.
    await recorder.locator("input[type=file]").setInputFiles({ name: "vortrag.wav", mimeType: "audio/wav", buffer: wavTone(200) });
    await expect(recorder.getByRole("status")).toHaveText("Nicht hochgeladen");
    await expect(recorder.getByText(/Die Aufnahme ist 3:20 lang\. Erlaubt sind höchstens 3\sMinuten – wähle eine kürzere\./)).toBeVisible();
    // Eine gewählte Datei wurde nicht „aufgenommen“.
    await expect(recorder.getByRole("button", { name: "Neu aufnehmen" })).toHaveCount(0);
    await expect(recorder.getByText("Andere Datei wählen")).toBeVisible();
    expect(uploads).toEqual([]);

    // Eine kürzere Datei über „Andere Datei wählen“ geht hinaus und wird bereit.
    await recorder.locator("input[type=file]").setInputFiles({ name: "notiz.wav", mimeType: "audio/wav", buffer: wavTone(3) });
    await expect(recorder.getByRole("status")).toHaveText("Bereit zum Teilen", { timeout: 60_000 });
    expect(uploads).toHaveLength(1);
    expectNoProblems(problems);
  });

  test("Am Telefon: senkrecht über die Wellenform wischen rollt die Seite, waagrecht spult", async ({ page, context, hasTouch }) => {
    test.skip(!hasTouch, "braucht einen Bildschirm zum Berühren");
    const problems = watchForProblems(page);
    await signInAs(context, uniqueName("daumen"));
    const caption = `Ein Ton zum Wischen ${uniqueName("w")}`;

    await shareAudioFile(page, caption, 8);

    // Ein niedriger Bildschirm: die Seite lässt sich sicher rollen.
    await page.setViewportSize({ width: 393, height: 480 });
    const track = page.getByRole("slider", { name: "Position in der Aufnahme" }).first();
    await expect(track).toHaveAttribute("aria-valuemax", "8");
    await page.evaluate(() => window.scrollTo(0, 0));
    const box = await track.boundingBox();
    if (!box) throw new Error("Die Wellenform ist nicht zu sehen.");
    const touch = await context.newCDPSession(page);
    /** Ein echter Finger: aufsetzen, in Schritten bewegen, abheben. */
    const swipe = async (fromX: number, fromY: number, stepX: number, stepY: number) => {
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: fromX, y: fromY }] });
      for (let step = 1; step <= 10; step++) {
        await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: fromX + step * stepX, y: fromY + step * stepY }] });
        await page.waitForTimeout(16);
      }
      await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    const middle = Math.round(box.y + box.height / 2);

    // Der Daumen setzt auf der Wellenform an und rollt nach oben: die Seite folgt, die Stelle bleibt.
    await swipe(Math.round(box.x + box.width * 0.75), middle, 0, -10);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(40);
    await expect(track).toHaveAttribute("aria-valuenow", "0");

    // Waagrecht gezogen wird gespult – ohne dass die Seite rollt.
    await page.evaluate(() => window.scrollTo(0, 0));
    await swipe(Math.round(box.x + box.width * 0.2), middle, Math.round((box.width * 0.6) / 10), 0);
    await expect.poll(async () => Number(await track.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(5);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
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

  // Die eigenen Knöpfe brauchen ein Skript. Ohne bleibt der Player des Browsers: dieselbe Aufnahme, dieselbe Beschreibung.
  test("Ohne JavaScript spielt der Player des Browsers", async ({ page, context, browser, baseURL }) => {
    await signInAs(context, uniqueName("skriptlos"));
    const caption = `Ein Ton ohne Skript ${uniqueName("n")}`;
    const id = await shareAudioFile(page, caption, 3);

    const plain = await browser.newContext({ javaScriptEnabled: false, baseURL });
    try {
      const guest = await plain.newPage();
      await guest.goto(`/t/${id}`);
      const audio = guest.locator("main audio[controls]").first();
      await expect(audio).toBeVisible();
      await expect(audio).toHaveAttribute("aria-label", `Audio: ${caption}`);
      await expect(audio).toHaveAttribute("src", /^\/media\/[a-z0-9]+$/);
      // Was ohne Skript nichts täte, steht nicht im Weg.
      await expect(guest.getByRole("button", { name: /^Abspielen/ })).toBeHidden();
      // Die Aufnahme lässt sich wirklich laden.
      const source = await audio.getAttribute("src");
      expect((await plain.request.get(source ?? "")).status()).toBe(200);
    } finally {
      await plain.close();
    }
  });
});
