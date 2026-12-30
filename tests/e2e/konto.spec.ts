import { expect, test, type Page } from "@playwright/test";

import { CONNECTION_FAILED, accountMenu, insertLongWords, mailLink, openPage, reloadPage, sidewaysOverflow, signInAs, slowActions, uniqueName, watchForProblems, withoutConnectionNoise } from "./support";

/**
 * Die Kontoseiten von Anfang bis Ende: Konto erstellen, Themen wählen, abmelden, anmelden,
 * Passwort zurücksetzen, Profil ändern, Konto löschen – und die Geräteliste der Einstellungen.
 */

/** Eigene Geräte-Kennung je Test, damit die Grenzen für Versuche (je Gerät) Tests nicht aneinander koppeln. */
function randomAddress(): string {
  const part = () => 1 + Math.floor(Math.random() * 250);
  return `10.${part()}.${part()}.${part()}`;
}

/** Fehler der Konsole ohne das, was von noch nicht gebauten Seiten kommt (Vorabladen von Links). */
function relevant(problems: string[]): string[] {
  return problems.filter((problem) => !problem.includes("404") && !problem.includes("_rsc"));
}

async function signOut(page: Page): Promise<void> {
  await openPage(page, "/");
  await accountMenu(page).click();
  await page.getByRole("button", { name: "Abmelden" }).click();
  await expect(page.getByRole("link", { name: "Anmelden" }).first()).toBeVisible();
}

test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({ "x-forwarded-for": randomAddress() });
});

