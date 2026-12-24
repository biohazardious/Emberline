/** Opens the assistant's chat about a project, or the one about all of them (null), from anywhere on the page. */
const OPEN_CHAT = 'emberline:open-chat';

export const openAssistantChat = (projectId: string | null): void => {
  window.dispatchEvent(new CustomEvent(OPEN_CHAT, { detail: projectId }));
};

export function onOpenAssistantChat(open: (projectId: string | null) => void): () => void {
  const listen = (event: Event) => open((event as CustomEvent<string | null>).detail);
  window.addEventListener(OPEN_CHAT, listen);
  return () => window.removeEventListener(OPEN_CHAT, listen);
}
