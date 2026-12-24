/** What Node says when no authority it trusts signed a server's certificate. */
const UNTRUSTED = new Set([
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
]);

/** What to do about a failed request to `host`, when its certificate is why; otherwise null. */
export function untrustedCertificate(error: unknown, host: string): string | null {
  const { code } = (error ?? {}) as { code?: unknown };
  return typeof code === 'string' && UNTRUSTED.has(code)
    ? `The certificate of ${host} is not trusted. Add the authority that signed it in Settings, under Certificates.`
    : null;
}