test("Konto erstellen, Themen wählen, anmelden, Passwort zurücksetzen, Profil ändern, Konto löschen", async ({ page }) => {
  const problems = watchForProblems(page);
  const username = uniqueName("konto");
  const email = `${username}@example.org`;
  const firstPassword = "ein-ruhiger-gedanke-17";
  const secondPassword = "zweiter-anlauf-im-nebel-23";

  // Was die Seite über die Anwesenheit meldet: als Gast ein flüchtiger Zufallswert je Herzschlag …
  const pulses: Array<{ guest?: string; leave?: boolean }> = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/pulse") pulses.push(JSON.parse(request.postData() || "{}"));
  });

  // Konto erstellen: Fehler stehen an den Feldern, die Eingaben bleiben erhalten.
  await openPage(page, "/registrieren");
  const guestValue = pulses[0]?.guest;
  expect(guestValue).toMatch(/^[a-z0-9]{24}$/);
  await expect(page.getByRole("heading", { level: 1, name: "Konto erstellen" })).toBeVisible();
  await page.getByLabel("Anzeigename").fill("Karla Probe");
  // Der Benutzername wird aus dem Anzeigenamen vorgeschlagen …
  await expect(page.getByLabel("Benutzername")).toHaveValue(/^karla_probe/);
  // … bis man ihn selbst ändert; dann wird geprüft, ob er frei ist.
  await page.getByLabel("Benutzername").fill(username);
  await expect(page.locator("#register-username-status")).toHaveText("Dieser Benutzername ist frei.");
  await page.getByLabel("E-Mail-Adresse").fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill("kurz");
  await page.getByRole("button", { name: "Konto erstellen" }).click();
  await expect(page.getByText("Mindestens 10 Zeichen.", { exact: true })).toBeVisible();
  await expect(page.getByText("Bitte stimme den Richtlinien und der Datenschutzerklärung zu.")).toBeVisible();
  // Die Fehler werden angesagt, und das erste falsche Feld hat den Fokus (am Telefon liegt es sonst unter der Tastatur).
  await expect(page.getByRole("alert").filter({ hasText: "2 Angaben stimmen noch nicht. Die Hinweise stehen bei den Feldern." })).toBeVisible();
  await expect(page.getByLabel("Passwort", { exact: true })).toBeFocused();
  await expect(page.getByLabel("Passwort", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Anzeigename")).toHaveValue("Karla Probe");
  await expect(page.getByLabel("Benutzername")).toHaveValue(username);
  await expect(page.getByLabel("E-Mail-Adresse")).toHaveValue(email);
  await expect(page.getByLabel("Passwort", { exact: true })).toHaveValue("");

  await page.getByLabel("Passwort", { exact: true }).fill(firstPassword);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Konto erstellen" }).click();

  // Willkommen: Themen als Blasen wählen, dann in den Denkraum.
  await expect(page).toHaveURL(/\/willkommen$/);
  await expect(page.getByRole("heading", { level: 1, name: "Willkommen, Karla" })).toBeVisible();
  // … und sobald aus dem Gast ein Mitglied geworden ist (die Seite hat dabei nicht neu geladen), verabschiedet
  // sie genau diesen Wert: Sonst zählte „n online“ denselben Menschen 75 Sekunden lang doppelt. Danach meldet
  // sich die Seite ohne Gastwert – es zählt das Konto.
  await expect.poll(() => pulses.filter((pulse) => pulse.leave)).toEqual([{ guest: guestValue, leave: true }]);
  await expect.poll(() => pulses.at(-1)).toEqual({});
  expect(pulses.slice(pulses.findIndex((pulse) => pulse.leave) + 1).some((pulse) => pulse.guest)).toBe(false);
  await expect(page.getByText("Wir haben dir eine E-Mail mit einem Bestätigungslink geschickt.")).toBeVisible();
  const bubbles = page.getByRole("group", { name: "Themen, denen du folgst" }).getByRole("button");
  await bubbles.nth(0).click();
  await bubbles.nth(2).click();
  await expect(bubbles.nth(0)).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Auswahl speichern" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("summary[aria-label='Konto von Karla Probe']").first()).toBeAttached();

  // Die Auswahl ist gemerkt.
  await openPage(page, "/willkommen");
  await expect(page.getByRole("group", { name: "Themen, denen du folgst" }).locator("button[aria-pressed='true']")).toHaveCount(2);

  // Abmelden, dann mit falschem Passwort: eine Meldung, die nichts über das Konto verrät.
  await signOut(page);
  await openPage(page, "/anmelden?weiter=%2Feinstellungen");
  await page.getByLabel("E-Mail-Adresse oder Benutzername").fill(username);
  await page.getByLabel("Passwort", { exact: true }).fill("ganz-sicher-falsch-99");
  await page.getByRole("button", { name: "Anmelden" }).click();
  const generic = "Die Zugangsdaten stimmen nicht. Bitte prüf E-Mail-Adresse oder Benutzername und Passwort.";
  await expect(page.getByRole("alert").filter({ hasText: generic })).toBeVisible();
  await expect(page.getByLabel("Passwort", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("E-Mail-Adresse oder Benutzername")).toHaveValue(username);
  // Dieselbe Meldung für ein Konto, das es nicht gibt.
  const nobody = `${uniqueName("niemand")}@example.org`;
  await page.getByLabel("E-Mail-Adresse oder Benutzername").fill(nobody);
  await page.getByLabel("Passwort", { exact: true }).fill("ganz-sicher-falsch-99");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByLabel("Passwort", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("E-Mail-Adresse oder Benutzername")).toHaveValue(nobody);
  await expect(page.getByRole("alert").filter({ hasText: generic })).toBeVisible();

  // Im Funkloch: keine Fehlerseite, eine ruhige Meldung – und nichts muss neu getippt werden.
  await page.getByLabel("E-Mail-Adresse oder Benutzername").fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(firstPassword);
  // Bis hierher war die Konsole sauber. Nur was der Browser im Funkloch selbst meldet, zählt gleich nicht mit.
  expect(relevant(problems)).toEqual([]);
  await page.context().setOffline(true);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("alert").filter({ hasText: CONNECTION_FAILED })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Anmelden" })).toBeVisible();
  await expect(page.getByLabel("E-Mail-Adresse oder Benutzername")).toHaveValue(email);
  await expect(page.getByLabel("Passwort", { exact: true })).toHaveValue(firstPassword);
  await page.context().setOffline(false);
  // Der Filter gilt nur für diesen Abschnitt: Ein gescheiterter Abruf an anderer Stelle des Tests fiele sonst nicht auf.
  expect(withoutConnectionNoise(relevant(problems))).toEqual([]);
  problems.length = 0;

  // Mit dem richtigen Passwort geht es weiter zum Ziel aus „weiter“.
  const loginGuest = pulses.filter((pulse) => pulse.guest && !pulse.leave).at(-1)?.guest;
  expect(loginGuest).toMatch(/^[a-z0-9]{24}$/);
  expect(loginGuest).not.toBe(guestValue);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page).toHaveURL(/\/einstellungen$/);
  await expect(page.getByRole("heading", { level: 1, name: "Einstellungen" })).toBeVisible();
  // Anmelden ohne Neuladen: Die Seite verabschiedet den Gastwert, mit dem sie auf /anmelden mitgezählt wurde –
  // sonst stünde derselbe Mensch bis zu 75 Sekunden lang zweimal in „n online“ – und meldet sich danach ohne ihn.
  await expect.poll(() => pulses.filter((pulse) => pulse.leave).at(-1)).toEqual({ guest: loginGuest, leave: true });
  await expect.poll(() => pulses.at(-1)).toEqual({});
  expect(pulses.slice(pulses.findLastIndex((pulse) => pulse.leave) + 1).some((pulse) => pulse.guest)).toBe(false);

  // Passwort vergessen: dem Entwicklungslink folgen, neues Passwort festlegen, angemeldet.
  await signOut(page);
  await openPage(page, "/passwort-vergessen");
  await page.getByLabel("E-Mail-Adresse").fill(email);
  await page.getByRole("button", { name: "Link schicken" }).click();
  await expect(page.getByText("Wenn es zu dieser Adresse ein Konto gibt, ist eine E-Mail mit einem Link unterwegs.")).toBeVisible();
  const resetLink = await mailLink(page, { to: email, contains: "/passwort-zuruecksetzen/" });
  await openPage(page, resetLink);
  await page.getByLabel("Neues Passwort", { exact: true }).fill(secondPassword);
  await page.getByRole("button", { name: "Passwort speichern und anmelden" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator("summary[aria-label='Konto von Karla Probe']").first()).toBeAttached();

  // Der Link gilt nur einmal: beim zweiten Versuch führt der Weg zu einem neuen.
  await signOut(page);
  await openPage(page, resetLink);
  await page.getByLabel("Neues Passwort", { exact: true }).fill("noch-ein-anderes-wort-31");
  await page.getByRole("button", { name: "Passwort speichern und anmelden" }).click();
  await expect(page.getByText("Dieser Link ist abgelaufen oder wurde schon benutzt.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Neuen Link anfordern" })).toBeVisible();

  // Mit dem neuen Passwort anmelden; Anzeigename in den Einstellungen ändern und sehen.
  await openPage(page, "/anmelden");
  await page.getByLabel("E-Mail-Adresse oder Benutzername").fill(username);
  await page.getByLabel("Passwort", { exact: true }).fill(secondPassword);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page).toHaveURL(/\/$/);
  await openPage(page, "/einstellungen");
  await page.getByLabel("Anzeigename").fill("Karla Neuname");
  await page.getByLabel("Kurzzeile").fill("Denkt gern in Fußnoten.");
  // Solange die Anfrage läuft, zeigt der Knopf das an und nimmt keinen zweiten Klick.
  const unslow = await slowActions(page, 1_200);
  await page.getByRole("button", { name: "Profil speichern" }).click();
  await expect(page.getByRole("button", { name: "Profil speichern" })).toHaveAttribute("aria-busy", "true");
  await expect(page.getByText("Dein Profil ist gespeichert.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Profil speichern" })).not.toHaveAttribute("aria-busy", "true");
  await unslow();
  await expect(page.locator("summary[aria-label='Konto von Karla Neuname']").first()).toBeAttached();
  await reloadPage(page);
  await expect(page.getByLabel("Anzeigename")).toHaveValue("Karla Neuname");
  await expect(page.getByLabel("Kurzzeile")).toHaveValue("Denkt gern in Fußnoten.");

  // Konto löschen: falsches Passwort bleibt im Dialog, das richtige löscht endgültig.
  await page.getByRole("button", { name: "Konto löschen …" }).click();
  const dialog = page.getByRole("dialog", { name: "Konto endgültig löschen?" });
  await dialog.getByLabel("Passwort", { exact: true }).fill("ganz-sicher-falsch-99");
  await dialog.getByRole("button", { name: "Konto endgültig löschen" }).click();
  await expect(dialog.getByText("Das Passwort stimmt nicht.")).toBeVisible();
  await dialog.getByLabel("Passwort", { exact: true }).fill(secondPassword);
  await dialog.getByRole("button", { name: "Konto endgültig löschen" }).click();
  await expect(page).toHaveURL(/\/\?konto=geloescht$/);

  // Das Konto gibt es nicht mehr.
  await openPage(page, "/anmelden");
  await page.getByLabel("E-Mail-Adresse oder Benutzername").fill(username);
  await page.getByLabel("Passwort", { exact: true }).fill(secondPassword);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page.getByRole("alert").filter({ hasText: generic })).toBeVisible();

  expect(relevant(problems)).toEqual([]);
});

