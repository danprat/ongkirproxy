/**
 * Syncs live API keys from api.co.id.txt AND preserves any existing keys
 * (such as RajaOngkir keys added via UI in legacy .local-data/store.json)
 * into Turso / local libSQL (.local-data/ongkir.db).
 */
import fs from "node:fs";
import path from "node:path";
import { decryptSecret, encryptSecret, maskSecret } from "../src/lib/crypto";
import { TursoRepository } from "../src/lib/storage";
import type { ProviderId, VendorApiKey } from "../src/lib/types/domain";

const CREDENTIALS_FILE = path.resolve(process.cwd(), "api.co.id.txt");
const LEGACY_JSON_FILE = path.resolve(process.cwd(), ".local-data/store.json");

function parseCredentials(): {
  apicoidKeys: string[];
  biteshipKey: string | null;
} {
  if (!fs.existsSync(CREDENTIALS_FILE)) {
    throw new Error(`Missing ${CREDENTIALS_FILE}`);
  }
  const lines = fs
    .readFileSync(CREDENTIALS_FILE, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const apicoidKeys = lines.filter((l) => /^[A-Za-z0-9]{40,64}$/.test(l));
  const biteshipKey = lines.find((l) => l.startsWith("biteship_live.")) ?? null;
  return { apicoidKeys, biteshipKey };
}

function readLegacyJsonStore(): {
  vendor_api_keys?: VendorApiKey[];
  location_vendor_mappings?: Array<{
    district_code: string;
    provider: ProviderId;
    vendor_location_id: string;
    vendor_label: string | null;
    postal_code: string | null;
    confidence: number;
    verified: boolean;
  }>;
} | null {
  if (!fs.existsSync(LEGACY_JSON_FILE)) return null;
  try {
    return JSON.parse(fs.readFileSync(LEGACY_JSON_FILE, "utf8"));
  } catch {
    return null;
  }
}

async function main() {
  const { apicoidKeys, biteshipKey } = parseCredentials();
  const legacy = readLegacyJsonStore();
  const repo = new TursoRepository({ seedMockKeys: false });
  await repo.ensureInitialized();

  // Preserve non-mock RajaOngkir keys from legacy store.json or current DB
  const currentDbKeys = await repo.listVendorKeys();
  const preservedRajaOngkir: Array<{
    label: string;
    encrypted_key: string;
    key_masked: string;
    priority: number;
  }> = [];

  const seenSecrets = new Set<string>();
  for (const k of [...currentDbKeys, ...(legacy?.vendor_api_keys ?? [])]) {
    if (k.provider === "rajaongkir" && !k.key_masked.startsWith("rk_mock_")) {
      try {
        const pt = decryptSecret(k.encrypted_key);
        if (!pt.startsWith("rk_mock_") && !seenSecrets.has(pt)) {
          seenSecrets.add(pt);
          preservedRajaOngkir.push({
            label: k.label,
            encrypted_key: k.encrypted_key,
            key_masked: k.key_masked,
            priority: k.priority,
          });
        }
      } catch {
        // Skip invalid ciphertext
      }
    }
  }

  for (const k of currentDbKeys) {
    await repo.deleteVendorKey(k.id);
  }

  for (const rk of preservedRajaOngkir) {
    const created = await repo.createVendorKey({
      provider: "rajaongkir",
      label: rk.label,
      encrypted_key: rk.encrypted_key,
      key_masked: rk.key_masked,
      priority: rk.priority,
      metadata: { mock_behavior: "default" },
    });
    console.log(`Preserved RajaOngkir key: ${created.label} (${created.key_masked})`);
  }

  for (let i = 0; i < apicoidKeys.length; i++) {
    const raw = apicoidKeys[i];
    const created = await repo.createVendorKey({
      provider: "apicoid",
      label: `Live api.co.id #${i + 1}`,
      encrypted_key: encryptSecret(raw),
      key_masked: maskSecret(raw),
      priority: i + 1,
      metadata: { mock_behavior: "default" },
    });
    console.log(`Synced ${created.label} (${created.key_masked})`);
  }

  if (biteshipKey) {
    const created = await repo.createVendorKey({
      provider: "biteship",
      label: "Live Biteship #1",
      encrypted_key: encryptSecret(biteshipKey),
      key_masked: maskSecret(biteshipKey),
      priority: 1,
      metadata: { mock_behavior: "default" },
    });
    console.log(`Synced ${created.label} (${created.key_masked})`);
  }

  const hasOpenResiUrl = Boolean(process.env.OPENRESI_BASE_URL?.trim());
  const openresiKeyEnv = process.env.OPENRESI_API_KEY?.trim() ?? null;

  if (openresiKeyEnv) {
    const created = await repo.createVendorKey({
      provider: "openresi",
      label: "Live OpenResi #1",
      encrypted_key: encryptSecret(openresiKeyEnv),
      key_masked: maskSecret(openresiKeyEnv),
      priority: 1,
      metadata: { mock_behavior: "default" },
    });
    console.log(`Synced ${created.label} (${created.key_masked})`);
  }

  // Carry over resolved location mappings from legacy JSON store
  for (const m of legacy?.location_vendor_mappings ?? []) {
    await repo.upsertVendorLocationMapping({
      district_code: m.district_code,
      provider: m.provider,
      vendor_location_id: m.vendor_location_id,
      vendor_label: m.vendor_label,
      postal_code: m.postal_code,
      confidence: m.confidence ?? 1,
      verified: Boolean(m.verified),
    });
  }

  const hasRajaOngkir = preservedRajaOngkir.length > 0;
  await repo.updateProviderConfig("openresi", {
    enabled: hasOpenResiUrl,
    base_url: process.env.OPENRESI_BASE_URL?.trim().replace(/\/+$/, "") || "",
    rotation_strategy: "round_robin",
    timeout_ms: 5500,
  });
  await repo.updateProviderConfig("rajaongkir", {
    enabled: hasRajaOngkir,
    rotation_strategy: "round_robin",
    timeout_ms: 4000,
  });
  await repo.updateProviderConfig("apicoid", {
    enabled: apicoidKeys.length > 0,
    rotation_strategy: "round_robin",
    timeout_ms: 5000,
  });
  await repo.updateProviderConfig("biteship", {
    enabled: Boolean(biteshipKey),
    rotation_strategy: "round_robin",
    timeout_ms: 4000,
  });

  if (hasRajaOngkir) {
    await repo.reorderProviders([
      "openresi",
      "rajaongkir",
      "apicoid",
      "biteship",
    ]);
    console.log(
      `Provider priority set to: 1. openresi (${hasOpenResiUrl ? "enabled" : "disabled"}) -> 2. rajaongkir -> 3. apicoid -> 4. biteship`
    );
  } else {
    await repo.reorderProviders([
      "openresi",
      "apicoid",
      "biteship",
      "rajaongkir",
    ]);
    console.log(
      `Provider priority set to: 1. openresi (${hasOpenResiUrl ? "enabled" : "disabled"}) -> 2. apicoid -> 3. biteship -> 4. rajaongkir (disabled)`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
