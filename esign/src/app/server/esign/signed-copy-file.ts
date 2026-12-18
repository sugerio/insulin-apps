import type { BlobStore } from './blob-store.ts';
import { deliveryPdf } from './delivery-pdf.ts';
import { testSealKey, type EnvironmentEnv } from './environment.ts';
import { sealTrustFromEnv, type SealEnv } from './seal/config.ts';
import { hasManagedEvidence, managedDelivery } from './seal/managed.ts';
import { signedFileNameOf } from './signed-file-name.ts';

export type SignedCopyEnv = { DB: D1Database; ARTIFACTS: BlobStore } & Pick<EnvironmentEnv, 'ESIGN_ENV' | 'TEST_SEAL_KEY'> & SealEnv;
/** A signer's copy: the delivery PDF (the signed PDF followed by its certificate of completion) and its file name. */
export type SignedCopy = { filename: string; bytes: Uint8Array };

/**
 * A completed envelope's copy, as each signer gets it (the /copy page and the completion email alike): the delivery
 * PDF, sealed with the managed seal or, in development, the HMAC test seal, named by its document and completion day
 * (signed-file-name.ts). Throws when it can't be built: no seal to check it with, or a stored file that doesn't match.
 */
export async function signedCopyFile(env: SignedCopyEnv, tenantId: string, envelopeId: string): Promise<SignedCopy> {
  const managed = await hasManagedEvidence(env.DB, envelopeId);
  const testKey = managed ? null : testSealKey(env);
  if (!managed && !testKey) throw new Error('Seal unavailable');
  const result = await deliveryPdf(env.DB, env.ARTIFACTS, tenantId, envelopeId, managed ? managedDelivery(env.DB, env.ARTIFACTS, tenantId, envelopeId, sealTrustFromEnv(env)) : testKey!);
  return { filename: await signedFileNameOf(env.DB, envelopeId, result.metadata.format.startsWith('esign-local-delivery')), bytes: result.bytes };
}