test.describe("ohne JavaScript", () => {
  // „Weniger Bewegung“ nur des Werkzeugs wegen: Ohne Skripte bleibt die Prüfung „das Element steht still“ des
  // Test-Browsers hängen, sobald die Seite einmal weich gerollt ist (Fokus auf ein Feld unter dem Bildschirmrand
  // am Telefon). Mit dieser Einstellung rollt die Seite sofort (motion.css); am Formular ändert das nichts.
  test.use({ javaScriptEnabled: false, contextOptions: { reducedMotion: "reduce" } });

  test("Konto erstellen behält nach einem Fehler die Namen; Anmelden führt zum Ziel", async ({ page, context }) => {
    const username = uniqueName("ohnejs");
    const email = `${username}@example.org`;
    const password = "ein-stiller-gedanke-42";

    // Ein Fehler: die Seite kommt vom Server zurück – mit den Namen, die schon dastanden.
    await page.goto("/registrieren");
    await page.getByLabel("Anzeigename").fill("Ole Ohneskript");
    await page.getByLabel("Benutzername").fill(username);
    await page.getByLabel("E-Mail-Adresse").fill(email);
    await page.getByLabel("Passwort", { exact: true }).fill("kurz");
    await page.getByRole("button", { name: "Konto erstellen" }).click();
    await expect(page.getByText("Mindestens 10 Zeichen.", { exact: true })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "2 Angaben stimmen noch nicht. Die Hinweise stehen bei den Feldern." })).toBeVisible();
    await expect(page.getByLabel("Anzeigename")).toHaveValue("Ole Ohneskript");
    await expect(page.getByLabel("Benutzername")).toHaveValue(username);
    await expect(page.getByLabel("E-Mail-Adresse")).toHaveValue(email);
    await expect(page.getByLabel("Passwort", { exact: true })).toHaveValue("");

    // Mit gültigen Angaben entsteht das Konto, und der Weg führt weiter.
    await page.getByLabel("Passwort", { exact: true }).fill(password);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Konto erstellen" }).click();
    await expect(page).toHaveURL(/\/willkommen$/);
    await expect(page.getByRole("heading", { level: 1, name: "Willkommen, Ole" })).toBeVisible();

    // Anmelden ohne Skript: falsches Passwort bleibt auf der Seite, das richtige führt zum Ziel aus „weiter“.
    await context.clearCookies();
    await page.goto("/anmelden?weiter=%2Fthemen");
    await page.getByLabel("E-Mail-Adresse oder Benutzername").fill(username);
    await page.getByLabel("Passwort", { exact: true }).fill("ganz-sicher-falsch-99");
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Die Zugangsdaten stimmen nicht." })).toBeVisible();
    await expect(page.getByLabel("E-Mail-Adresse oder Benutzername")).toHaveValue(username);
    await page.getByLabel("Passwort", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Anmelden" }).click();
    await expect(page).toHaveURL(/\/themen$/);
    await expect(page.locator("summary[aria-label='Konto von Ole Ohneskript']").first()).toBeAttached();
  });

  test("Konto erstellen: das Häkchen der Zustimmung bleibt nach einem Fehler gesetzt", async ({ page }) => {
    const username = uniqueName("hakenohne");
    await page.goto("/registrieren");
    await page.getByLabel("Anzeigename").fill("Hanna Haken");
    await page.getByLabel("Benutzername").fill(username);
    await page.getByLabel("E-Mail-Adresse").fill(`${username}@firma`);
    await page.getByLabel("Passwort", { exact: true }).fill("ein-stiller-gedanke-42");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Konto erstellen" }).click();
    await expect(page.getByText("Das sieht nicht nach einer E-Mail-Adresse aus.")).toBeVisible();
    await expect(page.getByRole("checkbox")).toBeChecked();
    // Nur das Beanstandete beheben (und das Passwort, das nie zurückkommt): dann entsteht das Konto.
    await page.getByLabel("E-Mail-Adresse").fill(`${username}@example.org`);
    await page.getByLabel("Passwort", { exact: true }).fill("ein-stiller-gedanke-42");
    await page.getByRole("button", { name: "Konto erstellen" }).click();
    await expect(page).toHaveURL(/\/willkommen$/);
  });
});

