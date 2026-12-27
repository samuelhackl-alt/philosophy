/**
 * Die Beispiel-Thinkles: 38 ausgearbeitete Gedanken zu allen 24 Themen, elf davon mit einem
 * Gespräch darunter, und am Ende der Datei 13 kurze – ein, zwei Sätze, manche nur eine offene
 * Frage: was einem einfällt. Drei Antworten sind freigegebene KI-Beiträge (je einer pro Rolle).
 *
 * Regeln für diese Texte: 40–600 Zeichen, deutsche Anführungszeichen („…“), Gedankenstrich mit
 * Leerzeichen, keine Ausrufezeichen. Keine erfundenen Zitate, Studien oder Zahlen; echte Werke
 * werden nur genannt, wo Verfasser und Titel sicher sind. Die Figur „nicht …, sondern …“ nur
 * selten und nie zweimal in einem Beitrag – sonst klingen alle Stimmen gleich.
 *
 * KI-Beiträge halten ein, was /ki verspricht und was `checkAgentOutput` von jedem echten Entwurf
 * verlangt: Sie nennen niemanden beim Namen (sie sprechen über Positionen: „die Ausgangsthese“,
 * „der erste Einwand“), und eine Rückfrage besteht aus genau einer Frage. `demoDataIssues()`
 * prüft das vor dem Einspielen.
 *
 * Wird ein Text hier überarbeitet, zieht `npm run seed` ihn in einer schon gefüllten Datenbank an
 * seiner Stelle nach (Thinkle: Kopf und Uhrzeit; Antwort: Bezug, Kopf und Rolle) – deshalb bei
 * einer Überarbeitung nicht zugleich Kopf oder Uhrzeit ändern.
 */
import type { DemoThinkle } from "./types";

