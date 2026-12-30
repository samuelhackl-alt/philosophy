import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { site } from "@/config/site";
import { thinkleLoginRequired } from "@/lib/action-result";
import { fieldErrorSummary } from "@/lib/form-state";
import { actionFailureMessage, CONNECTION_FAILED, connectionErrorText, pageErrorCause, submitFailureKind, submitFailureMessage, withSubmitFailure } from "@/lib/submit-failure";
import { topicPositionField } from "@/lib/validation/topic";

/** So wirft Next.js, wenn der Server die Kennung einer Server Action nicht (mehr) kennt. */
function staleActionError(): Error {
  const error = new Error('Server Action "40c1…" was not found on the server.');
  error.name = "UnrecognizedActionError";
  return error;
}

/** So kommt im Betrieb eine Ausnahme aus einer Server Action im Browser an: Antwort 500, der Text ist ersetzt, `digest` nennt die Stelle im Protokoll. */
function serverError(): Error {
  return Object.assign(new Error("An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details."), { digest: "2946371580" });
}

/** So meldet Next.js eine Weiterleitung aus einer Action, wenn sie als abgelehntes Versprechen ankommt. */
function redirectSignal(): Error {
  return Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/;307;" });
}

describe("Absenden ohne Antwort vom Server", () => {
  it("hält einen abgerissenen Abruf für ein Problem der Verbindung", () => {
    expect(submitFailureKind(new TypeError("Failed to fetch"))).toBe("connection");
    expect(submitFailureKind(new TypeError("Load failed"))).toBe("connection");
    expect(submitFailureKind(new TypeError("NetworkError when attempting to fetch resource."))).toBe("connection");
    expect(submitFailureKind("irgendetwas")).toBe("connection");
    expect(submitFailureKind(null)).toBe("connection");
    // Ein abgebrochener Abruf – und eine Weiterleitung ist kein Fehler des Servers.
    expect(submitFailureKind(Object.assign(new Error("The operation was aborted."), { name: "AbortError" }))).toBe("connection");
    expect(submitFailureKind(redirectSignal())).toBe("connection");
  });

  it("erkennt, wenn der Server geantwortet hat und es an ihm lag: Ausnahme in der Action (500) oder die Fehlerseite eines Proxys (502, 503)", () => {
    expect(submitFailureKind(serverError())).toBe("server");
    expect(submitFailureKind(new Error("An unexpected response was received from the server."))).toBe("server");
    // Antwortet ein Proxy mit reinem Text (der Wartungssatz von Caddy), wirft Next.js genau diesen Text.
    expect(submitFailureKind(new Error("Diese Seite wird gerade aktualisiert. Bitte versuch es gleich noch einmal."))).toBe("server");
    // Ein TypeError mit `digest` käme nicht vom Abruf: der Server hat geantwortet.
    expect(submitFailureKind(Object.assign(new TypeError("x is not a function"), { digest: "77" }))).toBe("server");
    // Die veraltete Seite geht vor.
    expect(submitFailureKind(Object.assign(staleActionError(), { digest: "77" }))).toBe("stale");
  });

  it("macht für einen Fehler des Servers nicht die Verbindung des Menschen verantwortlich", () => {
    expect(submitFailureMessage("server", true)).toBe("Das hat bei uns gerade nicht geklappt. Dein Text bleibt hier stehen – versuch es gleich noch einmal.");
    expect(submitFailureMessage("server", false)).toBe("Das hat bei uns gerade nicht geklappt. Versuch es gleich noch einmal.");
    for (const keepsText of [true, false]) {
      expect(submitFailureMessage("server", keepsText)).not.toMatch(/Verbindung|!/);
    }
    expect(withSubmitFailure({ ok: false, values: { bio: "x" } }, serverError(), true)).toStrictEqual({ ok: false, message: submitFailureMessage("server", true), values: { bio: "x" } });
  });

  it("gibt Knöpfen ohne Formular denselben Satz: nur im Funkloch den eigenen der Stelle", () => {
    const own = "Mehr ließ sich gerade nicht laden. Prüf deine Verbindung und versuch es noch einmal.";
    expect(actionFailureMessage(new TypeError("Failed to fetch"))).toBe(CONNECTION_FAILED);
    expect(actionFailureMessage(new TypeError("Failed to fetch"), own)).toBe(own);
    // Auf einer veralteten Seite hilft kein zweiter Versuch und keine bessere Verbindung – nur Neuladen.
    expect(actionFailureMessage(staleActionError())).toBe(`${site.name} wurde gerade aktualisiert. Lade die Seite neu und versuch es dann noch einmal.`);
    expect(actionFailureMessage(staleActionError(), own)).toBe(`${site.name} wurde gerade aktualisiert. Lade die Seite neu und versuch es dann noch einmal.`);
    expect(actionFailureMessage(serverError(), own)).toBe("Das hat bei uns gerade nicht geklappt. Versuch es gleich noch einmal.");
  });

  it("erkennt eine veraltete Seite nach einer neuen Version", () => {
    expect(submitFailureKind(staleActionError())).toBe("stale");
    // Ohne den Kopf, an dem Next.js den Fall erkennt, bleibt nur der Text der Antwort 409.
    expect(submitFailureKind(new Error("Server Action unavailable."))).toBe("stale");
  });

  it("sagt ruhig, was zu tun ist – und verspricht den Text nur, wo einer steht", () => {
    expect(CONNECTION_FAILED).toBe("Das hat gerade nicht geklappt. Prüf deine Verbindung und versuch es noch einmal.");
    expect(submitFailureMessage("connection", true)).toBe(CONNECTION_FAILED);
    expect(submitFailureMessage("stale", true)).toBe(`${site.name} wurde gerade aktualisiert. Lade die Seite neu – dein Text bleibt bis dahin hier stehen.`);
    expect(submitFailureMessage("stale", false)).toBe(`${site.name} wurde gerade aktualisiert. Lade die Seite neu und versuch es dann noch einmal.`);
    for (const text of [submitFailureMessage("connection", false), submitFailureMessage("stale", true), submitFailureMessage("stale", false)]) {
      expect(text).not.toContain("!");
    }
  });

  it("macht daraus einen Formularzustand: Meldung neu, Werte bleiben, alles andere vom letzten Mal geht", () => {
    const before = { ok: false, errors: { email: "Das sieht nicht nach einer E-Mail-Adresse aus." }, values: { email: "pruef@firma", displayName: "Helene" } };
    expect(withSubmitFailure(before, new TypeError("Failed to fetch"), true)).toStrictEqual({ ok: false, message: CONNECTION_FAILED, values: before.values });
    // Auch ein zuvor gelungener Stand wird zum Fehler.
    expect(withSubmitFailure({ ok: true, message: "Dein Profil ist gespeichert.", values: { bio: "x" } }, staleActionError(), true)).toStrictEqual({
      ok: false,
      message: submitFailureMessage("stale", true),
      values: { bio: "x" },
    });
    // Der Hinweis auf die fehlende Anmeldung gehört zur letzten Antwort des Servers, nicht zu dieser.
    expect(withSubmitFailure(thinkleLoginRequired(true), new TypeError("Load failed"), true)).toStrictEqual({ ok: false, message: CONNECTION_FAILED });
  });
});

