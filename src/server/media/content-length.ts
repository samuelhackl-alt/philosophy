import "server-only";

import { ServerResponse } from "node:http";

/**
 * Sorgt dafür, dass Aufnahmen mit dem Kopf `Content-Length` hinausgehen.
 *
 * Warum es das braucht: Next.js entfernt `Content-Length` aus jeder Antwort eines Route Handlers
 * (node_modules/next/dist/server/send-response.js, FORBIDDEN_HEADERS). Ohne die Länge sendet Node
 * den Körper in Stücken (`Transfer-Encoding: chunked`) – auch die Antwort 206 auf eine
 * Bereichsanfrage. Chromium spielt das ab. Safari auf iPhone und Mac, das erste Ziel dieser
 * Plattform, fragt Aufnahmen in Bereichen ab und rechnet dabei mit der Länge; Abspieler sind dafür
 * bekannt, ohne sie das Springen zu verweigern.
 *
 * Wie es geht: Die Auslieferung (`./serve`) schreibt die genaue Länge des Körpers in den eigenen
 * Kopf `X-Media-Length`, den Next.js durchlässt. Unmittelbar bevor Node die Kopfzeilen absendet
 * (`writeHead`), wird daraus `Content-Length`, und der eigene Kopf verschwindet. Antworten ohne
 * diesen Kopf bleiben unberührt. Die Antworten tragen außerdem `Cache-Control: no-transform`,
 * damit unterwegs niemand den Körper komprimiert und die Länge dann nicht mehr stimmt.
 *
 * Eingerichtet wird das einmal je Serverprozess aus `src/instrumentation.ts`.
 */
export const MEDIA_LENGTH_HEADER = "X-Media-Length";

const globalStore = globalThis as typeof globalThis & { __thinkleContentLength?: boolean };

export function installMediaContentLength(): void {
  if (globalStore.__thinkleContentLength) return;
  globalStore.__thinkleContentLength = true;

  const writeHead = ServerResponse.prototype.writeHead as (this: ServerResponse, ...args: unknown[]) => ServerResponse;
  ServerResponse.prototype.writeHead = function patchedWriteHead(this: ServerResponse, ...args: unknown[]) {
    const marked = this.headersSent ? undefined : this.getHeader(MEDIA_LENGTH_HEADER);
    if (marked !== undefined) {
      this.removeHeader(MEDIA_LENGTH_HEADER);
      const length = typeof marked === "number" ? String(marked) : marked;
      // Nur eine saubere Zahl wird zur Länge; alles andere fällt einfach weg.
      if (typeof length === "string" && /^\d{1,15}$/.test(length)) {
        this.removeHeader("Transfer-Encoding");
        this.setHeader("Content-Length", length);
      }
    }
    return writeHead.apply(this, args);
  } as typeof ServerResponse.prototype.writeHead;
}
