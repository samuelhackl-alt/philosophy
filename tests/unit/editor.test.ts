import { getSchema } from "@tiptap/core";
import { EditorState, TextSelection } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";

import { cleanTextPlugin, essayExtensions } from "@/components/editor/extensions";

import {
  ANNOUNCE_EVERY_MS,
  checklistReady,
  displayTitle,
  draftFingerprint,
  draftKey,
  editorPageTitle,
  essayListState,
  hasUnsavedWork,
  isOwnLostSave,
  mapPastedHeadings,
  normalizeLinkInput,
  publishChecklist,
  publishMode,
  publishWording,
  retriesByItself,
  saveAnnouncement,
  saveLabel,
  type SaveView,
  serializeEditorDoc,
  statsLine,
  storedDraftKey,
  tidyPastedHtml,
} from "@/components/editor/logic";
import { limits } from "@/config/site";
import { docFromPlainText, emptyEssayDoc, type EssayDoc, parseEssayDoc } from "@/lib/essay";

const longText = Array.from({ length: limits.essayMinWords + 5 }, (_, index) => `Wort${index}`).join(" ");

describe("normalizeLinkInput", () => {
  it("ergänzt https, wenn nur ein Name im Netz getippt wurde", () => {
    expect(normalizeLinkInput("beispiel.org")).toBe("https://beispiel.org/");
    expect(normalizeLinkInput("  beispiel.org/pfad?a=1  ")).toBe("https://beispiel.org/pfad?a=1");
  });

  it("lässt vollständige Adressen, wie sie sind", () => {
    expect(normalizeLinkInput("http://beispiel.org/a")).toBe("http://beispiel.org/a");
    expect(normalizeLinkInput("HTTPS://Beispiel.org")).toBe("https://beispiel.org/");
  });

  it("macht aus einer E-Mail-Adresse einen mailto-Link", () => {
    expect(normalizeLinkInput("ich@beispiel.org")).toBe("mailto:ich@beispiel.org");
    expect(normalizeLinkInput("mailto:ich@beispiel.org")).toBe("mailto:ich@beispiel.org");
  });

  it("weist ab, was kein Link werden darf", () => {
    for (const input of ["", "   ", "javascript:alert(1)", "javascript:alert(1).de", "data:text/html,x", "/pfad", "#anker", "nur ein wort", "wort", "ftp://beispiel.org", "https://nutzer:geheim@beispiel.org"]) {
      expect(normalizeLinkInput(input), input).toBeNull();
    }
  });
});

describe("mapPastedHeadings", () => {
  it("bildet fremde Überschriften auf die zwei Ebenen des Essays ab", () => {
    expect(mapPastedHeadings('<h1 class="x">A</h1><h2>B</h2><h3>C</h3><H4>D</H4><h6>E</h6>')).toBe('<h2 class="x">A</h2><h2>B</h2><h3>C</h3><h3>D</h3><h3>E</h3>');
  });

  it("fasst nichts anderes an", () => {
    const html = "<p>h1 ist eine Überschrift</p><header>x</header><hr>";
    expect(mapPastedHeadings(html)).toBe(html);
  });
});

describe("tidyPastedHtml", () => {
  it("entfernt Skripte, Stilblöcke und Ereignis-Attribute, bevor der Editor das HTML liest", () => {
    const html = '<style>p{color:red}</style><h1 onclick="x()">A</h1><p onmouseover=y() class="k">Text mit onclick="z" im Satz</p><script>alert(1)</script><a href="https://beispiel.org" ONLOAD=\'q()\'>Link</a>';
    expect(tidyPastedHtml(html)).toBe('<h2>A</h2><p class="k">Text mit onclick="z" im Satz</p><a href="https://beispiel.org">Link</a>');
  });

  it("lässt gewöhnliches HTML unverändert", () => {
    const html = "<p>Ein <strong>ruhiger</strong> Absatz.</p><ul><li>eins</li></ul>";
    expect(tidyPastedHtml(html)).toBe(html);
  });
});

