import { AddCertificatesRequest, type CertificatesResponse } from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import type { CertificateService } from '../certificates/service.js';

/** The certificate authorities Emberline trusts besides the public ones. */
export function registerCertificateRoutes(app: FastifyInstance, certificates: CertificateService): void {
  app.get('/api/certificates', async (): Promise<CertificatesResponse> => certificates.list());
  app.post('/api/certificates', async (request): Promise<CertificatesResponse> =>
    certificates.add(AddCertificatesRequest.parse(request.body).pem),
  );
  app.delete<{ Params: { id: string } }>(
    '/api/certificates/:id',
    async (request): Promise<CertificatesResponse> => certificates.remove(request.params.id),
  );
}
