import {
  AgentId,
  CustomSdkInput,
  SdkActionBody,
  type SdkActionResponse,
  ToolchainActionBody,
  type ToolchainActionResponse,
  type ToolchainStatusResponse,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import { badRequest } from '../errors.js';
import type { ToolchainService } from '../toolchain/service.js';

/** The tools and SDKs of the runner. */
export function registerToolchainRoutes(
  app: FastifyInstance,
  { toolchain }: { toolchain: ToolchainService },
): void {
  if (process.env.NODE_ENV === 'production') {
    void toolchain.startupTools();
  }

  app.get('/api/toolchain/status', async (): Promise<ToolchainStatusResponse> => toolchain.getStatus());

  app.post<{ Params: { provider: string } }>(
    '/api/toolchain/:provider/action',
    async (request): Promise<ToolchainActionResponse> => {
      const provider = AgentId.parse(request.params.provider);
      const body = ToolchainActionBody.parse(request.body ?? {});
      try {
        return await toolchain.executeAction(provider, body);
      } catch (err) {
        throw badRequest((err as Error).message);
      }
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/toolchain/sdk/:id/action',
    async (request): Promise<SdkActionResponse> =>
      toolchain.executeSdkAction(request.params.id, SdkActionBody.parse(request.body ?? {})),
  );

  // An SDK Emberline does not know: added here, then installed with the action above.
  app.post('/api/toolchain/custom-sdks', async (request): Promise<ToolchainStatusResponse> => {
    const sdk = CustomSdkInput.safeParse(request.body);
    if (!sdk.success) throw badRequest(sdk.error.issues[0]?.message ?? 'invalid SDK');
    toolchain.addCustomSdk(sdk.data);
    return toolchain.getStatus();
  });
  app.delete<{ Params: { id: string } }>(
    '/api/toolchain/custom-sdks/:id',
    async (request): Promise<ToolchainStatusResponse> => {
      await toolchain.removeCustomSdk(request.params.id);
      return toolchain.getStatus();
    },
  );
  app.delete<{ Params: { id: string } }>(
    '/api/toolchain/suggested-sdks/:id',
    async (request): Promise<ToolchainStatusResponse> => {
      await toolchain.dismissSuggestedSdk(request.params.id);
      return toolchain.getStatus();
    },
  );

  app.post('/api/toolchain/update-all', async () => {
    const res = await toolchain.updateAllInstalled();
    const status = await toolchain.getStatus();
    return { ...res, status };
  });
}
