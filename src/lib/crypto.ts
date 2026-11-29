import crypto from "node:crypto";
import { getRuntimeConfig } from "./config";

function resolveAesKey(explicitHex?: string): Buffer {
  const hex = explicitHex ?? getRuntimeConfig().encryptionKeyHex;
  if (/^[0-9a-fA-F]{64}$/.test(hex)) {
    return Buffer.from(hex, "hex");
  }
  return crypto.createHash("sha256").update(hex).digest();
}

export function encryptSecret(plaintext: string, explicitHex?: string): string {
  const key = resolveAesKey(explicitHex);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return [
    "v1",
    iv.toString("base64url"),
    authTag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":");
}

export function decryptSecret(ciphertext: string, explicitHex?: string): string {
  const parts = ciphertext.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted secret format");
  }
  const [, ivB64, tagB64, dataB64] = parts;
  const key = resolveAesKey(explicitHex);
  const iv = Buffer.from(ivB64, "base64url");
  const authTag = Buffer.from(tagB64, "base64url");
  const encrypted = Buffer.from(dataB64, "base64url");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function maskSecret(plaintext: string): string {
  const clean = plaintext.trim();
  if (clean.length <= 6) {
    return `${clean.slice(0, 2)}••••`;
  }
  if (clean.length <= 12) {
    return `${clean.slice(0, 3)}••••${clean.slice(-3)}`;
  }
  return `${clean.slice(0, 8)}••••${clean.slice(-4)}`;
}

export function hashApiKey(plaintext: string): string {
  return crypto.createHash("sha256").update(plaintext, "utf8").digest("hex");
}

export function generateClientApiKey(): {
  plaintext: string;
  prefix: string;
  hash: string;
} {
  const raw = crypto.randomBytes(24).toString("hex");
  const plaintext = `ongkir_live_${raw}`;
  return {
    plaintext,
    prefix: plaintext.slice(0, 16),
    hash: hashApiKey(plaintext),
  };
}

export function signSessionToken(
  payload: Record<string, unknown>,
  secret?: string,
  ttlSec = 86400
): string {
  const key = secret ?? getRuntimeConfig().adminSessionSecret;
  const fullPayload = {
    ...payload,
    exp: Math.floor(Date.now() / 1000) + ttlSec,
  };
  const encoded = Buffer.from(JSON.stringify(fullPayload), "utf8").toString(
    "base64url"
  );
  const sig = crypto
    .createHmac("sha256", key)
    .update(encoded)
    .digest("base64url");
  return `${encoded}.${sig}`;
}

export function verifySessionToken<T extends Record<string, unknown>>(
  token: string,
  secret?: string
): (T & { exp: number }) | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const key = secret ?? getRuntimeConfig().adminSessionSecret;
  const expectedSig = crypto
    .createHmac("sha256", key)
    .update(encoded)
    .digest("base64url");

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as T & { exp?: number };
    if (
      typeof parsed.exp !== "number" ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed as T & { exp: number };
  } catch {
    return null;
  }
}