test("Was getippt und angekreuzt ist, bleibt nach einer Ablehnung des Servers: Häkchen bei „Konto erstellen“, Profil nach beendeter Sitzung", async ({ page, context }) => {
  const problems = watchForProblems(page);
  const username = uniqueName("haken");

  // Konto erstellen: Der Server beanstandet nur die E-Mail-Adresse. Das Häkchen bleibt gesetzt – auch nachdem
  // es einmal wieder herausgenommen und neu gesetzt wurde, und ein herausgenommenes bleibt herausgenommen.
  await openPage(page, "/registrieren");
  await page.getByLabel("Anzeigename").fill("Hanna Haken");
  await page.getByLabel("Benutzername").fill(username);
  await expect(page.locator("#register-username-status")).toHaveText("Dieser Benutzername ist frei.");
  await page.getByLabel("E-Mail-Adresse").fill(`${username}@firma`);
  await page.getByLabel("Passwort", { exact: true }).fill("ein-ruhiger-gedanke-17");
  const consent = page.getByRole("checkbox");
  await consent.check();
  await page.getByRole("button", { name: "Konto erstellen" }).click();
  await expect(page.getByText("Das sieht nicht nach einer E-Mail-Adresse aus.")).toBeVisible();
  await expect(consent).toBeChecked();
  await consent.uncheck();
  await page.getByLabel("Passwort", { exact: true }).fill("ein-ruhiger-gedanke-17");
  await page.getByRole("button", { name: "Konto erstellen" }).click();
  await expect(page.getByText("Bitte stimme den Richtlinien und der Datenschutzerklärung zu.")).toBeVisible();
  await expect(consent).not.toBeChecked();
  // Jetzt nur noch beheben, was beanstandet ist.
  await consent.check();
  await page.getByLabel("Passwort", { exact: true }).fill("ein-ruhiger-gedanke-17");
  await page.getByRole("button", { name: "Konto erstellen" }).click();
  await expect(page.getByText("Das sieht nicht nach einer E-Mail-Adresse aus.")).toBeVisible();
  await expect(consent).toBeChecked();
  await page.getByLabel("E-Mail-Adresse").fill(`${username}@example.org`);
  await page.getByLabel("Passwort", { exact: true }).fill("ein-ruhiger-gedanke-17");
  await page.getByRole("button", { name: "Konto erstellen" }).click();
  await expect(page).toHaveURL(/\/willkommen$/);

  // Profil: Die Sitzung endet, während jemand schreibt (woanders abgemeldet, abgelaufen). „Profil speichern“
  // sagt das – und alle vier Felder zeigen weiter, was getippt wurde, nicht den Stand von vorher.
  await openPage(page, "/einstellungen");
  await page.getByLabel("Anzeigename").fill("Hanna H. Haken");
  await page.getByLabel(/^Kurzzeile/).fill("Eine neue Kurzzeile");
  await page.getByLabel(/^Biografie/).fill("Eine lange Biografie, gerade mühsam getippt.");
  await page.getByLabel(/^Website/).fill("https://beispiel.org/hanna");
  await context.clearCookies();
  await page.getByRole("button", { name: "Profil speichern" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Deine Sitzung ist abgelaufen. Bitte melde dich neu an." })).toBeVisible();
  await expect(page.getByLabel("Anzeigename")).toHaveValue("Hanna H. Haken");
  await expect(page.getByLabel(/^Kurzzeile/)).toHaveValue("Eine neue Kurzzeile");
  await expect(page.getByLabel(/^Biografie/)).toHaveValue("Eine lange Biografie, gerade mühsam getippt.");
  await expect(page.getByLabel(/^Website/)).toHaveValue("https://beispiel.org/hanna");

  expect(relevant(problems)).toEqual([]);
});

test("Einstellungen: Profilbild, Passwort anzeigen, Geräte abmelden, Bestätigungslink", async ({ page, context, browser }) => {
  const problems = watchForProblems(page);
  const username = uniqueName("geraet");

  // Gäste landen bei der Anmeldung und kommen danach zurück.
  await openPage(page, "/einstellungen");
  await expect(page).toHaveURL(/\/anmelden\?weiter=%2Feinstellungen$/);

  await signInAs(context, username);

  // Wer angemeldet ist, wird von der Anmeldung weitergeschickt.
  await openPage(page, "/anmelden?weiter=%2Feinstellungen");
  await expect(page).toHaveURL(/\/einstellungen$/);

  // Die Abschnitte sind über die kleine Navigation erreichbar.
  const nav = page.getByRole("navigation", { name: "Abschnitte der Einstellungen" });
  for (const name of ["Profil", "Konto", "Darstellung", "Themen", "Sicherheit", "Konto löschen"]) {
    await expect(nav.getByRole("link", { name, exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
  }

  // Profilbild: wird im Browser auf 256 px zugeschnitten und hochgeladen, lässt sich wieder entfernen.
  const png = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 900;
    canvas.height = 600;
    const context2d = canvas.getContext("2d");
    if (!context2d) throw new Error("keine Zeichenfläche");
    context2d.fillStyle = "#2b45d4";
    context2d.fillRect(0, 0, 900, 600);
    return canvas.toDataURL("image/png").split(",")[1] ?? "";
  });
  await page.getByTestId("avatar-file").setInputFiles({ name: "bild.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await expect(page.getByText("Dein Profilbild ist gespeichert.")).toBeVisible();
  const picture = page.locator(".avataredit img");
  await expect(picture).toBeVisible();
  const size = await picture.evaluate(async (image: HTMLImageElement) => {
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  });
  expect(size).toEqual([256, 256]);
  await page.getByRole("button", { name: "Bild entfernen" }).click();
  await expect(page.getByText("Dein Profilbild ist entfernt.")).toBeVisible();
  await expect(page.locator(".avataredit img")).toHaveCount(0);

  // Passwort anzeigen und wieder verbergen.
  const current = page.getByLabel("Aktuelles Passwort", { exact: true });
  await current.fill("sichtbar-oder-nicht");
  await expect(current).toHaveAttribute("type", "password");
  const toggle = page.locator(".pwfield", { has: current }).getByRole("button", { name: "Passwort anzeigen" });
  await toggle.click();
  await expect(current).toHaveAttribute("type", "text");
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await toggle.click();
  await expect(current).toHaveAttribute("type", "password");
  await expect(current).toHaveValue("sichtbar-oder-nicht");

  // Geräte: das eigene ist markiert, das andere lässt sich abmelden.
  // Ein zweites Gerät meldet sich an (dafür braucht das Konto ein bekanntes Passwort).
  const password = "ein-ruhiger-gedanke-17";
  const other = await browser.newContext({
    baseURL: new URL(page.url()).origin,
    userAgent: "Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1",
    extraHTTPHeaders: { "x-forwarded-for": randomAddress() },
  });
  const otherPage = await other.newPage();
  await openPage(otherPage, "/registrieren");
  const second = uniqueName("zweit");
  await otherPage.getByLabel("Anzeigename").fill("Zwei Geräte");
  await otherPage.getByLabel("Benutzername").fill(second);
  await otherPage.getByLabel("E-Mail-Adresse").fill(`${second}@example.org`);
  await otherPage.getByLabel("Passwort", { exact: true }).fill(password);
  await otherPage.getByRole("checkbox").check();
  await otherPage.getByRole("button", { name: "Konto erstellen" }).click();
  await expect(otherPage).toHaveURL(/\/willkommen$/);
  // Dasselbe Konto auf diesem Gerät: abmelden, dann über das Formular anmelden.
  await signOut(page);
  await openPage(page, "/anmelden?weiter=%2Feinstellungen%23sicherheit");
  await page.getByLabel("E-Mail-Adresse oder Benutzername").fill(second);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Anmelden" }).click();
  await expect(page).toHaveURL(/\/einstellungen#sicherheit$/);
  const sessions = page.locator(".sessions__item");
  await expect(sessions).toHaveCount(2);
  await expect(sessions.first()).toContainText("Dieses Gerät");
  await expect(sessions.nth(1)).toContainText("Safari auf iPad");
  await sessions.nth(1).getByRole("button", { name: /abmelden/ }).click();
  await expect(page.getByText("Safari auf iPad ist abgemeldet.")).toBeVisible();
  await expect(sessions).toHaveCount(1);
  await expect(page.getByText("Du bist nur auf diesem Gerät angemeldet.")).toBeVisible();
  await openPage(otherPage, "/einstellungen");
  await expect(otherPage).toHaveURL(/\/anmelden\?weiter=%2Feinstellungen$/);
  await other.close();

  expect(relevant(problems)).toEqual([]);
});

test("Anzeigename: Unsichtbares und umgedrehte Schrift fallen weg, Namen der Plattform gibt es nicht", async ({ page, context }) => {
  const problems = watchForProblems(page);
  await signInAs(context, uniqueName("name"));
  await openPage(page, "/einstellungen");
  const name = page.getByLabel("Anzeigename");
  const save = page.getByRole("button", { name: "Profil speichern" });

  // U+202E dreht die Anzeige um („nitsuA adA“ sähe aus wie „Ada Austin“); gespeichert wird ohne das Zeichen.
  await name.fill("\u202enitsuA\u200b  adA\u3164");
  await save.click();
  await expect(page.getByText("Dein Profil ist gespeichert.")).toBeVisible();
  await reloadPage(page);
  await expect(name).toHaveValue("nitsuA adA");

  // Nur Unsichtbares ist kein Name; Namen, die nach der Plattform klingen, bleiben ihr vorbehalten.
  await name.fill("\u3164\u3164\u3164");
  await save.click();
  await expect(page.getByText("Mindestens 2 Zeichen.", { exact: true })).toBeVisible();
  await name.fill("Thinkle Moderation");
  await save.click();
  await expect(page.getByText("Dieser Name ist der Plattform vorbehalten. Bitte wähle einen anderen.")).toBeVisible();
  await reloadPage(page);
  await expect(name).toHaveValue("nitsuA adA");
  expect(relevant(problems)).toEqual([]);
});

test("Ein Name und eine Kurzzeile aus einem einzigen langen Wort verbreitern am schmalen Telefon keine Seite", async ({ page, context }) => {
  const username = uniqueName("wort");
  await signInAs(context, username);
  const longName = "Donaudampfschifffahrtsgesellschaftskapitänswitwenk";
  const longLine = "Rindfleischetikettierungsüberwachungsaufgabenübertragungsgesetzesnovellierungsentwurfsvorlage";
  await openPage(page, "/einstellungen");
  await page.getByLabel("Anzeigename").fill(longName);
  await page.getByLabel("Kurzzeile").fill(longLine);
  await page.getByRole("button", { name: "Profil speichern" }).click();
  await expect(page.getByText("Dein Profil ist gespeichert.")).toBeVisible();

  await page.setViewportSize({ width: 320, height: 568 });
  for (const path of [`/koepfe/${username}`, `/koepfe/${username}/folgende`, `/koepfe/${username}/folgt`, "/einstellungen"]) {
    await openPage(page, path);
    await expect(page.locator("h1")).toHaveCount(1);
    expect(await sidewaysOverflow(page), `${path} ist breiter als das Telefon`).toBe(0);
  }
  // Name und Kurzzeile stehen ganz da: umbrochen, nicht abgeschnitten
  await openPage(page, `/koepfe/${username}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(longName);
  await expect(page.locator(".profil__tagline")).toHaveText(longLine);
  expect(await page.locator(".profil__tagline").evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(false);
});

test("Konto erstellen am Telefon: „Richtlinien“ und „Datenschutzerklärung“ unter der Zustimmung sind 44 px hoch und auf ganzer Höhe antippbar", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await openPage(page, "/registrieren");
  for (const [name, href] of [["Richtlinien", "/richtlinien"], ["Datenschutzerklärung", "/datenschutz"]] as const) {
    const link = page.locator(".consent-links").getByRole("link", { name, exact: true });
    await link.scrollIntoViewIfNeeded();
    const box = (await link.boundingBox())!;
    expect(box.height, `Höhe von „${name}“`).toBeGreaterThanOrEqual(44);
    // oben, in der Mitte und unten trifft der Tipp den Link – nichts liegt darüber
    for (const offset of [2, box.height / 2, box.height - 2]) {
      const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("a")?.getAttribute("href") ?? null, { x: box.x + box.width / 2, y: box.y + offset });
      expect(hit, `„${name}“, ${Math.round(offset)} px unter der Oberkante`).toBe(href);
    }
  }
  // Der Satz selbst schaltet das Kästchen (kein Link darin, der den Tipp abfängt).
  const consent = page.getByRole("checkbox", { name: /einverstanden/ });
  await expect(consent).not.toBeChecked();
  await page.getByText("Ich bin mit den Richtlinien und der Datenschutzerklärung einverstanden.").click();
  await expect(consent).toBeChecked();
  expect(await sidewaysOverflow(page)).toBe(0);
});

test("Lange Wörter ohne Leerzeichen verbreitern am Telefon keine Seite: Mitteilungen, Antwort, Themen, große Blase, Moderation", async ({ page, context }) => {
  // Ein Name aus 50 Buchstaben, ein Thema, ein Grund der Moderation und Thinkles aus einem einzigen Wort: In Rastern
  // und Flex-Kästen richtete sich die Spalte nach dem längsten Wort – /mitteilungen war so bis zu 770 px breit.
  const admin = uniqueName("leitung");
  const viewer = uniqueName("leserin");
  await signInAs(context, admin, { admin: true });
  const made = insertLongWords({ viewer, admin });
  const check = async (paths: string[]) => {
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 700 });
      for (const path of paths) {
        await openPage(page, path);
        expect(await sidewaysOverflow(page), `${width} px: ${path} ist breiter als das Telefon`).toBe(0);
      }
    }
  };

  // Moderation: Meldung gegen das Konto, ausgeblendeter Beitrag mit Grund, Thema mit Beschreibung, Konto
  await check(["/admin?bereich=meldungen", "/admin?bereich=beitraege", "/admin?bereich=themen", `/admin?bereich=konten&q=${made.username}`]);
  await openPage(page, "/admin?bereich=meldungen");
  await expect(page.locator(".modperson b", { hasText: made.name }).first()).toBeVisible();
  // die Rückfrage nennt den Namen: Auch das Fenster rollt nicht in sich zur Seite
  await openPage(page, `/admin?bereich=konten&q=${made.username}`);
  await page.getByRole("button", { name: /sperren/i }).first().click();
  const confirm = page.getByRole("dialog");
  await expect(confirm).toContainText(made.name);
  expect(await confirm.locator(".sheet__body").evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");

  // Mitglied: drei Mitteilungen mit dem langen Namen, die Antwort darauf, das Thema, die große Blase, der eigene ausgeblendete Beitrag
  await signInAs(context, viewer);
  await check(["/mitteilungen", `/neu?antwort=${made.replyId}`, "/themen", `/themen/${made.topicSlug}`, `/themen/${made.topicSlug}?ansicht=strom`, `/t/${made.bubbleId}`, `/t/${made.replyId}`, `/t/${made.hiddenId}`, `/koepfe/${made.username}`]);
  await openPage(page, "/mitteilungen");
  await expect(page.locator(".mitt__text b", { hasText: made.name })).toHaveCount(3);
  await openPage(page, `/neu?antwort=${made.replyId}`);
  await expect(page.locator(".re__label")).toContainText(made.name);
  await openPage(page, `/t/${made.hiddenId}`);
  await expect(page.locator(".veto")).toContainText("GrundOhneLeerzeichen");
  // das eigene Kontomenü nennt den Namen der Leserin – hier einen kurzen; das Menü des langen Namens prüft der Test darüber nicht mit

  // Gespeichertes aus der Zeit vor der Grenze für lange Einheiten: 60 koreanische Anlaute liest der Browser als EIN
  // Zeichen, die Zeile bricht nirgends um. Sie endet am Rand des Absatzes (6 px daneben) – als Thinkle für sich, als
  // Karte im Profil und als Antwort unter der großen Blase – statt über Karte und Seite zu laufen (früher: 1 153 px auf 393).
  await check([`/t/${made.chainIds[0]}`, `/t/${made.chainIds[1]}`]);
  // (Auf ihrer eigenen Seite stehen beide in der Blase: Die Linse setzt jede Zeile selbst und trennt die Kette.)
  for (const path of [`/koepfe/${made.username}`, `/t/${made.bubbleId}`]) {
    await openPage(page, path);
    const chains = await page.locator("p.thought", { hasText: "\u1100\u1100" }).evaluateAll((nodes) =>
      nodes.map((node) => {
        const box = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        // Was rechts neben dem Absatz liegt, auf der Höhe seiner Zeilen: nie mehr der Absatz selbst.
        const beside = [0.25, 0.5, 0.75].map((part) => document.elementFromPoint(Math.min(box.right + 14, document.documentElement.clientWidth - 1), box.top + box.height * part));
        return { left: box.left, right: box.right, clip: style.overflowX, covers: beside.some((hit) => hit !== null && node.contains(hit)), inside: node.scrollWidth - node.clientWidth };
      }),
    );
    expect(chains.length, `${path}: der Beitrag mit der Kette steht da`).toBeGreaterThan(0);
    for (const chain of chains) {
      // die Kette ist wirklich breiter als ihr Absatz – und der schneidet sie ab
      expect(chain.inside, path).toBeGreaterThan(100);
      expect(chain.clip, path).toBe("clip");
      expect(chain.left, path).toBeGreaterThanOrEqual(0);
      expect(chain.right, path).toBeLessThanOrEqual(375);
      expect(chain.covers, `${path}: die Kette liegt neben ihrem Absatz`).toBe(false);
    }
  }

  // Die große Blase setzt das Wort in ihre Rundung: jede Zeile bleibt im Kreis.
  await openPage(page, `/t/${made.bubbleId}`);
  const bubble = page.locator(".root__bubble");
  await expect(bubble).toHaveAttribute("data-fit", "");
  const outside = await bubble.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const radius = box.width / 2;
    let worst = 0;
    for (const line of node.querySelectorAll(".lens__ln")) {
      const range = document.createRange();
      range.selectNodeContents(line);
      const rect = range.getBoundingClientRect();
      for (const [x, y] of [[rect.left, rect.top], [rect.right, rect.top], [rect.left, rect.bottom], [rect.right, rect.bottom]] as const) {
        worst = Math.max(worst, Math.hypot(x - (box.left + radius), y - (box.top + radius)) - radius);
      }
    }
    return { worst: Math.round(worst), lines: node.querySelectorAll(".lens__ln").length };
  });
  expect(outside.lines).toBeGreaterThan(1);
  expect(outside.worst, "eine Zeile ragt aus der Blase").toBeLessThanOrEqual(0);
});

test("Ohne JavaScript bricht ein Wort, das breiter ist als die große Blase, um – die Seite bleibt so breit wie das Telefon", async ({ browser }) => {
  const admin = uniqueName("leitung");
  const context = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 320, height: 700 } });
  await signInAs(context, admin, { admin: true });
  const made = insertLongWords({ viewer: uniqueName("leserin"), admin });
  const page = await context.newPage();
  // … und gespeicherte Ketten, die der Browser als ein Zeichen liest (`chainIds`): als Antwort unter der Blase, in der Blase und im Profil
  for (const path of [`/t/${made.bubbleId}`, `/themen/${made.topicSlug}`, "/themen", `/t/${made.chainIds[0]}`, `/koepfe/${made.username}`]) {
    await page.goto(path);
    await expect(page.locator("h1")).toHaveCount(1);
    expect(await sidewaysOverflow(page), `${path} ist ohne JavaScript breiter als das Telefon`).toBe(0);
  }
  await context.close();
});

test("E-Mail-Adresse bestätigen braucht einen Klick; ein falscher Link sagt, wie es weitergeht", async ({ page }) => {
  const problems = watchForProblems(page);
  const username = uniqueName("mail");

  await openPage(page, "/registrieren");
  await page.getByLabel("Anzeigename").fill("Mara Beleg");
  await page.getByLabel("Benutzername").fill(username);
  await page.getByLabel("E-Mail-Adresse").fill(`${username}@example.org`);
  await page.getByLabel("Passwort", { exact: true }).fill("ein-ruhiger-gedanke-17");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Konto erstellen" }).click();
  await expect(page).toHaveURL(/\/willkommen$/);

  // „Erneut senden“ zeigt ohne Mailversand den Link als Entwicklungshilfe.
  await page.getByRole("button", { name: "Erneut senden" }).click();
  await expect(page.getByText("Die E-Mail mit dem Bestätigungslink ist unterwegs.")).toBeVisible();
  // (Die erste Nachricht kam beim Erstellen des Kontos, diese ist die zweite.)
  const link = await mailLink(page, { to: `${username}@example.org`, contains: "/email-bestaetigen/", count: 2 });

  // Das Öffnen des Links allein bestätigt nichts.
  await openPage(page, link);
  await openPage(page, "/einstellungen");
  await expect(page.getByText("Noch nicht bestätigt")).toBeVisible();

  await openPage(page, link);
  await page.getByRole("button", { name: "E-Mail-Adresse bestätigen" }).click();
  await expect(page.getByText("Deine E-Mail-Adresse ist bestätigt.")).toBeVisible();
  await openPage(page, "/einstellungen");
  await expect(page.locator("#konto").getByText("Bestätigt", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Erneut senden" })).toHaveCount(0);

  // Ein verbrauchter Link.
  await openPage(page, link);
  await page.getByRole("button", { name: "E-Mail-Adresse bestätigen" }).click();
  await expect(page.getByText("Dieser Link ist abgelaufen oder wurde schon benutzt.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Zu den Einstellungen" })).toBeVisible();

  // Ein unvollständiger Link zum Zurücksetzen.
  await openPage(page, "/passwort-zuruecksetzen/kaputt");
  await expect(page.getByText("Dieser Link ist unvollständig oder ungültig.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Neuen Link anfordern" })).toBeVisible();

  expect(relevant(problems)).toEqual([]);
});

test("E-Mail-Adresse bestätigen geht nur mit dem Konto, zu dem der Link gehört", async ({ page, browser }) => {
  const problems = watchForProblems(page);
  const username = uniqueName("beleg");
  const email = `${username}@example.org`;
  const password = "ein-ruhiger-gedanke-17";

  await openPage(page, "/registrieren");
  await page.getByLabel("Anzeigename").fill("Bela Beleg");
  await page.getByLabel("Benutzername").fill(username);
  await page.getByLabel("E-Mail-Adresse").fill(email);
  await page.getByLabel("Passwort", { exact: true }).fill(password);
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Konto erstellen" }).click();
  await expect(page).toHaveURL(/\/willkommen$/);
  await page.getByRole("button", { name: "Erneut senden" }).click();
  await expect(page.getByText("Die E-Mail mit dem Bestätigungslink ist unterwegs.")).toBeVisible();
  const link = await mailLink(page, { to: email, contains: "/email-bestaetigen/", count: 2 });
  const origin = new URL(page.url()).origin;

  // Ohne Sitzung – so öffnet den Link, wem das Postfach gehört, wenn jemand anderes die Adresse benutzt hat:
  // kein Knopf zum Bestätigen, dafür der Weg zur Anmeldung.
  const guest = await browser.newContext({ baseURL: origin, extraHTTPHeaders: { "x-forwarded-for": randomAddress() } });
  const guestPage = await guest.newPage();
  const guestProblems = watchForProblems(guestPage);
  await openPage(guestPage, link);
  await expect(guestPage.getByText("Zum Bestätigen musst du mit dem Konto angemeldet sein, zu dem diese Adresse gehört.")).toBeVisible();
  await expect(guestPage.getByRole("button", { name: "E-Mail-Adresse bestätigen" })).toHaveCount(0);

  // Mit einem anderen Konto angemeldet: ebenfalls kein Knopf.
  const other = await browser.newContext({ baseURL: origin, extraHTTPHeaders: { "x-forwarded-for": randomAddress() } });
  await signInAs(other, uniqueName("fremd"));
  const otherPage = await other.newPage();
  await openPage(otherPage, link);
  await expect(otherPage.getByText("Du bist gerade mit einem anderen Konto angemeldet")).toBeVisible();
  await expect(otherPage.getByRole("button", { name: "E-Mail-Adresse bestätigen" })).toHaveCount(0);
  await other.close();

  // Nichts davon hat die Adresse bestätigt oder den Link verbraucht.
  await openPage(page, "/einstellungen");
  await expect(page.getByText("Noch nicht bestätigt")).toBeVisible();

  // Nach der Anmeldung führt der Weg zurück zum Link, und dort klappt es.
  await guestPage.getByRole("main").getByRole("link", { name: "Anmelden" }).click();
  await expect(guestPage).toHaveURL(/\/anmelden\?weiter=%2Femail-bestaetigen%2F/);
  await guestPage.getByLabel("E-Mail-Adresse oder Benutzername").fill(username);
  await guestPage.getByLabel("Passwort", { exact: true }).fill(password);
  await guestPage.getByRole("button", { name: "Anmelden" }).click();
  await expect(guestPage).toHaveURL(new RegExp(`${link}$`));
  await guestPage.getByRole("button", { name: "E-Mail-Adresse bestätigen" }).click();
  await expect(guestPage.getByText("Deine E-Mail-Adresse ist bestätigt.")).toBeVisible();
  await reloadPage(page);
  await expect(page.locator("#konto").getByText("Bestätigt", { exact: true })).toBeVisible();

  expect(relevant(guestProblems)).toEqual([]);
  await guest.close();
  expect(relevant(problems)).toEqual([]);
});
