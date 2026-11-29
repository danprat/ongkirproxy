import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  generateClientApiKey,
  hashApiKey,
  maskSecret,
  signSessionToken,
  verifySessionToken,
} from "@/lib/crypto";

describe("crypto helpers", () => {
  it("encrypts and decrypts secrets round-trip with AES-256-GCM", () => {
    const keyHex = "a".repeat(64);
    const secret = "rk_live_super_secret_123456789";
    const encrypted = encryptSecret(secret, keyHex);

    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain(secret);
    expect(decryptSecret(encrypted, keyHex)).toBe(secret);
  });

  it("rejects tampered ciphertext", () => {
    const keyHex = "b".repeat(64);
    const encrypted = encryptSecret("biteship_live_987654321", keyHex);
    const parts = encrypted.split(":");
    parts[3] = parts[3].slice(0, -2) + "XX";
    expect(() => decryptSecret(parts.join(":"), keyHex)).toThrow();
  });

  it("masks secrets safely without exposing middle characters", () => {
    expect(maskSecret("rk_live_abcdefgh9f2a")).toBe("rk_live_••••9f2a");
    expect(maskSecret("short")).toBe("sh••••");
  });

  it("generates unique client API keys with matching SHA-256 hash", () => {
    const k1 = generateClientApiKey();
    const k2 = generateClientApiKey();
    expect(k1.plaintext.startsWith("ongkir_live_")).toBe(true);
    expect(k1.plaintext).not.toBe(k2.plaintext);
    expect(hashApiKey(k1.plaintext)).toBe(k1.hash);
  });

  it("signs and verifies admin session tokens", () => {
    const secret = "unit-test-secret";
    const token = signSessionToken({ email: "admin@test.local", role: "admin" }, secret, 60);
    const verified = verifySessionToken<{ email: string; role: string }>(token, secret);
    expect(verified?.email).toBe("admin@test.local");
    expect(verifySessionToken(token, "wrong-secret")).toBeNull();
  });
});
