import { z } from "zod";

import "@/lib/zod-config";

/**
 * Das Feld „Position“ im Themen-Formular der Moderation, so wie es aus dem Formular kommt (Text):
 * leer (das Thema kommt ans Ende) oder eine ganze Zahl ab 0. Eine einzelne Regel mit eigenem Satz –
 * eine Vereinigung aus „leer“ und „Zahl“ meldete bei „-1“ nur zods englisches „Invalid input“.
 */
export const topicPositionField = z.string().regex(/^\d{0,4}$/, "Die Position ist eine ganze Zahl ab 0.");
