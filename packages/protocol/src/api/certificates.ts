import { z } from 'zod';

/** A certificate authority Emberline trusts besides the public ones. */
export const TrustedCertificate = z.object({
  /** SHA-256 of the certificate, in hex: what it is removed by. */
  id: z.string(),
  /** Its common name, or its whole subject without one. */
  name: z.string(),
  /** Who signed it; null when it signed itself. */
  issuer: z.string().nullable(),
  validTo: z.string(),
  expired: z.boolean(),
});
export type TrustedCertificate = z.infer<typeof TrustedCertificate>;

export const CertificatesResponse = z.object({
  certificates: z.array(TrustedCertificate),
  /** Emberline itself uses them already; the runner or the ops service does not have the latest ones yet. */
  pending: z.boolean(),
});
export type CertificatesResponse = z.infer<typeof CertificatesResponse>;

/** One or more certificates as PEM text. */
export const AddCertificatesRequest = z.object({ pem: z.string().max(500_000) });
export type AddCertificatesRequest = z.infer<typeof AddCertificatesRequest>;