describe("serializeEditorDoc", () => {
  it("entfernt Attribute, die der Editor mitschickt, und ordnet Auszeichnungen", () => {
    const parsed = serializeEditorDoc({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Ein ", marks: [{ type: "italic" }, { type: "bold" }] },
            { type: "text", text: "Link", marks: [{ type: "link", attrs: { href: "https://beispiel.org", target: "_blank", rel: "noopener", class: null } }] },
            { type: "footnote", attrs: { text: "  Eine   Anmerkung " }, marks: [{ type: "bold" }] },
          ],
        },
        { type: "codeBlock", attrs: { language: null }, content: [{ type: "text", text: "x = 1" }] },
        { type: "orderedList", attrs: { start: 1, type: null }, content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "eins" }] }] }] },
      ],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.doc).toEqual({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Ein ", marks: [{ type: "bold" }, { type: "italic" }] },
            { type: "text", text: "Link", marks: [{ type: "link", attrs: { href: "https://beispiel.org/" } }] },
            { type: "footnote", attrs: { text: "Eine Anmerkung" } },
          ],
        },
        { type: "codeBlock", content: [{ type: "text", text: "x = 1" }] },
        { type: "orderedList", content: [{ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "eins" }] }] }] },
      ],
    } satisfies EssayDoc);
  });

  it("lässt einen Link mit unbrauchbarer Adresse als Text stehen, statt das Speichern zu verhindern", () => {
    const parsed = serializeEditorDoc({
      type: "doc",
      content: [{ type: "paragraph", content: [{ type: "text", text: "klick", marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }, { type: "bold" }] }] }],
    });
    expect(parsed.ok && parsed.doc.content[0]).toEqual({ type: "paragraph", content: [{ type: "text", text: "klick", marks: [{ type: "bold" }] }] });
  });

  it("schneidet leere Absätze am Ende ab, lässt aber mindestens einen Block stehen", () => {
    const withTail = serializeEditorDoc({
      type: "doc",
      content: [{ type: "blockquote", content: [{ type: "paragraph", content: [{ type: "text", text: "Zitat" }] }] }, { type: "paragraph" }, { type: "paragraph", content: [] }],
    });
    expect(withTail.ok && withTail.doc.content.map((block) => block.type)).toEqual(["blockquote"]);

    const empty = serializeEditorDoc({ type: "doc", content: [{ type: "paragraph" }, { type: "paragraph" }] });
    expect(empty.ok && empty.doc).toEqual(emptyEssayDoc());

    const inner = serializeEditorDoc({ type: "doc", content: [{ type: "paragraph" }, { type: "paragraph", content: [{ type: "text", text: "a" }] }] });
    expect(inner.ok && inner.doc.content).toHaveLength(2);
  });

  it("liefert für ein gespeichertes Dokument genau das JSON, das der Server speichert", () => {
    const stored = parseEssayDoc(docFromPlainText("Erster Absatz mit https://beispiel.org/x und mehr.\n\nZweiter Absatz\nmit Umbruch."));
    expect(stored.ok).toBe(true);
    if (!stored.ok) return;
    const again = serializeEditorDoc(JSON.parse(stored.json));
    expect(again.ok && again.json).toBe(stored.json);
  });

  it("weist ab, was das Dokument nicht kennt", () => {
    expect(serializeEditorDoc(null).ok).toBe(false);
    expect(serializeEditorDoc({ type: "paragraph" }).ok).toBe(false);
    const image = serializeEditorDoc({ type: "doc", content: [{ type: "image", attrs: { src: "https://beispiel.org/a.png" } }] });
    expect(image.ok).toBe(false);
    const level = serializeEditorDoc({ type: "doc", content: [{ type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: "Zu groß" }] }] });
    expect(level.ok).toBe(false);
  });

  it("übersteht ein absichtlich tief verschachteltes Dokument ohne Absturz", () => {
    let node: Record<string, unknown> = { type: "paragraph" };
    for (let depth = 0; depth < 5000; depth += 1) node = { type: "blockquote", content: [node] };
    const parsed = serializeEditorDoc({ type: "doc", content: [node] });
    expect(parsed.ok).toBe(false);
  });

  it("verändert das übergebene Objekt nicht", () => {
    const raw = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "a" }] }, { type: "paragraph" }] };
    const copy = structuredClone(raw);
    serializeEditorDoc(raw);
    expect(raw).toEqual(copy);
  });
});

