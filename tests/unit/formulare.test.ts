import { describe, expect, it } from "vitest";

import { site } from "@/config/site";
import { thinkleLoginRequired } from "@/lib/action-result";
import { fieldErrorSummary } from "@/lib/form-state";
import { CONNECTION_FAILED, connectionErrorText, pageErrorCause, submitFailureKind, submitFailureMessage, withSubmitFailure } from "@/lib/submit-failure";
import { topicPositionField } from "@/lib/validation/topic";

/** So wirft Next.js, wenn der Server die Kennung einer Server Action nicht (mehr) kennt. */
function staleActionError(): Error {
  const error = new Error('Server Action "40c1…" was not found on the server.');
  error.name = "UnrecognizedActionError";
  return error;
}

describe("Absenden ohne Antwort vom Server", () => {
  it("hält einen abgerissenen Abruf für ein Problem der Verbindung", () => {
    expect(submitFailureKind(new TypeError("Failed to fetch"))).toBe("connection");
    expect(submitFailureKind(new TypeError("Load failed"))).toBe("connection");
    expect(submitFailureKind(new Error("An unexpected response was received from the server."))).toBe("connection");
    expect(submitFailureKind("irgendetwas")).toBe("connection");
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

describe("Themen-Formular der Moderation: Position", () => {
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
