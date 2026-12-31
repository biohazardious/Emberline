import {
  type AssistantChatId,
  type AssistantMessage,
  type AssistantView,
  chatOf,
  FixAssistantAppBody,
  SendAssistantMessageBody,
  StartAssistantProposalBody,
  UpdateAssistantSettingsBody,
} from '@emberline/protocol';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AssistantService } from '../assistant/service.js';
import { contentDisposition, UNTRUSTED_CONTENT_CSP } from '../security-headers.js';
import { ANSWER_BODY_LIMIT } from './runs.js';

const MessageId = z.coerce.number().int().positive();

/** The built-in assistant: its settings, its chats, and the person's yes to what it proposes. */
export function registerAssistantRoutes(app: FastifyInstance, assistant: AssistantService): void {
  type Chat = { Querystring: { projectId?: string; groupId?: string; last?: string } };
  const chatIn = ({ projectId, groupId }: Chat['Querystring']): AssistantChatId =>
    chatOf({ projectId: projectId ?? null, groupId });
  type Message = { Params: { id: string } };

  app.get('/api/assistant', async (): Promise<AssistantView> => assistant.view());

  app.patch('/api/assistant', async (request): Promise<AssistantView> =>
    assistant.update(UpdateAssistantSettingsBody.parse(request.body ?? {})),
  );

  /** Without a project or a group: the chat about all projects. `last`: only that many, the newest. */
  app.get<Chat>('/api/assistant/messages', async (request): Promise<AssistantMessage[]> =>
    assistant.messages(
      chatIn(request.query),
      request.query.last === undefined ? undefined : MessageId.parse(request.query.last),
    ),
  );

  app.post(
    '/api/assistant/messages',
    { bodyLimit: ANSWER_BODY_LIMIT },
    async (request, reply): Promise<AssistantMessage[]> => {
      const messages = assistant.send(SendAssistantMessageBody.parse(request.body ?? {}), request.host);
      reply.code(201);
      return messages;
    },
  );

  /** The original to download, or with `inline` a PDF for the browser's own viewer, or the small copy of a picture to show. */
  app.get<{ Params: { id: string; n: string }; Querystring: { view?: string; inline?: string } }>(
    '/api/assistant/messages/:id/files/:n',
    async (request, reply) => {
      const view = request.query.view !== undefined;
      const { file, bytes } = assistant.file(
        MessageId.parse(request.params.id),
        MessageId.parse(request.params.n) - 1,
        view ? 'view' : 'original',
      );
      const pdf = request.query.inline !== undefined && bytes.subarray(0, 1024).includes('%PDF-');
      reply.header(
        'Content-Type',
        view && file.view ? file.view : pdf ? 'application/pdf' : 'application/octet-stream',
      );
      reply.header(
        'Content-Disposition',
        contentDisposition(view || pdf ? 'inline' : 'attachment', file.name),
      );
      reply.header('Content-Security-Policy', UNTRUSTED_CONTENT_CSP);
      reply.header('X-Content-Type-Options', 'nosniff');
      return reply.send(bytes);
    },
  );

  app.delete<{ Params: { id: string; n: string } }>(
    '/api/assistant/messages/:id/files/:n',
    async (request) => {
      assistant.deleteFile(MessageId.parse(request.params.id), MessageId.parse(request.params.n) - 1);
      return { ok: true };
    },
  );

  app.delete<Chat>('/api/assistant/messages', async (request) => {
    assistant.clear(chatIn(request.query));
    return { ok: true };
  });

  app.post<Message>('/api/assistant/messages/:id/go-back', async (request): Promise<AssistantMessage[]> =>
    assistant.goBack(MessageId.parse(request.params.id)),
  );

  app.post<Message>('/api/assistant/messages/:id/start', async (request): Promise<AssistantMessage> =>
    assistant.start(MessageId.parse(request.params.id), StartAssistantProposalBody.parse(request.body ?? {})),
  );

  app.post<Message>('/api/assistant/messages/:id/dismiss', async (request): Promise<AssistantMessage> =>
    assistant.dismiss(MessageId.parse(request.params.id)),
  );

  app.post<Message>('/api/assistant/messages/:id/stop', async (request): Promise<AssistantMessage> =>
    assistant.stopRequest(MessageId.parse(request.params.id)),
  );

  app.post<Message>('/api/assistant/messages/:id/stop-answer', async (request): Promise<AssistantMessage> =>
    assistant.stopAnswer(MessageId.parse(request.params.id)),
  );

  /** The app of this card did not start: an agent looks into it. */
  app.post<Message>('/api/assistant/messages/:id/fix-app', async (request): Promise<AssistantMessage> =>
    assistant.fixApp(
      MessageId.parse(request.params.id),
      FixAssistantAppBody.parse(request.body ?? {}).projectId,
    ),
  );

  app.post<Message>('/api/assistant/messages/:id/retry', async (request): Promise<AssistantMessage> =>
    assistant.retry(MessageId.parse(request.params.id), request.host),
  );
}
