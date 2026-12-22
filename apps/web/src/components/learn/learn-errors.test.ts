import { describe, expect, it } from "vitest";
import { LearnApiError } from "@/lib/learn-api";
import arMessages from "../../../messages/ar.json";
import enMessages from "../../../messages/en.json";
import {
  LEARN_ERROR_KEYS,
  RECEIPT_MAX_MB,
  learnError,
  receiptProblem,
  type LearnErrorKey,
} from "./learn-errors";

/**
 * What a learner reads when the site refuses something (docs/lms/v1 BACKLOG V1-08).
 *
 * The rule under test: a refusal is read in the site's language and says what to do next, and the
 * API's own English sentence never reaches the page, whether or not the refusal has a code.
 */

type Tree = { [key: string]: string | Tree };

function lookup(tree: Tree, key: string): string | undefined {
  const found = key
    .split(".")
    .reduce<string | Tree | undefined>(
      (node, part) => (node && typeof node === "object" ? node[part] : undefined),
      tree,
    );
  return typeof found === "string" ? found : undefined;
}

/** A translator over one message file, with next-intl's `{name}` placeholders filled in. */
function translator(tree: Tree) {
  return (key: LearnErrorKey, values: Record<string, string | number> = {}): string => {
    const text = lookup(tree, key);
    if (text === undefined) throw new Error(`missing message: learn.${key}`);
    return text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? `{${name}}`));
  };
}

const AR = arMessages.learn as unknown as Tree;
const EN = enMessages.learn as unknown as Tree;
const ar = translator(AR);
const en = translator(EN);

const SERVER_SENTENCE = "The server's own English sentence.";
const refusal = (status: number, body: Record<string, unknown> = {}) =>
  new LearnApiError(status, SERVER_SENTENCE, { message: SERVER_SENTENCE, ...body });

describe("the lines for a refusal", () => {
  it.each(Object.entries(LEARN_ERROR_KEYS))(
    "has Arabic and English text for %s",
    (code, key) => {
      const arabic = lookup(AR, key);
      const english = lookup(EN, key);

      expect(arabic, `learn.${key} in ar.json`).toBeTruthy();
      expect(english, `learn.${key} in en.json`).toBeTruthy();
      // The Arabic line is Arabic, not the English one copied over.
      expect(arabic).toMatch(/[\u0600-\u06FF]/);
      expect(arabic).not.toEqual(english);
      // Plain copy: no exclamation marks.
      expect(arabic).not.toMatch(/[!！]/);
      expect(english).not.toMatch(/!/);

      expect(learnError(refusal(422, { code }), ar)).not.toContain(SERVER_SENTENCE);
      expect(learnError(refusal(422, { code }), ar)).toMatch(/[\u0600-\u06FF]/);
    },
  );

  it("has the fallback lines in both languages", () => {
    for (const key of ["errors.generic", "errors.network", "errors.tooMany"] as const) {
      expect(lookup(AR, key), `learn.${key} in ar.json`).toBeTruthy();
      expect(lookup(EN, key), `learn.${key} in en.json`).toBeTruthy();
    }
  });
});

describe("learnError", () => {
  it("says what to do next for the refusals a learner meets on the way to a course", () => {
    expect(learnError(refusal(422, { code: "email_taken" }), ar)).toBe(
      lookup(AR, "errors.emailTaken"),
    );
    expect(learnError(refusal(422, { code: "code_used_up" }), en)).toBe(
      lookup(EN, "errors.codeUsedUp"),
    );
    expect(learnError(refusal(403, { code: "access_revoked" }), ar)).toBe(
      lookup(AR, "errors.accessRevoked"),
    );
  });

  it("never prints the server's sentence for a code it does not know", () => {
    const line = learnError(refusal(422, { code: "something_new" }), ar);

    expect(line).toBe(lookup(AR, "errors.generic"));
    expect(line).not.toContain(SERVER_SENTENCE);
  });

  it("never prints the server's sentence for a refusal without a code", () => {
    expect(learnError(refusal(422, { errors: { code: [SERVER_SENTENCE] } }), ar)).toBe(
      lookup(AR, "errors.generic"),
    );
    expect(learnError(refusal(500), en)).toBe(lookup(EN, "errors.generic"));
  });

  it("uses the screen's own line when the refusal has none", () => {
    const screenLine = "تعذّر فتح صفحة الدفع.";

    expect(learnError(refusal(500), ar, screenLine)).toBe(screenLine);
    expect(learnError(new Error("boom"), ar, screenLine)).toBe(screenLine);
    // A refusal with a line of its own still wins over the screen's.
    expect(learnError(refusal(422, { code: "no_payment_method" }), ar, screenLine)).toBe(
      lookup(AR, "errors.noPaymentMethod"),
    );
  });

  it("tells a dropped connection apart from a refusal", () => {
    expect(learnError(new TypeError("Failed to fetch"), ar)).toBe(lookup(AR, "errors.network"));
    expect(learnError(new TypeError("Failed to fetch"), en, "unused")).toBe(
      lookup(EN, "errors.network"),
    );
  });

  it("reads the status when there is no code", () => {
    expect(learnError(refusal(401), ar)).toBe(lookup(AR, "errors.signInRequired"));
    expect(learnError(refusal(429), ar)).toBe(lookup(AR, "errors.tooMany"));
    // The web server refused the upload before the API saw it.
    expect(learnError(new LearnApiError(413, "Request Entity Too Large", null), ar)).toContain(
      String(RECEIPT_MAX_MB),
    );
  });

  it("puts the order number and the size limit into the line", () => {
    expect(
      learnError(refusal(409, { code: "order_replaced", order_number: "ORD-2025-000007" }), ar),
    ).toContain("ORD-2025-000007");
    expect(learnError(refusal(422, { code: "receipt_too_large", max_mb: 8 }), en)).toContain(
      "8 MB",
    );
    expect(learnError(refusal(422, { code: "receipt_too_large", max_mb: 8 }), ar)).toContain("8");
  });
});

describe("receiptProblem", () => {
  const MB = 1024 * 1024;

  it("accepts a photo or a PDF within the limit", () => {
    expect(receiptProblem({ name: "transfer.JPG", size: 2 * MB })).toBeNull();
    expect(receiptProblem({ name: "receipt.pdf", size: RECEIPT_MAX_MB * MB })).toBeNull();
    expect(receiptProblem({ name: "IMG_0042.heic", size: MB })).toBeNull();
  });

  it("refuses a file over the limit before it is sent", () => {
    expect(receiptProblem({ name: "transfer.png", size: RECEIPT_MAX_MB * MB + 1 })).toBe(
      "receipt_too_large",
    );
  });

  it("refuses a file that is not a photo or a PDF", () => {
    expect(receiptProblem({ name: "transfer.docx", size: MB })).toBe("receipt_wrong_type");
    expect(receiptProblem({ name: "screen-recording.mp4", size: MB })).toBe("receipt_wrong_type");
    expect(receiptProblem({ name: "noextension", size: MB })).toBe("receipt_wrong_type");
  });

  it("is never stricter than the API: a photo the browser names oddly still goes", () => {
    expect(receiptProblem({ name: "image", size: MB, type: "image/jpeg" })).toBeNull();
    expect(receiptProblem({ name: "scan.jfif", size: MB, type: "image/jpeg" })).toBeNull();
  });
});