describe("Unsichtbare Zeichen im Editor", () => {
  const schema = getSchema(essayExtensions({ onLink: () => {}, onFootnote: () => {}, onSave: () => {} }, ""));
  const start = (doc: unknown, cursor?: number) => {
    const node = schema.nodeFromJSON(doc);
    const state = EditorState.create({ schema, doc: node, plugins: [cleanTextPlugin()] });
    return cursor === undefined ? state : state.apply(state.tr.setSelection(TextSelection.create(state.doc, cursor)));
  };
  const paragraph = (...content: unknown[]) => ({ type: "doc", content: [{ type: "paragraph", content }] });
  const text = (value: string, marks?: unknown[]) => (marks ? { type: "text", text: value, marks } : { type: "text", text: value });

  it("streicht beim Einfügen, was der Server streichen würde – die Schreibmarke steht danach hinter dem Eingefügten", () => {
    const state = start(paragraph(text("Anfang Ende")), 8); // zwischen „Anfang “ und „Ende“
    const pasted = "\u202eAda\u200b nit\u2060suA\u202c q" + "\u0301".repeat(40) + " ";
    const { state: next } = state.applyTransaction(state.tr.insertText(pasted));
    expect(next.doc.textContent).toBe("Anfang Ada nitsuA q" + "\u0301".repeat(6) + " Ende");
    // Die Marke steht vor „Ende“: Wer weiterschreibt, schreibt dort weiter.
    expect(next.doc.textBetween(next.selection.from, next.doc.content.size)).toBe("Ende");
    expect(next.selection.empty).toBe(true);
    const after = next.applyTransaction(next.tr.insertText("und ")).state;
    expect(after.doc.textContent).toBe("Anfang Ada nitsuA q" + "\u0301".repeat(6) + " und Ende");
  });

  it("lässt Verbinder beim Schreiben stehen: Persisch und Emoji-Folgen entstehen Zeichen für Zeichen", () => {
    let state = start(paragraph(text("x")), 2);
    for (const piece of [" می", "\u200c", "خواهم 👨", "\u200d", "👩"]) state = state.applyTransaction(state.tr.insertText(piece)).state;
    expect(state.doc.textContent).toBe("x می\u200cخواهم 👨\u200d👩");
    // Was der Server daraus macht, ist dasselbe: nichts fällt weg.
    const saved = serializeEditorDoc(state.doc.toJSON());
    expect(saved).toMatchObject({ ok: true });
    if (saved.ok) expect(saved.doc).toStrictEqual(paragraph(text("x می\u200cخواهم 👨\u200d👩")));
  });

  it("rührt den Text nicht an, während eine Eingabehilfe ein Wort zusammensetzt", () => {
    const state = start(paragraph(text("x")), 2);
    const composing = state.applyTransaction(state.tr.insertText("\u200b한").setMeta("composition", 1)).state;
    expect(composing.doc.textContent).toBe("x\u200b한");
    // Die nächste gewöhnliche Eingabe räumt auf.
    expect(composing.applyTransaction(composing.tr.insertText("글")).state.doc.textContent).toBe("x한글");
  });

  it("ändert nichts, wenn nichts zu streichen ist, und fasst auch Code und fette Stücke an", () => {
    const state = start(paragraph(text("x")), 2);
    const plain = state.applyTransaction(state.tr.insertText(" und weiter"));
    expect(plain.transactions).toHaveLength(1);
    const mixed = start({
      type: "doc",
      content: [
        { type: "paragraph", content: [text("a"), text("b", [{ type: "bold" }])] },
        { type: "codeBlock", content: [text("c")] },
      ],
    });
    // hinter „b“ (fett) und hinter „c“ (Code) je ein Richtungszeichen
    const tr = mixed.tr.insertText("\u202e", 6).insertText("\u2066", 3);
    expect(tr.doc.textContent).toBe("ab\u2066c\u202e");
    const cleaned = mixed.applyTransaction(tr).state;
    expect(cleaned.doc.toJSON()).toStrictEqual(mixed.doc.toJSON());
  });

  it("schickt dem Server die Fassung, die er speichert – eine Antwort, die verloren ging, wird wiedererkannt", () => {
    // Im Editor kann noch stehen, was erst am fertigen Satz entschieden wird (ein Verbinder am Zeilenende).
    const raw = { type: "doc", content: [{ type: "paragraph", content: [text("Ein Satz\u200d"), text("mit\u200c", [{ type: "bold" }]), text("\u200cAkzenten e\u0301")] }, { type: "paragraph" }] };
    const sent = serializeEditorDoc(raw);
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    expect(sent.doc).toStrictEqual(paragraph(text("Ein Satz\u200d"), text("mit", [{ type: "bold" }]), text("Akzenten é")));
    // Der Server prüft dieselbe Fassung noch einmal: Es kommt dasselbe heraus – also kein „geändert“, kein Konflikt.
    const stored = parseEssayDoc(sent.json);
    expect(stored).toMatchObject({ ok: true, json: sent.json });
    const draft = { title: "Titel", subtitle: "", docJson: sent.json, topicIds: ["t1"] };
    expect(storedDraftKey({ title: "Titel", subtitle: "", doc: sent.doc, topicIds: ["t1"] })).toBe(draftKey(draft));
    expect(isOwnLostSave(new Set([draftFingerprint(draftKey(draft))]), { title: "Titel", subtitle: "", doc: sent.doc, topicIds: ["t1"] })).toBe(true);
  });
});

