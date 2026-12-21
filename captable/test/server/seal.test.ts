import { describe, expect, it } from 'vitest'
import { bytesToBase64 } from '../../src/app/server/lib/encoding.ts'
import { keyRingOf, needsReseal, open, parseKeyRing, seal, SealError, type KeyRing } from '../../src/app/server/lib/seal.ts'

const key = (fill: number) => bytesToBase64(new Uint8Array(32).fill(fill))
const COMPANY = '00000000-0000-4000-8000-000000000001'

async function ring(raw: string): Promise<KeyRing> {
  const parsed = await parseKeyRing(raw)
  if ('problem' in parsed) throw parsed.problem
  return parsed.ring
}

async function problem(raw: string | undefined): Promise<SealError> {
  const parsed = await parseKeyRing(raw)
  if (!('problem' in parsed)) throw new Error('expected a problem')
  return parsed.problem
}

describe('the seal key ring', () => {
  it('refuses a missing or malformed ring without naming a key', async () => {
    expect((await problem(undefined)).reason).toBe('ring_missing')
    expect((await problem('  ')).reason).toBe('ring_missing')
    for (const raw of [`v1:${key(1)},`, `1:${key(1)}`, `v0:${key(1)}`, `v1:${bytesToBase64(new Uint8Array(16).fill(1))}`, `v1:${key(1)}x`]) {
      const refused = await problem(raw)
      expect(refused.reason, raw).toBe('ring_invalid')
      expect(refused.message).not.toContain(key(1))
    }
    expect((await problem(`v1:${key(1)},v1:${key(2)}`)).message).toContain('lists v1 twice')
    expect((await problem(`v1:${key(1)},v2:${key(1)}`)).message).toContain("repeats another version's key")
  })

  it('seals with the highest version, whatever the order, and opens with the version a value names', async () => {
    const old = await ring(`v1:${key(1)}`)
    const sealedOld = await seal(old, 'esign-client', COMPANY, 'client-secret-example')
    expect(sealedOld.keyVersion).toBe(1)
    const rotated = await ring(` v2:${key(2)} , v1:${key(1)}`)
    expect(rotated.current).toBe(2)
    expect(await open(rotated, 'esign-client', COMPANY, sealedOld)).toBe('client-secret-example')
    expect(needsReseal(rotated, sealedOld)).toBe(true)
    const sealedNew = await seal(rotated, 'esign-client', COMPANY, 'client-secret-example')
    expect(sealedNew).toMatchObject({ keyVersion: 2 })
    expect(sealedNew.keyFingerprint).toMatch(/^[0-9a-f]{16}$/)
    expect(needsReseal(rotated, sealedNew)).toBe(false)
    expect(sealedNew.ciphertext).not.toContain('client-secret-example')
  })

  it('never opens a value as another use, for another company, altered, or under a different key of the same version', async () => {
    const keys = await ring(`v1:${key(1)}`)
    const sealed = await seal(keys, 'tax-id', COMPANY, '123-45-6789')
    const failure = async (promise: Promise<unknown>) => (await promise.then(() => null, (error: unknown) => error)) as SealError
    expect((await failure(open(keys, 'esign-client', COMPANY, sealed))).reason).toBe('open_failed')
    expect((await failure(open(keys, 'tax-id', '00000000-0000-4000-8000-000000000002', sealed))).reason).toBe('open_failed')
    const [iv, body] = sealed.ciphertext.split('.')
    const altered = `${iv}.${body!.startsWith('A') ? `B${body!.slice(1)}` : `A${body!.slice(1)}`}`
    expect((await failure(open(keys, 'tax-id', COMPANY, { ...sealed, ciphertext: altered }))).reason).toBe('open_failed')
    expect((await failure(open(keys, 'tax-id', COMPANY, { ...sealed, ciphertext: 'not-sealed' }))).reason).toBe('open_failed')
    expect((await failure(open(await ring(`v1:${key(3)}`), 'tax-id', COMPANY, sealed))).reason).toBe('fingerprint_mismatch')
    expect((await failure(open(await ring(`v2:${key(2)}`), 'tax-id', COMPANY, sealed))).reason).toBe('version_missing')
  })

  it('reads the secret once per value and throws its problem', async () => {
    await expect(keyRingOf(undefined)).rejects.toMatchObject({ reason: 'ring_missing' })
    const first = await keyRingOf(`v7:${key(7)}`)
    expect(first.current).toBe(7)
    expect(await keyRingOf(`v7:${key(7)}`)).toBe(first)
  })
})