describe("Fehlerseite", () => {
  it("sagt bei einem Gerät ohne Netz nicht, es liege an uns", () => {
    expect(pageErrorCause(new Error("boom"), false)).toBe("offline");
    expect(pageErrorCause(new TypeError("Failed to fetch"), false)).toBe("offline");
  });

  it("unterscheidet einen abgerissenen Abruf von einem Fehler der Plattform", () => {
    expect(pageErrorCause(new TypeError("Failed to fetch"), true)).toBe("connection");
    expect(pageErrorCause(new TypeError("NetworkError when attempting to fetch resource."), true)).toBe("connection");
    expect(pageErrorCause(new TypeError("Load failed"), true)).toBe("connection");
    expect(pageErrorCause(new TypeError("Cannot read properties of undefined (reading 'x')"), true)).toBe("unknown");
    expect(pageErrorCause(new Error("boom"), true)).toBe("unknown");
    expect(pageErrorCause(null, true)).toBe("unknown");
  });
});

describe("Texte der Fehlerseite", () => {
  it("nennt die Verbindung als Grund, wo sie es ist, und lässt sonst der Seite ihren Text", () => {
    expect(connectionErrorText("offline")).toEqual({ title: "Du bist gerade offline.", text: "Ohne Verbindung lässt sich das nicht laden. Sobald du wieder im Netz bist, versuch es noch einmal." });
    expect(connectionErrorText("connection")).toEqual({ title: "Die Verbindung ist abgerissen.", text: `${site.name} hat nicht geantwortet. Prüf deine Verbindung und versuch es noch einmal.` });
    expect(connectionErrorText("unknown")).toBeNull();
    for (const cause of ["offline", "connection"] as const) {
      expect(`${connectionErrorText(cause)?.title} ${connectionErrorText(cause)?.text}`).not.toMatch(/liegt an uns|!/);
    }
  });
});

