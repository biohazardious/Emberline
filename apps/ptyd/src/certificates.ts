import { execFileSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { rootCertificates } from 'node:tls';

const SYSTEM_BUNDLE = '/etc/ssl/certs/ca-certificates.crt';
const OPENSSL = '/usr/bin/openssl';
/** Java's customary password for a truststore; it protects nothing, the certificates are public. */
const STORE_PASSWORD = 'changeit';
const PEM_CERTIFICATE = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g;

/**
 * The certificate authorities a person added in Settings, for everything ptyd starts. There is no one
 * place all programs look: each reads a variable of its own, and most of them take a file that replaces
 * the system's authorities, so they get the system's and the added ones together.
 *
 * The files keep their names. A session that is already running holds their paths in its environment,
 * so a change reaches the next program it starts, and after the last certificate is removed the files
 * stay with the system's authorities alone.
 */
export class CertificateStore {
  private active = false;
  private javaStore = false;

  constructor(private readonly dir: string) {}

  /** `pem`: the added certificates one after the other; empty for none. */
  set(pem: string): void {
    const own = pem.match(PEM_CERTIFICATE) ?? [];
    this.active = false;
    if (own.length === 0 && !existsSync(this.file('all.pem'))) return;
    mkdirSync(this.dir, { recursive: true, mode: 0o755 });
    const system = existsSync(SYSTEM_BUNDLE)
      ? readFileSync(SYSTEM_BUNDLE, 'utf8')
      : rootCertificates.join('\n');
    this.write('own.pem', own.map((cert) => `${cert}\n`).join(''));
    this.write('all.pem', `${system.trimEnd()}\n${own.join('\n')}\n`);
    this.writeBrowserPolicy(own);
    this.javaStore = this.writeJavaStore();
    this.active = own.length > 0;
  }

  /** The variables that make programs trust the added certificates; none without any. */
  env(): Record<string, string> {
    if (!this.active) return {};
    const all = this.file('all.pem');
    return {
      // Node adds the file to its own authorities.
      NODE_EXTRA_CA_CERTS: this.file('own.pem'),
      // OpenSSL, Go, .NET, Rust, Ruby and Python's ssl module.
      SSL_CERT_FILE: all,
      GIT_SSL_CAINFO: all,
      CURL_CA_BUNDLE: all,
      REQUESTS_CA_BUNDLE: all,
      PIP_CERT: all,
      CARGO_HTTP_CAINFO: all,
      ...(this.javaStore
        ? {
            JAVA_TOOL_OPTIONS: [
              `-Djavax.net.ssl.trustStore=${this.file('java.p12')}`,
              '-Djavax.net.ssl.trustStoreType=PKCS12',
              `-Djavax.net.ssl.trustStorePassword=${STORE_PASSWORD}`,
            ].join(' '),
          }
        : {}),
    };
  }

  private file(name: string): string {
    return path.join(this.dir, name);
  }

  /** Replaced in one step: a program may be reading the old file. */
  private write(name: string, content: string | Buffer): void {
    const file = this.file(name);
    writeFileSync(`${file}.new`, content, { mode: 0o644 });
    renameSync(`${file}.new`, file);
  }

  /** Chromium reads no variable, only its managed policies: the image links their folder here. */
  private writeBrowserPolicy(own: string[]): void {
    mkdirSync(this.file('browser'), { recursive: true, mode: 0o755 });
    const CACertificates = own.map((cert) => new X509Certificate(cert).raw.toString('base64'));
    this.write('browser/certificates.json', JSON.stringify({ CACertificates }));
  }

  /** Java reads only a store of its own; openssl makes one, so it needs no JDK. */
  private writeJavaStore(): boolean {
    const args = ['pkcs12', '-export', '-nokeys', '-in', this.file('all.pem')];
    const trusted = ['-passout', `pass:${STORE_PASSWORD}`, '-jdktrust', 'anyExtendedKeyUsage'];
    try {
      const store = execFileSync(OPENSSL, [...args, ...trusted], {
        env: {},
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 20_000,
      });
      this.write('java.p12', store);
      return true;
    } catch {
      // An openssl before 3.2 (a dev machine) has no -jdktrust: Java keeps its own authorities.
      return false;
    }
  }
}
