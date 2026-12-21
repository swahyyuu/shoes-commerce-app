import { describe, expect, it } from "vitest";
import {
  clearAllCustomerDrafts,
  readDraft,
  sanitizeDraftPayload,
  writeDraft,
  type StorageLike,
} from "@customer/data/draftStorage";

function createMemoryStorage(): StorageLike & { dump: () => Record<string, string> } {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      data.set(k, v);
    },
    removeItem: (k) => {
      data.delete(k);
    },
    dump: () => Object.fromEntries(data.entries()),
  };
}

describe("non-sensitive refresh-safe draft storage", () => {
  it("strips PINs, OTPs, passwords, secrets, tokens, cookies, and passkeys recursively", () => {
    const dirty = {
      couponCode: "ALPHA10",
      note: "Double box please",
      pin: "482917",
      otpCode: "112233",
      password: "do-not-store",
      sessionToken: "tok_secret",
      nested: {
        city: "Jakarta",
        authHeader: "Bearer xyz",
        cookie: "sid=123",
        totpSecret: "BASE32",
        passkeyPrivate: "pem",
      },
      items: [{ variantId: "var_1", qty: 2, cardCvv: "999" }],
    };

    const clean = sanitizeDraftPayload(dirty) as Record<string, unknown>;
    expect(clean).toEqual({
      couponCode: "ALPHA10",
      note: "Double box please",
      nested: { city: "Jakarta" },
      items: [{ variantId: "var_1", qty: 2 }],
    });
  });

  it("round-trips non-sensitive drafts and clears all keys on logout", () => {
    const mem = createMemoryStorage();
    writeDraft(
      "checkout",
      {
        addressId: "adr_1",
        courierTierId: "ctr_1",
        paymentChannel: "gopay",
        couponCode: "ALPHA10",
        pin: "482917",
        otp: "123456",
        token: "never-persist",
      },
      mem
    );

    const raw = JSON.stringify(mem.dump());
    expect(raw).not.toContain("482917");
    expect(raw).not.toContain("123456");
    expect(raw).not.toContain("never-persist");

    const restored = readDraft("checkout", null, mem);
    expect(restored).toEqual({
      addressId: "adr_1",
      courierTierId: "ctr_1",
      paymentChannel: "gopay",
      couponCode: "ALPHA10",
    });

    writeDraft("chatDraft", "Is EU 42 wide-foot friendly?", mem);
    expect(readDraft("chatDraft", "", mem)).toBe("Is EU 42 wide-foot friendly?");

    clearAllCustomerDrafts(mem);
    expect(mem.dump()).toEqual({});
  });
});
