import {
  type AssistantMessage,
  type AssistantView,
  SendAssistantMessageBody,
  StartAssistantProposalBody,
  UpdateAssistantSettingsBody,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AssistantService } from '../assistant/service.js';

const MessageId = z.coerce.number().int().positive();

/** The built-in assistant: its settings, its chats, and the person's yes to what it proposes. */
export function registerAssistantRoutes(app: FastifyInstance, assistant: AssistantService): void {
  type Chat = { Querystring: { projectId?: string } };
  type Message = { Params: { id: string } };

  app.get('/api/assistant', async (): Promise<AssistantView> => assistant.view());

  app.patch('/api/assistant', async (request): Promise<AssistantView> =>
    assistant.update(UpdateAssistantSettingsBody.parse(request.body ?? {})),
  );

  /** Without a project: the chat about all of them. */
  app.get<Chat>('/api/assistant/messages', async (request): Promise<AssistantMessage[]> =>
    assistant.messages(request.query.projectId ?? null),
  );

  app.post('/api/assistant/messages', async (request, reply): Promise<AssistantMessage[]> => {
    const messages = assistant.send(SendAssistantMessageBody.parse(request.body ?? {}));
    reply.code(201);
    return messages;
  });

  app.delete<Chat>('/api/assistant/messages', async (request) => {
    assistant.clear(request.query.projectId ?? null);
    return { ok: true };
  });

  app.post<Message>('/api/assistant/messages/:id/start', async (request): Promise<AssistantMessage> =>
    assistant.start(MessageId.parse(request.params.id), StartAssistantProposalBody.parse(request.body ?? {})),
  );

  app.post<Message>('/api/assistant/messages/:id/dismiss', async (request): Promise<AssistantMessage> =>
    assistant.dismiss(MessageId.parse(request.params.id)),
  );

  app.post<Message>('/api/assistant/messages/:id/retry', async (request): Promise<AssistantMessage> =>
    assistant.retry(MessageId.parse(request.params.id)),
  );
}
