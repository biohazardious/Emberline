import { X509Certificate } from 'node:crypto';
import tls from 'node:tls';
import type { CertificatesResponse, TrustedCertificate } from '@emberline/protocol';
import { type Db, getSetting, setSetting } from '../db/index.js';
import { badRequest, notFound } from '../errors.js';
import type { PtydBridge } from '../ptyd-bridge.js';

const SETTING = 'trustedCertificates';
const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

const idOf = (cert: X509Certificate) => cert.fingerprint256.replaceAll(':', '').toLowerCase();
const nameOf = (subject: string) => /^CN=(.+)$/m.exec(subject)?.[1] ?? subject.replaceAll('\n', ', ');
const selfSigned = (cert: X509Certificate) => cert.checkIssued(cert);

/** The certificates in what a person gave, each one that Emberline can trust. */
function parseCertificates(pem: string): X509Certificate[] {
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(pem))
    throw badRequest('This holds a private key. Add only the certificate.');
  const blocks = pem.match(PEM_CERTIFICATE);
  if (!blocks) throw badRequest('There is no certificate in this text.');
  const certs = blocks.map((block) => {
    try {
      return new X509Certificate(block);
    } catch {
      throw badRequest('Emberline cannot read this certificate.');
    }
  });
  // A server sends its own certificate itself: to trust it takes the authority that signed it.
  const server = certs.find((cert) => !cert.ca && !selfSigned(cert));
  if (server)
    throw badRequest(
      `${nameOf(server.subject)} is a server's certificate. Add the certificate of the authority that signed it: ${nameOf(server.issuer)}`,
    );
  return certs;
}

const storedPem = (db: Db): string[] => getSetting<string[]>(db, SETTING) ?? [];

/** What {@link PtydBridge} sends to ptyd on every connection. */
export const certificatesPem = (db: Db): string => storedPem(db).join('\n');

/**
 * The certificate authorities a person added in Settings, for servers whose certificate no public one
 * signed. Core trusts them itself (forges, the git gateway, notifications), and hands them to both
 * ptyds, which make everything they start trust them.
 */
export class CertificateService {
  /** Node's own authorities and those of NODE_EXTRA_CA_CERTS, as they were before the first change. */
  private builtIn?: string[];

  constructor(
    private readonly db: Db,
    private readonly bridges: readonly PtydBridge[],
  ) {}

  /** At start, before core connects anywhere. */
  start(): void {
    if (storedPem(this.db).length > 0) this.trustInCore();
  }

  list(): CertificatesResponse {
    const now = Date.now();
    const certificates = storedPem(this.db).map((pem): TrustedCertificate => {
      const cert = new X509Certificate(pem);
      const validTo = new Date(cert.validTo);
      return {
        id: idOf(cert),
        name: nameOf(cert.subject),
        issuer: selfSigned(cert) ? null : nameOf(cert.issuer),
        validTo: validTo.toISOString(),
        expired: validTo.getTime() < now,
      };
    });
    return { certificates, pending: this.bridges.some((bridge) => !bridge.hasCertificates) };
  }

  async add(pem: string): Promise<CertificatesResponse> {
    const all = new Map(storedPem(this.db).map((known) => [idOf(new X509Certificate(known)), known]));
    for (const cert of parseCertificates(pem)) all.set(idOf(cert), cert.toString().trim());
    return this.save([...all.values()]);
  }

  async remove(id: string): Promise<CertificatesResponse> {
    const stored = storedPem(this.db);
    const left = stored.filter((pem) => idOf(new X509Certificate(pem)) !== id);
    if (left.length === stored.length) throw notFound('no such certificate');
    return this.save(left);
  }

  private async save(pem: string[]): Promise<CertificatesResponse> {
    setSetting(this.db, SETTING, pem);
    this.trustInCore();
    await Promise.all(this.bridges.map((bridge) => bridge.sendCertificates()));
    return this.list();
  }

  private trustInCore(): void {
    this.builtIn ??= tls.getCACertificates('default');
    tls.setDefaultCACertificates([...this.builtIn, ...storedPem(this.db)]);
  }
}