describe("Meldung zum ganzen Formular, wenn nur Felder beanstandet sind", () => {
  it("nennt, wie viele Angaben nicht stimmen", () => {
    expect(fieldErrorSummary({ email: "Das sieht nicht nach einer E-Mail-Adresse aus." })).toBe("Eine Angabe stimmt noch nicht. Der Hinweis steht beim Feld.");
    expect(fieldErrorSummary({ email: "x", password: "y", consent: "z" })).toBe("3 Angaben stimmen noch nicht. Die Hinweise stehen bei den Feldern.");
  });

  it("schweigt ohne Feldfehler", () => {
    expect(fieldErrorSummary(undefined)).toBeNull();
    expect(fieldErrorSummary({})).toBeNull();
    expect(fieldErrorSummary({ email: undefined, password: "" })).toBeNull();
  });
});

describe("Anmelde-Hinweis beim Teilen", () => {
  it("spricht bei einer Antwort vom Antworten und merkt sich, dass eine Anmeldung fehlt", () => {
    expect(thinkleLoginRequired(true)).toEqual({ ok: false, message: "Melde dich an, um zu antworten.", needsLogin: true });
    expect(thinkleLoginRequired(false)).toEqual({ ok: false, message: "Melde dich an, um eine Thinkle zu teilen.", needsLogin: true });
  });
});

describe("Formulare mit eigener Prüfung auf dem Server", () => {
  /** Alle Dateien der Oberfläche. */
  function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? sources(full) : entry.name.endsWith(".tsx") ? [full] : [];
    });
  }

  /** Jedes `<form {...form} …>` (useFormAction, useSubmitAction) samt Inhalt: Anfangstag und alles bis `</form>`. */
  function actionForms(): Array<{ file: string; tag: string; body: string }> {
    const forms: Array<{ file: string; tag: string; body: string }> = [];
    for (const file of [...sources("src/components"), ...sources("src/app")]) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(/<form \{\.\.\.\w+\}[^>]*>/g)) {
        const end = source.indexOf("</form>", match.index);
        forms.push({ file, tag: match[0], body: source.slice(match.index + match[0].length, end === -1 ? undefined : end) });
      }
    }
    return forms;
  }

  /** Angaben, bei denen der Browser vor dem Absenden selbst prüft – und in seiner Sprache meldet. */
  const BROWSER_CHECKS = /\srequired[\s/>=]|\spattern=|\sminLength=|type="(?:email|url|number)"/;

  // Die Reparatur zu SPR-13 war `noValidate` am Themen-Formular: Ohne die Angabe hält der Browser ein Feld mit
  // `pattern` oder `required` mit seiner eigenen Sprechblase an (in der Sprache des Geräts, ohne Ansage, ohne
  // unseren Satz am Feld), und die Action wird nie gerufen. Nimmt jemand `noValidate` dort oder an einem anderen
  // solchen Formular zurück, scheitert dieser Test; die Sprechblase selbst kann nur der Browser-Test zeigen
  // (tests/e2e/admin.spec.ts, „eine unmögliche Position“).
  it("jedes Formular an einer Server Action, dessen Felder der Browser selbst prüfen würde, trägt noValidate", () => {
    const forms = actionForms();
    // Gegenprobe: die Suche findet die Formulare – auch das der Themen.
    expect(forms.length).toBeGreaterThan(12);
    const topicForm = forms.find((form) => form.file.endsWith("topic-editor.tsx"));
    expect(topicForm && BROWSER_CHECKS.test(topicForm.body)).toBe(true);
    const unguarded = forms.filter((form) => BROWSER_CHECKS.test(form.body) && !/\snoValidate[\s>]/.test(form.tag)).map((form) => `${form.file}: ${form.tag}`);
    expect(unguarded).toEqual([]);
  });
});

describe("Themen-Formular der Moderation: Position", () => {
  // Hält den Satz fest, den die Action am Feld meldet – gleich, wie zod eine Vereinigung aus „leer“ und „Zahl“
  // meldet (mit der Fassung von heute lieferte auch das alte Schema diesen Satz). Dass der Satz überhaupt
  // erscheint, liegt an `noValidate`: siehe „Formulare mit eigener Prüfung auf dem Server“.
  const messageOf = (value: string) => {
    const parsed = topicPositionField.safeParse(value);
    return parsed.success ? null : parsed.error.issues[0]?.message;
  };

  it("nimmt leer (ans Ende) und ganze Zahlen ab 0", () => {
    expect(messageOf("")).toBeNull();
    expect(messageOf("0")).toBeNull();
    expect(messageOf("12")).toBeNull();
    expect(messageOf("9999")).toBeNull();
  });

  it("meldet alles andere mit dem eigenen deutschen Satz, nie mit „Invalid input“", () => {
    for (const value of ["-1", "1,5", "zwölf", "12345", "3 4"]) {
      expect(messageOf(value)).toBe("Die Position ist eine ganze Zahl ab 0.");
    }
  });
});