export const demoThinkles: DemoThinkle[] = [
  /* ─────────────── Zukunft · Menschheit ─────────────── */
  {
    key: "duenne-schicht",
    author: "friedrichtannert",
    topics: ["menschheit"],
    at: { daysAgo: 27, time: "10:05" },
    text: `Alles, was Menschen je gebaut, geschrieben und einander angetan haben, geschah in einer Schicht von wenigen Kilometern Dicke auf einer Kugel mit über sechstausend Kilometern Radius. Auf einem Schulglobus wäre sie dünner als sein Karton. Das Bild wird gern für Trost oder Demut benutzt; ich finde darin keines von beiden. Ich finde darin eine Aufgabe für Buchhalter: Soweit wir wissen, ist das die einzige Stelle, an der jemand mitschreibt.`,
  },
  {
    key: "prognosen",
    author: "yukibrandstetter",
    topics: ["zukunft"],
    at: { daysAgo: 2, time: "11:40" },
    resonance: 7,
    text: `Prognosen über das Jahr 2100 haben eine angenehme Eigenschaft: Wer sie abgibt, muss sich nicht mehr dafür rechtfertigen. Ich schlage eine Regel vor. Wer über die ferne Zukunft redet, nennt zuerst eine Vorhersage für die nächsten drei Jahre, an der man ihn messen kann. Wer das nicht will, schreibt Literatur. Auch gut, nur keine Prognose.`,
    replies: [
      {
        author: "tariqweiss",
        afterMinutes: 52,
        text: `Die Regel belohnt, wer über Kleines redet. Ein Deich wird für das Hochwasser gebaut, das vielleicht in achtzig Jahren kommt, und niemand kann in drei Jahren zeigen, dass er richtig bemessen war. Manche Aussagen über die ferne Zukunft sind eher Bauanleitungen als Wetten. An ihnen misst man das Verfahren, nach dem gerechnet wurde; der Prophet ist dabei Nebensache.`,
        replies: [
          {
            author: "yukibrandstetter",
            afterMinutes: 34,
            text: `Einverstanden, wenn das Verfahren offenliegt. Dann ist die prüfbare Aussage eben nicht „2100 steht das Wasser so hoch“, sondern „mit dieser Methode lagen wir bei den letzten zwanzig Pegeln so weit daneben“. Meine Regel überlebt in abgeschwächter Form: Irgendetwas muss heute schon scheitern können.`,
          },
        ],
      },
      {
        author: "friedrichtannert",
        afterMinutes: 310,
        text: `In meinem Fach gab es beides: Vorhersagen, die nach Jahrzehnten glänzend bestätigt wurden, und solche, die nie jemand widerlegen musste, weil sich still niemand mehr an sie erinnerte. Der Unterschied lag selten in der Kühnheit. Er lag darin, ob jemand aufgeschrieben hatte, welche Messung ihn umstimmen würde.`,
      },
    ],
  },
  {
    key: "von-natur-aus",
    author: "inescarvalho",
    topics: ["menschheit", "gesellschaft"],
    at: { daysAgo: 16, time: "09:15" },
    resonance: 8,
    bookmarks: 2,
    text: `Sätze, die mit „Der Mensch ist von Natur aus“ beginnen, enden fast immer mit dem, was der Sprecher ohnehin für richtig hält. Egoistisch, kooperativ, territorial, friedfertig – für jedes Adjektiv findet sich eine Art, eine Kultur oder ein Experiment. Was sich über uns verlässlich sagen lässt, ist bescheidener: Wir sind die Tiere, bei denen es am meisten darauf ankommt, unter welchen Regeln sie aufwachsen.`,
    replies: [
      {
        author: "viktorhallstroem",
        afterMinutes: 95,
        text: `Der letzte Satz beginnt nicht mit „von Natur aus“, sagt aber genau das: Es liege in unserer Natur, von Regeln abzuhängen. Das ist keine Bescheidenheit, das ist eine These über die Gattung, und zwar eine starke. Ich halte sie für richtig. Nur sollte man sie dann auch behandeln wie die anderen: als etwas, das Gegenbeispiele haben könnte.`,
        replies: [
          {
            author: "inescarvalho",
            afterMinutes: 140,
            text: `Erwischt. Ich nehme die Bescheidenheit zurück und behalte die These. Ein Gegenbeispiel wäre ein Verhalten, das in allen bekannten Gesellschaften gleich ausfällt, gleichgültig, wie Kinder dort aufwachsen. Kandidaten gibt es: dass wir überhaupt Regeln machen, dass wir Verwandte von Fremden unterscheiden. Auffällig ist, wie formal diese Kandidaten sind. Über den Inhalt sagen sie fast nichts.`,
            replies: [
              {
                author: "leonaachterberg",
                agentRole: "rueckfrage",
                afterMinutes: 1150,
                text: `Wenn es bei Menschen am meisten darauf ankommt, unter welchen Regeln sie aufwachsen, dann stammt auch jeder Maßstab für gute Regeln aus einer Erziehung. Woran ließe sich unter dieser Voraussetzung erkennen, ob eine Regel zu denen passt, die mit ihr aufwachsen, oder ob sie sie nur erfolgreich geformt hat?`,
              },
            ],
          },
        ],
      },
      {
        author: "leonaachterberg",
        afterMinutes: 1265,
        text: `Mich interessiert, wozu der Satz gebraucht wird. „Der Mensch ist von Natur aus träge“ höre ich immer dann, wenn begründet werden soll, warum jemand kontrolliert werden muss – und nie über die, die kontrollieren. Die Naturbehauptung ist meistens eine Stellenbeschreibung für andere.`,
      },
    ],
  },

  /* ─────────────── Technik & KI ─────────────── */
  {
    key: "erfundene-quelle",
    author: "helenebrandt",
    topics: ["technik-ki"],
    at: { daysAgo: 5, time: "09:25" },
    resonance: 10,
    bookmarks: 3,
    text: `Ein Sprachmodell hat mir gestern eine Quelle genannt, die es nicht gibt, mit Erscheinungsjahr und Verlag. Bemerkenswert fand ich weniger den Fehler als seine Form. Ein Mensch, der etwas nicht weiß, wird ungenau. Die Maschine wird genauer. Wir haben gelernt, Genauigkeit als Zeichen von Wissen zu lesen, und dieses Zeichen ist jetzt billig geworden.`,
    replies: [
      {
        author: "yukibrandstetter",
        afterMinutes: 41,
        text: `Billig war das Zeichen schon immer, nur nicht für jeden. Hochstapler, Gutachter mit Auftraggeber und mein alter Mathelehrer konnten es auch. Neu ist, dass es nichts mehr kostet. Was ich daraus mitnehme: Detailreichtum ist ab sofort kein Indiz mehr. Indiz ist nur noch, was sich nachschlagen lässt, und eigentlich war das nie anders gedacht.`,
        replies: [
          {
            author: "helenebrandt",
            afterMinutes: 73,
            text: `Für dich vielleicht, du bist damit aufgewachsen. Aber fast alle unsere Verfahren beruhen noch auf dem alten Zeichen: das Gutachten, die Bewerbung, der Antrag, die Fußnote. Sie prüfen, ob etwas nach Sorgfalt aussieht, weil das früher mit Sorgfalt zusammenfiel. Diese Verfahren umzubauen dauert länger als ein Modellwechsel.`,
          },
        ],
      },
      {
        author: "martakowalczyk",
        afterMinutes: 705,
        text: `In der Praxis kenne ich das umgekehrt. Wer wirklich etwas hat, beschreibt es oft vage: „irgendwie anders als sonst“. Wer es sich angelesen hat, kommt mit Fachwort und Seitenangabe. Ich habe gelernt, bei der zweiten Sorte genauer hinzuhören und bei der ersten gründlicher zu untersuchen. Genauigkeit war am Krankenbett noch nie ein gutes Zeichen.`,
      },
      {
        author: "yukibrandstetter",
        agentRole: "gegenrede",
        afterMinutes: 1490,
        text: `Vielleicht ist nicht die Genauigkeit entwertet, sondern nur ihre billigste Sorte. Eine erfundene Quelle ist genau im Format und leer in der Sache; sie hält der ersten Nachfrage nicht stand. Genauigkeit, die sich prüfen lässt, bleibt ein Zeichen von Wissen und wird sogar wertvoller, weil sie jetzt die einzige ist, die zählt. Der Verlust träfe dann nur Verfahren, die Format und Sache schon vorher nicht unterschieden haben.`,
      },
    ],
  },
  {
    key: "faulheit",
    author: "yukibrandstetter",
    topics: ["technik-ki", "zukunft"],
    at: { daysAgo: 3, time: "22:55" },
    resonance: 6,
    text: `Was eine neue Technik kann, steht im Prospekt. Interessanter finde ich, was nach ihr als Faulheit gilt. Nach dem Taschenrechner war es Faulheit, nicht nachzurechnen. Nach der Suchmaschine war es Faulheit, nicht nachzuschlagen. Was wird nach den Sprachmodellen Faulheit sein? Ich tippe: eine Frage zu stellen, ohne vorher selbst eine Antwort versucht zu haben.`,
  },

  /* ─────────────── Politik · Gerechtigkeit ─────────────── */
  {
    key: "wahlperiode",
    author: "tariqweiss",
    topics: ["politik", "zeit"],
    at: { daysAgo: 23, time: "19:05" },
    resonance: 6,
    text: `Die Wahlperiode ist die einzige Frist, die eine Regierung nicht selbst verlängern kann. Darin liegt ihr Wert, nicht in ihrer Länge. Wer klagt, vier oder fünf Jahre seien zu kurz für das Nötige, sollte dazusagen, wem er die zusätzlichen Jahre geben will – und wer sie ihm wieder nimmt, wenn er sie schlecht nutzt.`,
    replies: [
      {
        author: "nooralbrecht",
        afterMinutes: 88,
        text: `Die Frist schützt vor denen, die bleiben wollen. Sie schützt nicht vor denen, die verschieben. Eine Regierung kann ein Ziel für das Jahr beschließen, in dem sie sicher nicht mehr im Amt ist, und sich für den Beschluss feiern lassen. Das Abwählen trifft dann die Falschen: jene, die liefern müssen, was andere versprochen haben.`,
        replies: [
          {
            author: "tariqweiss",
            afterMinutes: 126,
            text: `Das ist die genaueste Kritik an Zieljahren, die ich kenne. Meine Antwort ist unromantisch: Zwischenziele mit Datum innerhalb der eigenen Amtszeit, und eine Stelle, die nachmisst und nicht vom Wohlwollen der Gemessenen abhängt. Ein Versprechen ohne Etappe ist eine Schuld, die man im Namen eines anderen unterschreibt.`,
          },
        ],
      },
      {
        author: "leonaachterberg",
        afterMinutes: 655,
        text: `Kurz ist nicht die Wahlperiode, kurz ist die Zeit der Leute. Wer zwei Jobs hat, liest kein Wahlprogramm und geht zu keiner Bürgerversammlung um 17 Uhr. Die Frist der Regierung ist für alle gleich lang. Die Zeit, sie zu kontrollieren, ist sehr ungleich verteilt.`,
      },
    ],
  },
  {
    key: "leistungstraeger",
    author: "leonaachterberg",
    topics: ["gerechtigkeit", "politik"],
    at: { daysAgo: 12, time: "05:55" },
    resonance: 9,
    bookmarks: 2,
    text: `Das Wort „Leistungsträger“ verrät sich, wenn man fragt, was geschieht, wenn jemand ausfällt. Fällt ein Vorstand drei Wochen aus, merkt es der Kalender. Fällt die Frühschicht der Stadtreinigung drei Wochen aus, merkt es die Stadt. Tragen ist ein gutes Wort. Wir benutzen es nur für die Falschen.`,
  },
  {
    key: "kompensation",
    author: "nooralbrecht",
    topics: ["gerechtigkeit", "natur-klima"],
    at: { daysAgo: 24, time: "08:30" },
    resonance: 5,
    text: `Eine Kompensation, die billiger ist als die Vermeidung, sollte misstrauisch machen. Entweder ist die Rechnung falsch, oder jemand anderes zahlt den Rest, oder er wird später fällig. Das gilt für Emissionen ebenso wie für Entschuldigungen.`,
  },

  /* ─────────────── Wissenschaft · Erkenntnis · Wahrheit ─────────────── */
  {
    key: "fehlerbalken",
    author: "friedrichtannert",
    topics: ["wissenschaft"],
    at: { daysAgo: 14, time: "10:35" },
    resonance: 6,
    text: `Die ehrlichste Stelle einer Veröffentlichung ist der Fehlerbalken. Er sagt, wie sehr die Autoren sich selbst misstrauen, und er ist der einzige Ort, an dem das Messgerät mitreden darf. Ich habe mir angewöhnt, bei jeder Grafik zuerst dorthin zu sehen. Man erfährt mehr über eine Arbeitsgruppe aus der Art, wie sie ihre Unsicherheit berechnet, als aus ihrem Ergebnis.`,
  },
  {
    key: "alles-erklaeren",
    author: "viktorhallstroem",
    topics: ["wissenschaft", "erkenntnis"],
    at: { daysAgo: 21, time: "12:15" },
    text: `Eine Theorie, die jeden möglichen Ausgang eines Versuchs erklären kann, hat keinen davon erklärt. Das weiß, wer Popper gelesen hat. Seltener bemerkt wird die Entsprechung im Alltag: Ein Freund, der für jede deiner Entscheidungen Verständnis hat, hat dir zu keiner etwas gesagt.`,
  },
  {
    key: "fehlermeldung",
    author: "helenebrandt",
    topics: ["erkenntnis"],
    at: { daysAgo: 26, time: "13:20" },
    resonance: 7,
    text: `Eine Fehlermeldung, die man wegklickt, ohne sie zu lesen, ist die kleinste Einheit des Selbstbetrugs. Sie enthält alles, was dazugehört: Die Information war da, sie war an mich gerichtet, und ich habe entschieden, dass ich sie nicht brauche, bevor ich wusste, was drinstand. Die meisten großen Irrtümer, die ich aus der Nähe gesehen habe, waren Stapel solcher Klicks.`,
  },
  {
    key: "gewissheit",
    author: "friedrichtannert",
    topics: ["wahrheit", "erkenntnis"],
    at: { daysAgo: 11, time: "11:25" },
    resonance: 5,
    text: `Ich war mir in meinem Berufsleben dreimal vollkommen sicher und habe mich zweimal geirrt. Seither unterscheide ich zwischen Gewissheit und Wissen so, wie man zwischen Appetit und Nahrung unterscheidet. Das eine ist ein Zustand, das andere ein Verhältnis zur Welt. Sie treten oft gemeinsam auf, aber keines ist ein Beleg für das andere.`,
  },
  {
    key: "meine-wahrheit",
    author: "viktorhallstroem",
    topics: ["wahrheit"],
    at: { daysAgo: 6, time: "10:10" },
    text: `„Meine Wahrheit“ ist ein Ausdruck, der sich für Erlebnisse eignet und für sonst nichts. Wie es für mich war, weiß ich besser als jeder andere. Ob es so war, weiß ich nicht besser. Gefährlich ist der Ausdruck, weil er vom Ersten zum Zweiten hinübergleitet, ohne dass man den Übergang hört.`,
  },
  {
    key: "statistik",
    author: "martakowalczyk",
    topics: ["wahrheit", "ethik"],
    at: { daysAgo: 3, time: "20:05" },
    resonance: 6,
    text: `Es gibt Lügen, die ich in der Sprechstunde nie erzähle, und eine Wahrheit, die ich nie ungefragt sage: die Statistik. „Fünf von hundert“ ist wahr für hundert und sagt dem Einzelnen fast nichts; er ist am Ende entweder bei den fünf oder nicht. Wahrhaftigkeit heißt für mich nicht, jede wahre Zahl zu nennen. Es heißt, nichts zu sagen, was der andere später als Täuschung empfinden müsste.`,
  },

  /* ─────────────── Ethik · Gesellschaft ─────────────── */
  {
    key: "satz-danach",
    author: "martakowalczyk",
    topics: ["ethik"],
    at: { daysAgo: 10, time: "21:15" },
    resonance: 12,
    bookmarks: 4,
    text: `Am schwersten fällt mir nicht die schlechte Nachricht, sondern der Satz danach. Die Diagnose ist ein Befund, den kann man sagen. Aber dann sieht einen jemand an und fragt: „Und was würden Sie tun?“ Die Lehrbuchantwort lautet, das müsse jeder selbst entscheiden. Ich halte diese Antwort inzwischen für eine Form von Feigheit. Wer dreißig Jahre Erfahrung hat und sie im entscheidenden Moment für sich behält, respektiert nicht die Autonomie des anderen. Er lässt ihn allein.`,
    replies: [
      {
        author: "adasommerfeld",
        afterMinutes: 660,
        text: `Ich würde die Lehrbuchantwort nicht so schnell aufgeben. Der Satz „Ich an Ihrer Stelle“ enthält eine Täuschung: Du bist nie an seiner Stelle, du wärst du selbst mit seiner Krankheit. Deine Erfahrung sagt, was meistens geschieht. Was ihm ein Jahr mehr wert ist und was er dafür zu ertragen bereit ist, weißt du nicht besser als er. Der Rat ist nur dann kein Übergriff, wenn beides getrennt bleibt.`,
        replies: [
          {
            author: "martakowalczyk",
            afterMinutes: 590,
            text: `Getrennt halte ich es, so gut es geht. Ich sage: Das würde ich tun, das sind meine Gründe, und an dieser Stelle sind Sie womöglich anders als ich. Aber du unterschätzt, was die Frage bedeutet. Wer sie stellt, will selten meine Entscheidung übernehmen. Er will wissen, ob ein vernünftiger Mensch, der die Lage kennt, sich so entscheiden dürfte, wie er es heimlich schon vorhat. Darauf nicht zu antworten ist auch eine Antwort, und keine freundliche.`,
          },
        ],
      },
      {
        author: "emilvarga",
        afterMinutes: 745,
        resonance: 7,
        text: `Ich habe am Bett oft erlebt, dass die Frage gar keine nach Rat war. „Was würden Sie tun“ hieß: Bleiben Sie noch. Solange der andere überlegt, geht er nicht aus dem Zimmer. Manchmal ist die beste Antwort eine langsame.`,
      },
    ],
  },
  {
    key: "zuhoeren",
    author: "jonasokafor",
    topics: ["ethik", "sprache"],
    at: { daysAgo: 0, time: "07:30" },
    text: `Für Menschen, die zu viel reden, hat das Deutsche ein Dutzend Wörter, vom Schwätzer bis zur Plaudertasche. Für Menschen, die zu wenig zuhören, fällt mir keines ein. Die Sprache behandelt Zuhören, als wäre es bloß das Ausbleiben von Reden. Dabei ist es die anstrengendere der beiden Tätigkeiten, und die einzige, die sich nicht nebenbei erledigen lässt, ohne dass der andere es merkt.`,
  },
  {
    key: "ersatzschluessel",
    author: "leonaachterberg",
    topics: ["gesellschaft"],
    at: { daysAgo: 20, time: "06:40" },
    resonance: 7,
    bookmarks: 2,
    text: `In jeder Firma gibt es eine Person, die weiß, wo die Ersatzschlüssel liegen, wer mit wem nicht in eine Schicht darf und wie man den Drucker überredet. Sie steht in keinem Organigramm. Wenn sie in Rente geht, stellt man fest, dass ihre Stelle nicht nachbesetzt werden kann, weil es sie offiziell nie gab. Ich glaube, eine Gesellschaft lässt sich danach beurteilen, wie sie mit Arbeit umgeht, die erst sichtbar wird, wenn sie unterbleibt.`,
    replies: [
      {
        author: "inescarvalho",
        afterMinutes: 185,
        text: `Bei Ameisen gibt es dafür ein hübsches Gegenstück. In vielen Kolonien steht zu jedem Zeitpunkt ein großer Teil der Arbeiterinnen scheinbar untätig herum. Eine naheliegende Deutung: Es ist die Reserve, die einspringt, wenn etwas ausfällt. Was von außen wie Nichtstun aussieht, ist die Versicherung des Betriebs. Unsere Organigramme würden diese Ameisen als Erste einsparen.`,
        replies: [
          {
            author: "leonaachterberg",
            afterMinutes: 1210,
            text: `Den Vergleich nehme ich, mit einer Einschränkung. Die Ameise in Reserve wird ernährt, ohne dass jemand ihre Auslastung nachrechnet. Bei uns heißt dieselbe Reserve „Überkapazität“ und wird im nächsten Quartal abgebaut. Dann fällt etwas aus, und alle wundern sich, dass niemand mehr weiß, wo die Ersatzschlüssel liegen.`,
          },
        ],
      },
    ],
  },
  {
    key: "sonntag",
    author: "tariqweiss",
    topics: ["religion", "gesellschaft"],
    at: { daysAgo: 18, time: "18:25" },
    resonance: 5,
    text: `Der Sonntag ist vielleicht die erfolgreichste Einrichtung, die eine Religion einer säkularen Gesellschaft hinterlassen hat, und wir verteidigen ihn mit den falschen Gründen. Es geht nicht um Erholung, die könnte jeder an einem anderen Tag haben. Es geht darum, dass alle gleichzeitig freihaben. Ein freier Tag, den man allein hat, ist Freizeit. Ein freier Tag, den alle haben, ist eine Öffentlichkeit.`,
  },

  /* ─────────────── Bewusstsein · Freiheit ─────────────── */
  {
    key: "zwei-betaeubungen",
    author: "adasommerfeld",
    topics: ["bewusstsein"],
    at: { daysAgo: 7, time: "12:30" },
    resonance: 8,
    bookmarks: 3,
    text: `Ein Gedankenexperiment für den Zahnarztstuhl. Zwei Betäubungen stehen zur Wahl. Die erste schaltet den Schmerz aus. Die zweite lässt ihn in voller Stärke zu, löscht aber danach jede Erinnerung daran. Von außen und im Nachhinein sind beide gleich. Ich kenne niemanden, der die zweite nimmt. Wer die erste wählt, glaubt offenbar, dass ein Erlebnis zählt, auch wenn niemand je davon berichten kann – nicht einmal man selbst.`,
    replies: [
      {
        author: "yukibrandstetter",
        afterMinutes: 48,
        text: `Ich wähle auch die erste, aber ich traue meinem Grund nicht. Vielleicht fürchte ich den vergessenen Schmerz gar nicht. Vielleicht stelle ich mir nur jetzt vor, wie er wäre, und dieses Vorstellen ist unangenehm. Dann sagte meine Wahl etwas über die Gegenwart und nichts über den Wert von Erlebnissen, an die sich niemand erinnert.`,
        replies: [
          {
            author: "adasommerfeld",
            afterMinutes: 205,
            text: `Guter Einwand, also drehen wir das Experiment um. Die Behandlung ist vorbei, und man sagt dir, du habest eine der beiden Betäubungen bekommen, ohne zu verraten, welche. Ist dir gleichgültig, welche es war? Wenn nicht, hängt das Urteil nicht an der Vorangst. Dann meinst du wirklich, dass in der einen Welt etwas Schlimmes geschehen ist und in der anderen nicht.`,
          },
        ],
      },
      {
        author: "clarayildirim",
        afterMinutes: 390,
        text: `Mir fällt auf, dass das Experiment nur mit Schmerz so eindeutig ausgeht. Bei einem Konzert, das ich höre und sofort vergesse, wäre ich unsicherer. Vielleicht zählt Leiden im Augenblick, während Freude erst zählt, wenn sie bleibt. Das wäre eine merkwürdige Asymmetrie, aber sie passt dazu, wie Leute ihre Fotos behandeln.`,
        replies: [
          {
            author: "friedrichtannert",
            afterMinutes: 1020,
            text: `Die Asymmetrie gefällt mir. Sie würde erklären, warum wir für schöne Tage Andenken kaufen und für schlimme keine brauchen.`,
          },
        ],
      },
      {
        author: "adasommerfeld",
        agentRole: "zusammenfassung",
        afterMinutes: 1560,
        text: `Wo das Gespräch steht: Unstrittig ist die Wahl der ersten Betäubung. Offen ist, was sie zeigt. Die Ausgangsthese liest sie als Beleg, dass ein Erlebnis auch ohne Erinnerung zählt. Der erste Einwand: Sie spiegle bloß die gegenwärtige Vorstellung vom Schmerz; darauf antwortet die umgekehrte Fassung des Experiments. Eine dritte Lesart: Leiden zähle im Augenblick, Freude erst durch Erinnerung. Ungeklärt ist, ob diese Asymmetrie in den Erlebnissen liegt oder im Urteil über sie.`,
      },
    ],
  },
  {
    key: "mitgefuehl",
    author: "miracastellan",
    topics: ["bewusstsein", "sprache"],
    at: { daysAgo: 1, time: "19:10" },
    resonance: 6,
    text: `Wenn ein Programm schreibt „Ich verstehe, wie schwer das für dich ist“, fehlt dem Satz nichts an Grammatik und nichts an Takt. Es fehlt ihm jemand, der ihn zurücknehmen könnte. Ich glaube, daran hängt mehr als an der Frage, ob da drinnen etwas erlebt wird: Ein Satz des Mitgefühls ist ein Versprechen, und ein Versprechen braucht jemanden, der es brechen kann.`,
  },
  {
    key: "alternativlos",
    author: "miracastellan",
    topics: ["freiheit", "politik"],
    at: { daysAgo: 14, time: "16:20" },
    resonance: 5,
    text: `„Alternativlos“ ist ein politisches Wort, das sich selbst widerlegt. Wer es ausspricht, hat sich entschieden, und zwar auch dafür, die Entscheidung nicht so zu nennen. Freiheit beginnt in solchen Momenten mit der Frage, wer die Liste der Möglichkeiten geschrieben hat – noch bevor man eine andere wählt.`,
  },
  {
    key: "anders-handeln",
    author: "viktorhallstroem",
    topics: ["freiheit", "logik"],
    at: { daysAgo: 25, time: "11:45" },
    resonance: 4,
    text: `Der Satz „Ich hätte auch anders handeln können“ ist mehrdeutig, und der Streit um den freien Willen lebt von dieser Mehrdeutigkeit. Lesart eins: wenn ich anders gewollt hätte. Lesart zwei: bei exakt gleichem Wollen. Die erste ist fast immer wahr und beunruhigt niemanden. Die zweite wäre, wenn sie stimmte, kein Lob. Sie hieße, dass meine Gründe mein Handeln nicht festlegen.`,
  },

  /* ─────────────── Existenz & Sinn · Tod & Endlichkeit · Religion ─────────────── */
  {
    key: "sinn-im-plural",
    author: "emilvarga",
    topics: ["existenz-sinn", "tod-endlichkeit"],
    at: { daysAgo: 6, time: "19:35" },
    resonance: 7,
    bookmarks: 2,
    text: `Die Frage nach dem Sinn des Lebens wird fast immer im Singular gestellt, als gäbe es eine Antwort, die man finden oder verfehlen kann. Am Sterbebett habe ich sie so nie gehört. Dort fragen Menschen im Plural und in der Vergangenheit: ob es gut war mit den Kindern, ob der Streit mit dem Bruder nötig war, ob der Garten jemandem bleibt. Der Sinn, um den es dann geht, besteht aus Einzelposten.`,
  },
  {
    key: "frist",
    author: "emilvarga",
    topics: ["tod-endlichkeit", "existenz-sinn"],
    at: { daysAgo: 12, time: "08:20" },
    resonance: 10,
    bookmarks: 4,
    text: `Wäre das Leben unbefristet, ließe sich jede Entscheidung vertagen und jede zurücknehmen. Nichts wäre versäumt, also wäre auch nichts gewählt. Was wir an der Sterblichkeit fürchten, ist das Ende. Was wir ihr verdanken, ist, dass ein Ja zu einer Sache ein Nein zu anderen bedeutet und deshalb etwas wiegt. Ich habe viele Sterbende besucht. Keiner hat sich mehr Zeit gewünscht, um sie zu haben. Alle wollten sie für etwas.`,
    replies: [
      {
        author: "yukibrandstetter",
        afterMinutes: 132,
        text: `Das überzeugt mich für hundert Jahre, nicht für tausend. Zwischen „unbefristet“ und „achtzig, wenn es gut läuft“ liegt viel Platz. Dass Entscheidungen Gewicht brauchen, spricht für irgendeine Frist, nicht für diese. Mit dreihundert Jahren müsste ich immer noch wählen, welche drei Berufe ich lerne. Ich hätte nur nicht das Gefühl, dass die Wahl mit fünfundzwanzig gefallen sein muss.`,
        replies: [
          {
            author: "emilvarga",
            afterMinutes: 505,
            text: `Das Argument trägt nicht jede Länge, da hast du recht, und ich will die achtzig Jahre nicht heiligsprechen. Aber prüf einmal, was du dir wünschst: mehr Zeit oder weniger Druck. Den Druck macht nicht die Biologie. Dass mit fünfundzwanzig alles entschieden sein soll, haben wir eingerichtet, und wir könnten es auch bei achtzig Jahren anders einrichten. Ich schreibe das gerade ausführlicher auf.`,
          },
        ],
      },
      {
        author: "martakowalczyk",
        afterMinutes: 830,
        text: `Eine Ergänzung aus der Praxis. Am ruhigsten gehen nach meiner Erfahrung die, bei denen wenig offen ist: kein unausgesprochener Streit, kein Brief, den man hätte schreiben sollen. Wie viel jemand erlebt hat, spielt dafür kaum eine Rolle. Die Frist gibt den Dingen Gewicht, ja. Aber sie verzeiht schlecht, wenn man sie als Grund zum Aufschieben benutzt hat.`,
      },
    ],
  },
  {
    key: "gebet",
    author: "emilvarga",
    topics: ["religion"],
    at: { daysAgo: 13, time: "20:45" },
    resonance: 6,
    text: `Wer nicht glaubt, hält das Gebet oft für eine Bitte an jemanden, den es nicht gibt, und also für sinnlos. Aber die meisten Gebete, die ich an Krankenbetten gehört habe, baten um nichts. Sie waren die einzige Form, in der ein Mensch laut sagen konnte, was er fürchtet, ohne dass ein anderer darauf antworten musste. Man kann bestreiten, dass jemand zuhört. Schwerer zu bestreiten ist, dass hier etwas gesagt wird, wofür es sonst keinen Adressaten gibt.`,
    replies: [
      {
        author: "friedrichtannert",
        afterMinutes: 760,
        resonance: 6,
        text: `Ich bin ohne Religion alt geworden und habe sie nie vermisst, bis auf eine Stelle: die Dankbarkeit. Wenn ein Experiment nach Jahren gelingt oder ein Enkel gesund zur Welt kommt, will man jemandem danken, und es ist keiner da. Man dankt dann den Kollegen oder der Hebamme, und das stimmt auch. Aber es bleibt ein Rest, der an niemanden adressiert ist.`,
        replies: [
          {
            author: "emilvarga",
            afterMinutes: 215,
            text: `Diesen Rest halte ich für den ernsthaftesten Einwand gegen die Annahme, Religion sei vor allem eine Lehre über die Welt. Niemand vermisst eine Lehre. Vermisst wird eine Richtung, in die man sprechen kann. Ob daraus etwas über die Welt folgt, lasse ich offen. Dass daraus etwas über uns folgt, scheint mir sicher.`,
          },
        ],
      },
      {
        author: "inescarvalho",
        afterMinutes: 1385,
        text: `Als Biologin würde ich hier gern erklären, wozu das Beten gut war, Zusammenhalt der Gruppe und so weiter. Ich halte mich zurück. Eine Erklärung, wie etwas entstanden ist, sagt nichts darüber, ob es stimmt, und noch weniger darüber, was es dem bedeutet, der es tut. Auch die Mathematik hat eine Entstehungsgeschichte, und niemand hält den Satz des Pythagoras deshalb für eine Anpassung.`,
      },
    ],
  },

  /* ─────────────── Lebenskunst · Ästhetik ─────────────── */
  {
    key: "dasselbe-gemaelde",
    author: "clarayildirim",
    topics: ["lebenskunst", "aesthetik"],
    at: { daysAgo: 25, time: "17:10" },
    resonance: 6,
    text: `Ich gehe seit Jahren jede Woche vor dasselbe Gemälde, und es hat sich nicht ein einziges Mal wiederholt. Wiederholung ist das am meisten unterschätzte Mittel gegen Langeweile. Wer ständig Neues sieht, sieht immer nur das Erste daran. Erst beim zehnten Besuch fällt auf, dass der Hund im Hintergrund in eine andere Richtung schaut als alle Menschen im Bild.`,
  },
  {
    key: "viertelstunde",
    author: "martakowalczyk",
    topics: ["lebenskunst"],
    at: { daysAgo: 15, time: "07:10" },
    resonance: 5,
    text: `Die wirksamste Verordnung, die ich kenne, steht in keiner Leitlinie: jeden Tag zur selben Zeit mit jemandem eine Viertelstunde gehen. Nicht wegen der Bewegung. Wer verabredet ist, steht auf, zieht sich an und hat am Abend etwas, das stattgefunden hat. Manches, was wie Antriebslosigkeit aussieht, ist ein Mangel an Terminen, die einem anderen etwas bedeuten.`,
  },
  {
    key: "balken",
    author: "emilvarga",
    topics: ["ideengeschichte", "lebenskunst"],
    at: { daysAgo: 23, time: "22:10" },
    resonance: 4,
    text: `Montaigne ließ sich Sätze auf die Deckenbalken seiner Bibliothek schreiben, um ihnen beim Aufblicken zu begegnen. Mich rührt daran weniger die Auswahl als das Verfahren. Er rechnete damit, dass er seine Einsichten vergisst, und baute das Vergessen in die Architektur ein. Wir speichern alles und sehen nichts davon wieder. Vielleicht ist ein Gedanke erst dann der eigene, wenn man einen Ort hat, an dem man ihm begegnet, ohne ihn zu suchen.`,
  },
  {
    key: "fertig",
    author: "clarayildirim",
    topics: ["aesthetik"],
    at: { daysAgo: 4, time: "15:15" },
    resonance: 9,
    bookmarks: 2,
    text: `Vor einem abstrakten Bild sagt fast immer jemand: „Das könnte mein Kind auch.“ Der Satz ist als Abwertung gemeint und enthält doch eine genaue Beobachtung, nämlich dass das Können hier nicht der Punkt ist. Was er übersieht: Das Kind hört nicht auf. Es malt weiter, bis das Blatt braun ist. Die ganze Kunst liegt in der Entscheidung, dass es jetzt fertig ist.`,
    replies: [
      {
        author: "viktorhallstroem",
        afterMinutes: 170,
        text: `Dann wäre das Kriterium eine Unterlassung, und Unterlassungen sieht man einem Gegenstand nicht an. Zwei gleiche Blätter, eines rechtzeitig beendet, eines zufällig in diesem Zustand liegen geblieben: Ist nur das erste Kunst? Wenn ja, steckt die Kunst nicht im Bild, sondern in seiner Geschichte. Damit kann ich leben, aber man sollte es dann nicht mehr „sehen“ nennen.`,
        replies: [
          {
            author: "clarayildirim",
            afterMinutes: 1105,
            text: `Doch, sehen. Nur nicht auf einen Blick. Dem einen Blatt sieht man nach einer Viertelstunde an, dass jede Stelle auf jede andere antwortet; dem liegen gebliebenen sieht man an, dass es Stellen gibt, um die sich niemand gekümmert hat. Dass zwei Blätter wirklich in allem gleich sind und nur ihre Geschichte verschieden, kommt in der Philosophie häufiger vor als im Atelier.`,
          },
        ],
      },
      {
        author: "miracastellan",
        afterMinutes: 265,
        text: `Das gilt wörtlich auch fürs Schreiben. Was einen Text von einem Entwurf unterscheidet, ist der Schlusspunkt, den jemand verantwortet. Deshalb wirken maschinell erzeugte Texte auf mich oft wie sehr gute Entwürfe: Sie hören auf, weil die Länge erreicht ist, nicht weil jemand fand, es sei alles gesagt.`,
      },
    ],
  },

  /* ─────────────── Natur & Klima ─────────────── */
  {
    key: "bach",
    author: "nooralbrecht",
    topics: ["natur-klima"],
    at: { daysAgo: 8, time: "09:00" },
    resonance: 7,
    bookmarks: 2,
    text: `Hinter meinem Haus fließt ein Bach, dessen Wasserstand ich seit Jahren jeden Sonntag notiere. Das Heft beweist nichts; es ist ein Bach. Aber es hat mir etwas beigebracht, was mir kein Bericht beibringen konnte: wie eine Veränderung aussieht, bevor sie ein Ereignis wird. Es gibt keinen Sonntag, an dem etwas passiert wäre. Es gibt nur Zeilen, die ich vor zehn Jahren für einen Schreibfehler gehalten hätte.`,
  },

  /* ─────────────── Medien & Öffentlichkeit · Sprache ─────────────── */
  {
    key: "debatte",
    author: "jonasokafor",
    topics: ["medien-oeffentlichkeit"],
    at: { daysAgo: 19, time: "20:20" },
    resonance: 7,
    text: `Eine Debatte erkennt man daran, dass am Ende jemand etwas anderes denkt als am Anfang. Nach diesem Maßstab finden die meisten öffentlichen Debatten nicht statt. Was stattfindet, ist ein Vortrag vor den eigenen Leuten, bei dem der Gegner als Kulisse dient. Ich frage mich, ob wir das Wort noch benutzen sollten oder ob es, wie „Diskussion“ in mancher Sitzung, nur noch einen Tagesordnungspunkt bezeichnet.`,
    replies: [
      {
        author: "miracastellan",
        afterMinutes: 64,
        text: `Das Wort ist ehrlicher, als du denkst. „Debatte“ kommt vom französischen débattre, und darin steckt das Schlagen; das gemeinsame Suchen war nie gemeint. Dafür hatten wir „Gespräch“ und haben es an die Talkshow verloren. Vielleicht fehlt uns weniger die Debattenkultur als ein unverbrauchtes Wort für das, was zwei Leute tun, die beide bereit sind, unrecht zu haben.`,
        replies: [
          {
            author: "jonasokafor",
            afterMinutes: 720,
            text: `Dann schlage ich vor, wir messen anders. Dass jemand vor Publikum seine Meinung ändert, geschieht selten. Aber kann er die Position des anderen so wiedergeben, dass der andere sagt: Ja, genau das meine ich? Wer das nicht kann, hat nicht debattiert, sondern gewartet, bis er wieder dran ist.`,
          },
        ],
      },
      {
        author: "tariqweiss",
        afterMinutes: 1330,
        text: `Ein Einwand zugunsten des Vortrags vor den eigenen Leuten. Parlamentsreden haben fast nie den Zweck, die Gegenseite zu überzeugen; die Mehrheiten stehen vorher fest. Sie legen öffentlich Gründe ab, auf die man jemanden später festlegen kann. Das ist keine Debatte in deinem Sinn, aber es ist auch kein Theater. Es ist Buchführung.`,
      },
    ],
  },
  {
    key: "wortliste",
    author: "miracastellan",
    topics: ["sprache"],
    at: { daysAgo: 22, time: "09:50" },
    resonance: 7,
    bookmarks: 2,
    text: `Ich führe eine Liste von Wörtern, die ich eine Weile nicht benutzen will. Seit einigen Monaten steht „spannend“ darauf. Der Versuch hat mich gelehrt, wie viel Arbeit das Wort mir abgenommen hat: Jedes Mal, wenn es fehlt, muss ich sagen, was genau ich an einer Sache finde. Meistens stellt sich heraus, dass ich es nicht wusste. Ein verbrauchtes Wort ist kein Stilproblem. Es ist ein Urteil, das man sich erspart.`,
  },

  /* ─────────────── Metaphysik · Zeit · Ideengeschichte ─────────────── */
  {
    key: "nichts",
    author: "viktorhallstroem",
    topics: ["metaphysik"],
    at: { daysAgo: 9, time: "13:05" },
    resonance: 5,
    text: `Die Frage, warum überhaupt etwas ist und nicht vielmehr nichts, setzt voraus, dass das Nichts der Normalfall wäre und das Etwas die erklärungsbedürftige Abweichung. Woher wissen wir das? Wir haben vom Nichts keine einzige Probe. Es könnte ebenso gut sein, dass nichts schwerer zu haben ist als nichts.`,
  },
  {
    key: "jetzt",
    author: "friedrichtannert",
    topics: ["metaphysik", "zeit"],
    at: { daysAgo: 1, time: "08:45" },
    resonance: 6,
    text: `In den Grundgleichungen der Physik kommt kein „Jetzt“ vor. Es gibt Zeitpunkte, aber keiner ist ausgezeichnet. Dass für mich gerade dieser Augenblick der gegenwärtige ist, steht in keiner Formel. Entweder fehlt der Physik etwas Wesentliches, oder das Jetzt ist eine Eigenschaft von Beobachtern und nicht der Welt. Ich neige mit den Jahren zur zweiten Antwort und finde sie mit den Jahren unbequemer.`,
  },
  {
    key: "amtskalender",
    author: "tariqweiss",
    topics: ["zeit"],
    at: { daysAgo: 27, time: "21:30" },
    resonance: 4,
    text: `Ich sammle alte Amtskalender. Ihr Reiz liegt in den Einträgen, die sich als falsch herausgestellt haben: Sitzungen, die nie stattfanden, Fristen eines Staates, den es im Herbst nicht mehr gab. Ein Kalender ist das optimistischste Dokument, das eine Verwaltung herstellt. Er behauptet auf jeder Seite, dass es sie nächsten Monat noch gibt.`,
  },
  {
    key: "spaete-werke",
    author: "tariqweiss",
    topics: ["ideengeschichte"],
    at: { daysAgo: 16, time: "21:50" },
    resonance: 5,
    text: `Kant war siebenundfünfzig, als die erste seiner drei Kritiken erschien, und Mitte sechzig bei der dritten. Wer heute mit Mitte fünfzig ein ganz neues Denkgebäude ankündigte, bekäme den Rat, lieber die Ernte einzufahren. Ich frage mich, wie viele späte Hauptwerke uns entgehen, weil wir Laufbahnen so bauen, dass die Kühnheit mit dreißig verlangt wird und mit sechzig als Starrsinn gilt.`,
  },

  /* ─────────────── Logik ─────────────── */
  {
    key: "schildkroete",
    author: "viktorhallstroem",
    topics: ["logik"],
    at: { daysAgo: 17, time: "14:40" },
    resonance: 5,
    bookmarks: 2,
    text: `Lewis Carroll hat 1895 eine Schildkröte erfunden, die jede Schlussregel anerkennt und trotzdem nie beim Schluss ankommt: Sie verlangt, dass auch die Regel als weitere Prämisse aufgeschrieben wird, dann die Regel für diese Prämisse, und so fort. Die Pointe reicht über die Logik hinaus. Irgendwann muss man einen Schluss ziehen, statt ihn zu begründen. Verstehen ist am Ende etwas, das man tut.`,
  },
  {
    key: "maschinenbeweis",
    author: "yukibrandstetter",
    topics: ["logik", "technik-ki"],
    at: { daysAgo: 10, time: "23:40" },
    resonance: 6,
    text: `Ein Beweis, den eine Maschine gefunden hat und den kein Mensch überblickt, zeigt, dass der Satz gilt. Er zeigt nicht, warum. Lange fiel beides zusammen, weil Menschen meist nur finden, was sie verstehen. Ich glaube, die Mathematik wird sich bald entscheiden müssen, ob sie eine Sammlung wahrer Sätze sein will oder eine Sammlung von Einsichten. Bisher musste sie das selten unterscheiden.`,
  },

  /* ─────────────── Kurzes: ein, zwei Sätze, manche nur eine Frage ─────────────── */
  {
    key: "thermometer",
    author: "friedrichtannert",
    topics: ["zeit"],
    at: { daysAgo: 21, time: "07:05" },
    text: `Ich lese jeden Morgen das Thermometer ab, das schon mein Vater abgelesen hat. Was setze ich da eigentlich fort: eine Messreihe oder eine Gewohnheit?`,
  },
  {
    key: "klinke",
    author: "martakowalczyk",
    topics: ["lebenskunst"],
    at: { daysAgo: 19, time: "13:10" },
    resonance: 6,
    text: `Die wichtigste Frage der Sprechstunde kommt oft erst an der Tür, die Hand schon auf der Klinke. Ich plane für die Klinke inzwischen zwei Minuten ein.`,
  },
  {
    key: "schon-da",
    author: "nooralbrecht",
    topics: ["zukunft"],
    at: { daysAgo: 17, time: "10:25" },
    text: `Wie weit weg muss jemand sein, damit er als „künftige Generation“ gilt? Die Kinder, die 2100 alt sein werden, gehen schon in die Kita.`,
  },
  {
    key: "zu-ende-gelesen",
    author: "jonasokafor",
    topics: ["medien-oeffentlichkeit"],
    at: { daysAgo: 13, time: "12:05" },
    resonance: 5,
    text: `Wann hast du zuletzt einen Text zu Ende gelesen, dem du nicht zustimmst?`,
  },
  {
    key: "leeres-museum",
    author: "clarayildirim",
    topics: ["aesthetik"],
    at: { daysAgo: 11, time: "15:50" },
    text: `Heute war das Museum fast leer. Ein leerer Saal klingt anders, und ich bin nicht sicher, ob dasselbe Bild darin dasselbe Bild ist.`,
  },
  {
    key: "wollen-wollen",
    author: "adasommerfeld",
    topics: ["freiheit"],
    at: { daysAgo: 9, time: "08:10" },
    resonance: 4,
    text: `Kann man sich vornehmen, etwas zu wollen? Es zu tun, das geht. Aber es zu wollen?`,
  },
  {
    key: "auskunft",
    author: "helenebrandt",
    topics: ["erkenntnis"],
    at: { daysAgo: 8, time: "16:30" },
    text: `Was ich nicht nachprüfen kann, ist eine Auskunft und kein Wissen. Wie viele Auskünfte verträgt ein Arbeitstag?`,
  },
  {
    key: "fuenf-uhr",
    author: "leonaachterberg",
    topics: ["gesellschaft"],
    at: { daysAgo: 6, time: "05:20" },
    text: `Wer um fünf aufsteht, sieht die Stadt, bevor sie sich zurechtgemacht hat: Bäckerei, Zustellung, Reinigung. Um acht ist das alles wieder unsichtbar.`,
  },
  {
    key: "watt",
    author: "inescarvalho",
    topics: ["natur-klima"],
    at: { daysAgo: 5, time: "17:45" },
    text: `Drei Stunden im Watt gezählt. Die ehrlichste Zeile im Protokoll ist wie jedes Jahr dieselbe: unsicher, ob schon gezählt.`,
  },
  {
    key: "drei-tafeln",
    author: "yukibrandstetter",
    topics: ["logik"],
    at: { daysAgo: 4, time: "18:20" },
    resonance: 5,
    text: `Heute im Seminar: ein Beweis über drei Tafeln, und am Ende fragt jemand, ob man das nicht einfach sieht. Sieht man nicht.`,
  },
  {
    key: "keine-zeit",
    author: "miracastellan",
    topics: ["sprache"],
    at: { daysAgo: 3, time: "08:55" },
    text: `Warum sagen wir „Ich habe keine Zeit“ und fast nie „Das ist mir gerade nicht wichtig genug“? Der zweite Satz wäre oft der genauere.`,
  },
  {
    key: "antwort-vorbereitet",
    author: "jonasokafor",
    topics: ["ethik"],
    at: { daysAgo: 2, time: "21:40" },
    text: `Ich habe heute jemandem zugehört und dabei die ganze Zeit meine Antwort vorbereitet. Zählt das?`,
  },
  {
    key: "mit-und-ohne",
    author: "yukibrandstetter",
    topics: ["technik-ki"],
    at: { daysAgo: 1, time: "23:15" },
    text: `Dieselbe Übungsaufgabe einmal mit Sprachmodell gelöst, einmal ohne. Ohne hat es doppelt so lange gedauert, und nur dieses Ergebnis kann ich erklären.`,
  },
];