describe("draftKey", () => {
  const base = { title: "Titel", subtitle: "", docJson: '{"type":"doc"}', topicIds: ["a", "b"] };

  it("ist gleich, wenn sich für den Server nichts geändert hat", () => {
    expect(draftKey({ ...base, title: "  Titel ", subtitle: " " })).toBe(draftKey(base));
  });

  it("unterscheidet Titel, Untertitel, Text und Themen (auch ihre Reihenfolge)", () => {
    const key = draftKey(base);
    expect(draftKey({ ...base, title: "Titel 2" })).not.toBe(key);
    expect(draftKey({ ...base, subtitle: "Unter" })).not.toBe(key);
    expect(draftKey({ ...base, docJson: '{"type":"doc","content":[]}' })).not.toBe(key);
    expect(draftKey({ ...base, topicIds: ["b", "a"] })).not.toBe(key);
    expect(draftKey({ ...base, topicIds: ["a"] })).not.toBe(key);
  });
});

describe("Die eigene Sendung wiedererkennen (Antwort ging verloren)", () => {
  // So schickt der Editor eine Fassung ab …
  const doc = docFromPlainText("Ein Satz, der im Tunnel gespeichert wurde.");
  const sent = { title: "  Im Tunnel ", subtitle: "", docJson: JSON.stringify(doc), topicIds: ["a", "b"] };
  // … und so kommt sie vom Server zurück: Titel bereinigt, das Dokument als Objekt.
  const stored = { title: "Im Tunnel", subtitle: "", doc, topicIds: ["a", "b"] };

  it("gibt der Fassung vom Server denselben Schlüssel wie der abgeschickten", () => {
    expect(storedDraftKey(stored)).toBe(draftKey(sent));
    expect(storedDraftKey({ ...stored, topicIds: ["a"] })).not.toBe(draftKey(sent));
  });

  it("macht aus einem Schlüssel einen kurzen, stabilen Fingerabdruck", () => {
    const key = draftKey(sent);
    expect(draftFingerprint(key)).toBe(draftFingerprint(key));
    expect(draftFingerprint(key).length).toBeLessThan(32);
    expect(draftFingerprint(key)).not.toBe(draftFingerprint(draftKey({ ...sent, subtitle: "x" })));
    // gleiche Länge, ein Zeichen anders
    expect(draftFingerprint(draftKey({ ...sent, title: "Im Tunnel" }))).not.toBe(draftFingerprint(draftKey({ ...sent, title: "Im Tunnek" })));
  });

  it("erkennt den Stand auf dem Server nur dann als eigenen, wenn genau er unterwegs war", () => {
    const own = new Set([draftFingerprint(draftKey({ ...sent, subtitle: "früher" })), draftFingerprint(draftKey(sent))]);
    expect(isOwnLostSave(own, stored)).toBe(true);
    expect(isOwnLostSave(own, { ...stored, doc: docFromPlainText("Aus einem anderen Fenster.") })).toBe(false);
    expect(isOwnLostSave(own, { ...stored, title: "Anderswo" })).toBe(false);
    // Ohne verlorene Sendung ist jeder fremde Stand ein Konflikt.
    expect(isOwnLostSave(new Set(), stored)).toBe(false);
  });
});

