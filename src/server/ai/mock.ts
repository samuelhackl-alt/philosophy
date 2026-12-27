import "server-only";

import { env } from "@/lib/env";

import type { AiProvider, AiRequest, AiResponse } from "./types";

/**
 * Beispiel-Anbieter (AI_PROVIDER=mock): feste, plausible Antworten ohne Verbindung nach außen –
 * für Tests und zum Ausprobieren ohne Schlüssel. Dieselbe Eingabe ergibt immer dieselbe Ausgabe.
 * Die Texte gehen nicht auf den Inhalt des Gesprächs ein; sie zeigen nur, wie eine Rolle klingt.
 */

export const MOCK_MODEL = "beispiel-ki";

const DRAFTS = {
  "agent:rueckfrage": [
    "Die Ausgangsthese setzt voraus, dass sich von außen beurteilen lässt, worum es hier geht. Woran würdest du erkennen, dass du dich in diesem Punkt irrst?",
    "Der Gedanke klingt allgemein, stützt sich aber auf einen bestimmten Fall. Welches Beispiel müsste es geben, damit er nicht mehr gilt?",
    "Hier werden zwei Dinge zusammen behandelt, die auch getrennt vorkommen könnten. Was bliebe von der These, wenn nur eines davon zuträfe?",
  ],
  "agent:gegenrede": [
    "Die Ausgangsthese nimmt an, dass aus der Beobachtung schon folgt, was daraus zu schließen ist. Dagegen spricht: Dieselbe Beobachtung lässt sich auch umgekehrt lesen. Was hier als Ursache gilt, könnte ebenso gut die Folge sein – dann wäre der Schluss nicht falsch, aber er zeigte in die falsche Richtung.",
    "In ihrer besten Lesart sagt die These, dass das Ganze mehr erklärt als seine Teile. Der stärkste Einwand: Eine Erklärung, die auf jeden denkbaren Fall passt, schließt nichts aus. Solange nicht gesagt ist, was gegen sie sprechen würde, beschreibt sie eher eine Haltung als einen Zusammenhang.",
    "Die These verallgemeinert von dem, was sichtbar ist. Dagegen lässt sich halten, dass gerade die Fälle fehlen, die ihr widersprechen würden, weil sie selten erzählt werden. Was wie eine Regel aussieht, kann deshalb eine Auswahl sein.",
  ],
  "agent:zusammenfassung": [
    "Zum Stand des Gesprächs: Es geht darum, wie weit die Ausgangsthese trägt. Einig sind sich die Beiträge darin, dass die Beobachtung dahinter ernst zu nehmen ist. Strittig ist, ob daraus schon der Schluss folgt, der gezogen wird. Offen ist bisher, an welchem Beispiel sich das entscheiden ließe.",
    "Wo das Gespräch steht: Die Ausgangsthese ist benannt, die Einwände richten sich gegen ihre Reichweite, nicht gegen ihren Kern. Unbestritten ist der Anlass des Gedankens. Noch nicht geklärt ist, welche Begriffe gleich verwendet werden und welche nur gleich klingen.",
    "Bisher zeichnen sich zwei Lesarten der Ausgangsthese ab: eine enge, der kaum widersprochen wird, und eine weite, um die gestritten wird. Offen bleibt, welche von beiden gemeint ist – und was aus der engen überhaupt folgen würde.",
  ],
} as const;

const SINGLE_POST_SUMMARY =
  "Bisher steht ein Beitrag im Raum. Sein Kern: Eine Beobachtung wird zu einer allgemeinen These gemacht. Offen ist, was gegen sie sprechen würde – und ob sie auch dort gilt, wo die Beobachtung fehlt.";

/** Sehr grobe Stichwortprüfung, damit sich die KI-Moderation ohne Schlüssel vorführen lässt. */
const VETO_SIGNALS: { pattern: RegExp; category: string; rationale: string }[] = [
  {
    pattern: /\b(vollidiot|idiot|dummkopf|abschaum|halt die klappe)\b/i,
    category: "beleidigung",
    rationale: "Der Beitrag beschimpft eine Person, statt auf ihren Gedanken einzugehen. Das fällt unter Beleidigung und Belästigung.",
  },
  {
    pattern: /(ich weiß, wo du wohnst|das wirst du bereuen|ich mach dich fertig)/i,
    category: "drohung",
    rationale: "Der Beitrag enthält eine Formulierung, die erkennbar einschüchtern soll. Das fällt unter Drohungen.",
  },
  {
    pattern: /(jetzt kaufen|rabattcode|gratis sichern|klick hier)/i,
    category: "spam",
    rationale: "Der Beitrag wirbt für ein Angebot und trägt nichts zum Gespräch bei. Das fällt unter Spam und Werbung.",
  },
];

function block(user: string, tag: string): string {
  const match = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(user);
  return match?.[1] ?? "";
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function createMockProvider(options: { delayMs?: number } = {}): AiProvider {
  // Außerhalb von Tests kurz warten, damit die Oberfläche den Zustand „wird erzeugt“ zeigen kann.
  const delayMs = options.delayMs ?? (env.NODE_ENV === "test" ? 0 : 600);

  return {
    name: "mock",
    model: MOCK_MODEL,
    async generate(request: AiRequest): Promise<AiResponse> {
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));

      let text: string;
      let object: unknown = null;

      if (request.purpose === "moderation") {
        const target = block(request.user, "beitrag_zur_pruefung");
        const hit = VETO_SIGNALS.find((signal) => signal.pattern.test(target));
        object = hit
          ? { verdict: "veto", category: hit.category, rationale: hit.rationale }
          : {
              verdict: "kein_veto",
              category: "keine",
              rationale: "Der Beitrag vertritt eine Position und greift niemanden persönlich an. Ein Verstoß gegen die Richtlinien ist nicht erkennbar.",
            };
        text = JSON.stringify(object);
      } else {
        const attempt = Number(/Versuch: (\d+)/.exec(request.user)?.[1] ?? 1);
        const variants = DRAFTS[request.purpose];
        const posts = (request.user.match(/<beitrag /g) ?? []).length;
        text =
          request.purpose === "agent:zusammenfassung" && posts <= 1 && attempt === 1
            ? SINGLE_POST_SUMMARY
            : variants[(attempt - 1) % variants.length]!;
      }

      return {
        text,
        object,
        model: MOCK_MODEL,
        inputTokens: estimateTokens(request.system) + estimateTokens(request.user),
        outputTokens: estimateTokens(text),
      };
    },
  };
}
