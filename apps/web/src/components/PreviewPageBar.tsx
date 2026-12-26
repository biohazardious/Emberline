import type { AppEndpoint, PreviewPages } from '@emberline/protocol';
import { type FormEvent, useRef, useState } from 'react';
import { t } from '../i18n';
import { Disclosure } from './ui/Disclosure';

/** An endpoint a browser can open once its `{name}` parts, if any, have a value. */
export const isOpenable = (endpoint: AppEndpoint): boolean => endpoint.method === 'GET';
/** Someone has to say what stands in its `{name}` parts first. */
export const needsValue = (endpoint: AppEndpoint): boolean => endpoint.path.includes('{');

/** Which address of the app the preview shows: typed, or picked from the endpoints it has. */
export function PreviewPageBar({
  pages,
  shown,
  onOpen,
}: {
  pages: PreviewPages;
  /** The address shown now; null when the app has none to show. */
  shown: string | null;
  onOpen: (path: string) => void;
}) {
  const [typed, setTyped] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const value = typed ?? shown ?? '';
  const open = (path: string) => {
    setTyped(undefined);
    onOpen(path);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const path = `/${value.trim().replace(/^\/+/, '')}`;
    if (!/[\s\\{}]/.test(path)) open(path);
    else input.current?.focus();
  };
  const unfinished = /[{}]/.test(value);

  return (
    <div className="preview-page-bar">
      <form onSubmit={submit}>
        <label>
          <span>{t('Address in the app')}</span>
          <input
            ref={input}
            className="input mono"
            value={value}
            placeholder="/"
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            maxLength={300}
            onChange={(e) => setTyped(e.target.value)}
          />
        </label>
        <button type="submit" className="btn btn-sm" disabled={!value.trim() || unfinished}>
          {t('Go')}
        </button>
      </form>
      {unfinished && (
        <p className="muted small" role="status">
          {t('Put a value in place of the part in braces.')}
        </p>
      )}
      {pages.endpoints.length > 0 && (
        <Disclosure
          defaultOpen={shown === null}
          label={t('Endpoints ({count})', { count: pages.endpoints.length })}
        >
          <ul className="preview-endpoints">
            {pages.endpoints.map((endpoint) => (
              <li key={`${endpoint.method} ${endpoint.path}`}>
                <span className="mono small preview-endpoint-method">{endpoint.method}</span>
                {isOpenable(endpoint) ? (
                  <button
                    type="button"
                    className="link-btn mono"
                    aria-current={endpoint.path === shown || undefined}
                    onClick={() => {
                      if (!needsValue(endpoint)) return open(endpoint.path);
                      setTyped(endpoint.path);
                      input.current?.focus();
                    }}
                  >
                    {endpoint.path}
                  </button>
                ) : (
                  <span className="mono muted">{endpoint.path}</span>
                )}
              </li>
            ))}
          </ul>
          {pages.endpoints.some((e) => !isOpenable(e)) && (
            <p className="muted small">
              {t('Only GET addresses open here. The others can change data, so they are only listed.')}
            </p>
          )}
        </Disclosure>
      )}
    </div>
  );
}
