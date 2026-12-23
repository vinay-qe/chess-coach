import test from "node:test";
import assert from "node:assert/strict";
import {
  detectCountryCode,
  getFederationMetaForCountry,
  getFederationProfileUrl,
  isSupportedFederation,
} from "./federation.ts";

test("detectCountryCode obeys header > timezone > locale > INTL priority", () => {
  assert.equal(
    detectCountryCode({
      headerCountry: "gb",
      timeZone: "America/Toronto",
      locale: "en-US",
    }),
    "GB",
  );
  assert.equal(
    detectCountryCode({
      headerCountry: "XX",
      timeZone: "America/Toronto",
      locale: "en-US",
    }),
    "CA",
  );
  assert.equal(
    detectCountryCode({
      timeZone: "America/New_York",
      locale: "en-GB",
    }),
    "US",
  );
  assert.equal(
    detectCountryCode({
      timeZone: "Europe/London",
    }),
    "GB",
  );
  assert.equal(
    detectCountryCode({
      locale: "en-CA,en;q=0.9",
    }),
    "CA",
  );
  assert.equal(detectCountryCode({}), "INTL");
});

test("getFederationMetaForCountry maps CA/US/GB and defaults globally to FIDE", () => {
  assert.equal(getFederationMetaForCountry("CA").domesticFederation, "CFC");
  assert.equal(getFederationMetaForCountry("CA").primaryFederation, "CFC");
  assert.equal(getFederationMetaForCountry("US").domesticFederation, "USCF");
  assert.equal(getFederationMetaForCountry("US").primaryFederation, "USCF");
  assert.equal(getFederationMetaForCountry("GB").domesticFederation, "ECF");
  assert.equal(getFederationMetaForCountry("GB").primaryFederation, "ECF");
  assert.equal(getFederationMetaForCountry("IN").domesticFederation, null);
  assert.equal(getFederationMetaForCountry("IN").primaryFederation, "FIDE");
  assert.equal(getFederationMetaForCountry("INTL").domesticFederation, null);
  assert.equal(getFederationMetaForCountry("INTL").primaryFederation, "FIDE");
});

test("getFederationProfileUrl formats valid IDs and rejects empty/unsafe IDs", () => {
  assert.equal(
    getFederationProfileUrl("CFC", "176542"),
    "https://www.chess.ca/en/ratings/p/?id=176542",
  );
  assert.equal(
    getFederationProfileUrl("USCF", "12345678"),
    "https://www.uschess.org/msa/MbrDtlMain.php?12345678",
  );
  assert.equal(
    getFederationProfileUrl("ECF", "123456A"),
    "https://www.ecfrating.org.uk/v2/new/player.php?ECF_code=123456A",
  );
  assert.equal(
    getFederationProfileUrl("FIDE", "1503014"),
    "https://ratings.fide.com/profile/1503014",
  );
  assert.equal(getFederationProfileUrl("FIDE", ""), null);
  assert.equal(getFederationProfileUrl("FIDE", "123?evil=1"), null);
  assert.equal(isSupportedFederation("USCF"), true);
  assert.equal(isSupportedFederation("ECF"), true);
  assert.equal(isSupportedFederation("XYZ"), false);
});
