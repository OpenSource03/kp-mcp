import { describe, expect, it } from "vitest";
import { fold, foldedTokens, htmlToText, parseSrNumber, stripYearDot } from "../../src/kp/text.js";

describe("fold", () => {
  it("drops case and Serbian diacritics", () => {
    expect(fold("Frižider ČĆŠŽ")).toBe("frizider ccsz");
    expect(fold("Đubrivo")).toBe("djubrivo");
    expect(foldedTokens("RTX-3090, Kuleri!")).toEqual(["rtx", "3090", "kuleri"]);
  });
});

describe("parseSrNumber", () => {
  it.each([
    ["220.000 km", 220000],
    ["1.598 cm³", 1598],
    ["2015.", 2015],
    ["105 KS", 105],
    ["25KS (18kW)", 25],
    ["4,66 x 1,80 x 1,45 m", 4.66],
    ["2.0", 2],
    ["1.5  Jednoiposoban", 1.5],
    ["146.660", 146660],
    ["54 m²", 54],
  ])("%s -> %d", (input, expected) => {
    expect(parseSrNumber(input)).toBe(expected);
  });

  it("returns null without digits", () => {
    expect(parseSrNumber("Kontakt")).toBeNull();
  });
});

describe("htmlToText", () => {
  it("keeps paragraphs and breaks, decodes entities, strips tags", () => {
    expect(htmlToText("<p>Prvi<br>drugi &amp; <b>treći</b></p><p>Novi&nbsp;pasus &#8364;</p>"))
      .toBe("Prvi\ndrugi & treći\n\nNovi pasus €");
  });

  it("drops numeric entities that are not valid code points instead of throwing", () => {
    expect(htmlToText("a&#99999999;b&#xD800;c&#x110000;d&#0;e&#65;")).toBe("abcdeA");
  });

  it("strips the year dot only on bare years", () => {
    expect(stripYearDot("2015.")).toBe("2015");
    expect(stripYearDot("do 09. 2027.")).toBe("do 09. 2027.");
  });
});