describe("Speicherzustand", () => {
  const saved: SaveView = { kind: "saved", savedAt: 1000 };
  const saving: SaveView = { kind: "saving" };
  const failed: SaveView = { kind: "error", code: "network", message: "Keine Verbindung." };

  it("benennt die drei Zustände", () => {
    expect(saveLabel(saved)).toBe("Gespeichert");
    expect(saveLabel(saving)).toBe("Speichert …");
    expect(saveLabel(failed)).toBe("Nicht gespeichert");
  });

  it("schützt beim Verlassen, solange nicht alles gespeichert ist", () => {
    expect(hasUnsavedWork(saved)).toBe(false);
    expect(hasUnsavedWork(saving)).toBe(true);
    expect(hasUnsavedWork(failed)).toBe(true);
  });

  it("versucht es nur bei vorübergehenden Fehlern von selbst erneut", () => {
    expect(retriesByItself("network")).toBe(true);
    expect(retriesByItself("rate")).toBe(true);
    for (const code of ["conflict", "signed_out", "invalid", "not_found"] as const) expect(retriesByItself(code)).toBe(false);
  });

  it("liest Fehler sofort vor, aber denselben nicht zweimal", () => {
    const options = { now: 5000, lastAnnouncedAt: 0 };
    expect(saveAnnouncement(saving, failed, options)).toBe("Nicht gespeichert. Keine Verbindung.");
    expect(saveAnnouncement(failed, failed, options)).toBeNull();
    expect(saveAnnouncement(failed, { ...failed, message: "Abgemeldet." }, options)).toBe("Nicht gespeichert. Abgemeldet.");
  });

  it("redet beim gewöhnlichen Speichern nicht ständig dazwischen", () => {
    expect(saveAnnouncement(saved, saving, { now: 1, lastAnnouncedAt: 0 })).toBeNull();
    expect(saveAnnouncement(saving, saved, { now: 10_000, lastAnnouncedAt: 5_000 })).toBeNull();
    expect(saveAnnouncement(saving, saved, { now: 5_000 + ANNOUNCE_EVERY_MS, lastAnnouncedAt: 5_000 })).toBe("Gespeichert.");
    expect(saveAnnouncement(saved, saved, { now: 10 * ANNOUNCE_EVERY_MS, lastAnnouncedAt: 0 })).toBeNull();
  });

  it("sagt „Gespeichert“ nach einem Fehler und auf ausdrücklichen Wunsch sofort", () => {
    expect(saveAnnouncement(failed, saved, { now: 10, lastAnnouncedAt: 9 })).toBe("Gespeichert.");
    expect(saveAnnouncement(saving, saved, { now: 10, lastAnnouncedAt: 9, requested: true })).toBe("Gespeichert.");
    expect(saveAnnouncement(saved, saved, { now: 10, lastAnnouncedAt: 9, requested: true })).toBe("Gespeichert.");
  });
});

describe("statsLine", () => {
  it("nennt Wörter und Lesezeit mit geschütztem Leerzeichen", () => {
    expect(statsLine(0, 1)).toBe("Noch kein Text");
    expect(statsLine(1, 1)).toBe("1\u00a0Wort · 1\u00a0Min. Lesezeit");
    expect(statsLine(1840, 9)).toBe("1.840\u00a0Wörter · 9\u00a0Min. Lesezeit");
  });
});

describe("publishChecklist", () => {
  const ready = { title: "Vom langsamen Denken", subtitle: "", doc: docFromPlainText(longText), topicCount: 2 };

  it("ist bereit, wenn Titel, Umfang und Themen stimmen", () => {
    const items = publishChecklist(ready);
    expect(items.map((item) => item.key)).toEqual(["title", "text", "topics"]);
    expect(checklistReady(items)).toBe(true);
    expect(items.every((item) => item.message === null)).toBe(true);
  });

  it("nennt bei einem leeren Entwurf alles, was fehlt", () => {
    const items = publishChecklist({ title: "", subtitle: "", doc: emptyEssayDoc(), topicCount: 0 });
    expect(checklistReady(items)).toBe(false);
    expect(items.map((item) => [item.key, item.done])).toEqual([
      ["title", false],
      ["text", false],
      ["topics", false],
    ]);
    expect(items[1]?.message).toContain(String(limits.essayMinWords));
  });

  it("zeigt Untertitel und Fußnoten nur, wenn dort etwas zu tun ist", () => {
    const doc: EssayDoc = { type: "doc", content: [...ready.doc.content, { type: "paragraph", content: [{ type: "footnote", attrs: { text: "" } }] }] };
    const items = publishChecklist({ ...ready, subtitle: "x".repeat(limits.essaySubtitleChars + 1), doc });
    expect(items.map((item) => item.key)).toEqual(["title", "text", "topics", "subtitle", "footnotes"]);
    expect(items.filter((item) => !item.done).map((item) => item.key)).toEqual(["subtitle", "footnotes"]);
  });

  it("nimmt Einwände des Servers in die Liste auf", () => {
    const items = publishChecklist(ready, [{ field: "topics", message: "Eines der gewählten Themen gibt es nicht mehr." }]);
    expect(checklistReady(items)).toBe(false);
    expect(items.find((item) => item.key === "topics")).toMatchObject({ done: false, message: "Eines der gewählten Themen gibt es nicht mehr." });
  });
});

