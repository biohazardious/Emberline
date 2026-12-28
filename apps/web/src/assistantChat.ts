import type { AssistantChatId } from '@emberline/protocol';

/** Opens a chat with the assistant from anywhere on the page. */
const OPEN_CHAT = 'emberline:open-chat';

export const openAssistantChat = (chat: AssistantChatId): void => {
  window.dispatchEvent(new CustomEvent(OPEN_CHAT, { detail: chat }));
};

export function onOpenAssistantChat(open: (chat: AssistantChatId) => void): () => void {
  const listen = (event: Event) => open((event as CustomEvent<AssistantChatId>).detail);
  window.addEventListener(OPEN_CHAT, listen);
  return () => window.removeEventListener(OPEN_CHAT, listen);
}
