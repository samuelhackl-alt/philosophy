import { describe, expect, it } from "vitest";

import { AVATAR_SIZE, centeredSquare, deviceHint, firstParam, tidyUsername, withNext } from "@/components/account/logic";

describe("withNext", () => {
  it("hängt das Ziel nur an, wenn es eines gibt", () => {
    expect(withNext("/registrieren", "/")).toBe("/registrieren");
    expect(withNext("/registrieren", "")).toBe("/registrieren");
    expect(withNext("/registrieren", null)).toBe("/registrieren");
    expect(withNext("/anmelden", "/t/abc?x=1#y")).toBe("/anmelden?weiter=%2Ft%2Fabc%3Fx%3D1%23y");
  });
});

describe("firstParam", () => {
  it("nimmt den ersten Wert", () => {
    expect(firstParam(undefined)).toBe("");
    expect(firstParam("/neu")).toBe("/neu");
    expect(firstParam(["/a", "/b"])).toBe("/a");
    expect(firstParam([])).toBe("");
  });
});

describe("centeredSquare", () => {
  it("schneidet Querformat links und rechts ab", () => {
    expect(centeredSquare(900, 600)).toEqual({ sx: 150, sy: 0, side: 600 });
  });
  it("schneidet Hochformat oben und unten ab", () => {
    expect(centeredSquare(3024, 4032)).toEqual({ sx: 0, sy: 504, side: 3024 });
  });
  it("lässt ein Quadrat, wie es ist, und verkraftet leere Bilder", () => {
    expect(centeredSquare(256, 256)).toEqual({ sx: 0, sy: 0, side: 256 });
    expect(centeredSquare(0, 0).side).toBe(0);
    expect(AVATAR_SIZE).toBe(256);
  });
});

describe("deviceHint", () => {
  const cases: [string, string][] = [
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1", "Safari auf iPhone"],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0 Mobile/15E148 Safari/604.1", "Chrome auf iPhone"],
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15", "Safari auf Mac"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.0.0", "Edge auf Windows"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0", "Firefox auf Linux"],
    ["Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36", "Chrome auf Android"],
    ["Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/24.0 Chrome/117.0.0.0 Mobile Safari/537.36", "Samsung Internet auf Android"],
  ];
  it.each(cases)("%s", (userAgent, expected) => {
    expect(deviceHint(userAgent)).toBe(expected);
  });
  it("bleibt ehrlich, wenn nichts zu erkennen ist", () => {
    expect(deviceHint("")).toBe("Unbekanntes Gerät");
    expect(deviceHint(null)).toBe("Unbekanntes Gerät");
    expect(deviceHint("curl/8.5.0")).toBe("Unbekanntes Gerät");
  });
});

describe("tidyUsername", () => {
  it("macht klein, entfernt @ und ersetzt Leerzeichen", () => {
    expect(tidyUsername("  @Helene Brandt ")).toBe("helene_brandt");
    expect(tidyUsername("jörg")).toBe("jörg");
  });
});