describe("Wortlaut beim Veröffentlichen", () => {
  it("unterscheidet erste Veröffentlichung, Änderungen und das erneute Veröffentlichen", () => {
    expect(publishMode({ status: "draft", slug: null })).toBe("first");
    expect(publishMode({ status: "published", slug: "vom-denken" })).toBe("changes");
    // zurückgezogen: es gibt eine Adresse, aber gerade keinen öffentlichen Text
    expect(publishMode({ status: "draft", slug: "vom-denken" })).toBe("again");
  });

  it("behauptet bei einem zurückgezogenen Essay keinen öffentlichen Text", () => {
    const again = publishWording("again");
    expect(again).toStrictEqual({
      title: "Essay wieder veröffentlichen",
      action: "Wieder veröffentlichen",
      ready: "Alles bereit. Der Essay wird wieder öffentlich; Adresse und Datum bleiben.",
      done: "Dein Essay ist wieder öffentlich.",
    });
    expect(`${again.title} ${again.ready} ${again.done}`).not.toMatch(/Änderungen|öffentliche Text/);
  });

  it("lässt die beiden anderen Fälle, wie sie waren", () => {
    expect(publishWording("first")).toMatchObject({ title: "Essay veröffentlichen", action: "Veröffentlichen", done: "Dein Essay ist veröffentlicht." });
    expect(publishWording("first").ready).toContain("können alle deinen Essay lesen");
    expect(publishWording("changes")).toMatchObject({ title: "Änderungen veröffentlichen", action: "Änderungen veröffentlichen", done: "Die Änderungen sind jetzt öffentlich." });
    expect(publishWording("changes").ready).toBe("Alles bereit. Der öffentliche Text wird durch diese Fassung ersetzt; Adresse und Datum bleiben.");
  });
});

describe("Übersicht „Entwürfe“", () => {
  it("kennzeichnet jeden Zustand", () => {
    expect(essayListState({ status: "draft", hasUnpublishedChanges: false, wasPublished: false })).toEqual({ label: "Entwurf", tone: "neutral", hint: null });
    expect(essayListState({ status: "draft", hasUnpublishedChanges: false, wasPublished: true })).toMatchObject({ label: "Entwurf", hint: "War schon einmal veröffentlicht." });
    expect(essayListState({ status: "published", hasUnpublishedChanges: false, wasPublished: false })).toEqual({ label: "Veröffentlicht", tone: "accent", hint: null });
    expect(essayListState({ status: "published", hasUnpublishedChanges: true, wasPublished: false }).hint).toContain("noch nicht öffentlich");
    expect(essayListState({ status: "hidden", hasUnpublishedChanges: true, wasPublished: false })).toMatchObject({ label: "Ausgeblendet", tone: "danger" });
  });

  it("nennt einen Entwurf ohne Titel „Ohne Titel“", () => {
    expect(displayTitle("")).toBe("Ohne Titel");
    expect(displayTitle("   ")).toBe("Ohne Titel");
    expect(displayTitle("  Über das Zögern ")).toBe("Über das Zögern");
  });
});

describe("Titel der Seite im Editor", () => {
  it("beginnt mit dem Titel des Entwurfs – so unterscheiden sich offene Entwürfe und die Übersicht", () => {
    expect(editorPageTitle("Freiheit ohne Alternative")).toBe("Freiheit ohne Alternative – Essay schreiben");
    expect(editorPageTitle("  Zwei   Wörter ")).toBe("Zwei Wörter – Essay schreiben");
    expect(editorPageTitle("")).toBe("Ohne Titel – Essay schreiben");
    expect(editorPageTitle("x")).not.toBe("Essay schreiben");
  });
});
