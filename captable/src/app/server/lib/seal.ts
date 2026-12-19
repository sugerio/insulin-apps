import { base64ToBytes, bytesToBase64, bytesToHex, utf8 } from "./encoding.ts";

// Credentials Cap Table keeps for an outside service, sealed (hosting DESIGN.md §8.4): AES-256-GCM under a key derived
// with HKDF-SHA256, for one use, from the app's credential key `CAPTABLE_SEAL_KEY` (package.json
// `insulin.credentialKey`). The company id is the associated data, so a value can't be moved to another company or
// opened as another use. The key is a ring of versions; a value keeps the version it was sealed with and a short
// fingerprint of that key, so a new key that reuses an old version is caught rather than read as garbage.
//
// The ring: comma-separated `v<n>:<key>`, n a positive integer and the key 32 random bytes in standard base64. Sealing
// uses the highest version. Nothing here ever logs, returns or names a key or a plaintext.

/** What a sealed value is for. Each use derives its own key, so one can't be opened as another. */
export type SealUse = "esign-client" | "esign-token" | "tax-id";

/** A sealed value as stored: the ciphertext (`<iv>.<ciphertext>`, base64), the key version and its fingerprint. */
export interface SealedValue {
  ciphertext: string;
  keyVersion: number;
  keyFingerprint: string;
}

export type SealFailure = "ring_missing" | "ring_invalid" | "version_missing" | "fingerprint_mismatch" | "open_failed";

/** Why a value can't be sealed or opened. Never empty-handed: a value that can't be opened is never read as empty. */
export class SealError extends Error {
  override name = "SealError";
  constructor(readonly reason: SealFailure, message: string) {
    super(message);
  }
}

interface RingKey {
  version: number;
  bytes: Uint8Array<ArrayBuffer>;
  fingerprint: string;
}

/** A parsed ring: its keys by version, and the version new values are sealed with. */
export interface KeyRing {
  readonly keys: ReadonlyMap<number, RingKey>;
  readonly current: number;
}

const ENTRY = /^v([1-9][0-9]{0,8}):([A-Za-z0-9+/]{43}=)$/;
const FINGERPRINT_LABEL = utf8("insulin-captable/seal-key-fingerprint/v1");
const HKDF_SALT = utf8("insulin-captable/seal/v1");

async function fingerprintOf(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const key = await crypto.subtle.importKey("raw", bytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return bytesToHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, FINGERPRINT_LABEL)).subarray(0, 8));
}

/**
 * The ring from the secret's value, or the problem with it. A missing ring, a malformed entry, a key that isn't 32
 * bytes, a version listed twice or one key under two versions all refuse the whole ring: nothing is sealed or opened.
 * The problem names entries by position and version, never a key.
 */
export async function parseKeyRing(raw: string | undefined): Promise<{ ring: KeyRing } | { problem: SealError }> {
  if (raw === undefined || raw.trim() === "") return { problem: new SealError("ring_missing", "CAPTABLE_SEAL_KEY is not set") };
  const keys = new Map<number, RingKey>();
  const seen = new Set<string>();
  const entries = raw.split(",").map((entry) => entry.trim());
  for (const [index, entry] of entries.entries()) {
    const match = ENTRY.exec(entry);
    if (!match) {
      return { problem: new SealError("ring_invalid", `CAPTABLE_SEAL_KEY entry ${index + 1} isn't v<n>:<32 bytes in base64>`) };
    }
    const version = Number(match[1]);
    const bytes = base64ToBytes(match[2]!);
    if (bytes.byteLength !== 32) return { problem: new SealError("ring_invalid", `CAPTABLE_SEAL_KEY v${version} isn't 32 bytes`) };
    if (keys.has(version)) return { problem: new SealError("ring_invalid", `CAPTABLE_SEAL_KEY lists v${version} twice`) };
    const hex = bytesToHex(bytes);
    if (seen.has(hex)) return { problem: new SealError("ring_invalid", `CAPTABLE_SEAL_KEY v${version} repeats another version's key`) };
    seen.add(hex);
    keys.set(version, { version, bytes, fingerprint: await fingerprintOf(bytes) });
  }
  return { ring: { keys, current: Math.max(...keys.keys()) } };
}

const rings = new Map<string, Promise<{ ring: KeyRing } | { problem: SealError }>>();

/** The ring for this isolate's secret, parsed once per value. Throws the problem when it's missing or malformed. */
export async function keyRingOf(raw: string | undefined): Promise<KeyRing> {
  const cacheKey = raw ?? "";
  let parsed = rings.get(cacheKey);
  if (!parsed) {
    parsed = parseKeyRing(raw);
    rings.set(cacheKey, parsed);
  }
  const result = await parsed;
  if ("problem" in result) throw result.problem;
  return result.ring;
}

const derived = new Map<string, Promise<CryptoKey>>();

function keyFor(key: RingKey, use: SealUse): Promise<CryptoKey> {
  const cacheKey = `${key.fingerprint}:${use}`;
  let cryptoKey = derived.get(cacheKey);
  if (!cryptoKey) {
    cryptoKey = (async () => {
      const material = await crypto.subtle.importKey("raw", key.bytes, "HKDF", false, ["deriveKey"]);
      return crypto.subtle.deriveKey(
        { name: "HKDF", hash: "SHA-256", salt: HKDF_SALT, info: utf8(`insulin-captable/seal/${use}/v1`) },
        material,
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      );
    })();
    derived.set(cacheKey, cryptoKey);
    cryptoKey.catch(() => derived.delete(cacheKey));
  }
  return cryptoKey;
}

const associatedData = (use: SealUse, companyId: string) => utf8(`${use}:${companyId}`);

/** Seals a value for one use and company, with the ring's highest version. */
export async function seal(ring: KeyRing, use: SealUse, companyId: string, plaintext: string): Promise<SealedValue> {
  const key = ring.keys.get(ring.current)!;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: associatedData(use, companyId) }, await keyFor(key, use), utf8(plaintext),
  ));
  return { ciphertext: `${bytesToBase64(iv)}.${bytesToBase64(ciphertext)}`, keyVersion: key.version, keyFingerprint: key.fingerprint };
}

/**
 * Opens a sealed value with the version it names. Throws when that version is gone from the ring, when the ring's key
 * for it isn't the one it was sealed with, or when it doesn't open (another use, another company, or altered).
 */
export async function open(ring: KeyRing, use: SealUse, companyId: string, sealed: SealedValue): Promise<string> {
  const key = ring.keys.get(sealed.keyVersion);
  if (!key) throw new SealError("version_missing", `The key v${sealed.keyVersion} a value was sealed with is no longer in CAPTABLE_SEAL_KEY`);
  if (key.fingerprint !== sealed.keyFingerprint) {
    throw new SealError("fingerprint_mismatch", `CAPTABLE_SEAL_KEY v${sealed.keyVersion} isn't the key a value was sealed with`);
  }
  const [iv, ciphertext, extra] = sealed.ciphertext.split(".");
  try {
    if (!iv || !ciphertext || extra !== undefined) throw new Error("malformed");
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(iv), additionalData: associatedData(use, companyId) },
      await keyFor(key, use),
      base64ToBytes(ciphertext),
    );
    return new TextDecoder("utf-8", { fatal: true }).decode(plain);
  } catch {
    throw new SealError("open_failed", "A sealed value didn't open with its key");
  }
}

/** Whether a value should be sealed again with the ring's current version (housekeeping does it, in slices). */
export function needsReseal(ring: KeyRing, sealed: Pick<SealedValue, "keyVersion">): boolean {
  return sealed.keyVersion !== ring.current;
}
