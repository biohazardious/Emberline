// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { Link, useLocation } from 'wouter';
import { cleanup, click, renderDom, waitFor } from './domRender';
import { usePageScroll } from './hooks/pageScroll';

afterEach(cleanup);

function Pages() {
  const [location] = useLocation();
  const ref = usePageScroll(location);
  return createElement(
    'main',
    { ref },
    createElement(Link, { id: 'other', href: '/other' }, 'Other'),
    createElement(Link, { id: 'list', href: '/list' }, 'List'),
    createElement(Link, { id: 'filter', href: '/list?status=ready' }, 'Ready'),
  );
}

const main = () => document.querySelector('main')!;
const scrollTo = (top: number) =>
  act(async () => {
    main().scrollTop = top;
    main().dispatchEvent(new Event('scroll'));
  });

it('opens a page at its top, and returns to where the one before was left', async () => {
  await renderDom(createElement(Pages), { path: '/list' });
  await scrollTo(500);
  await click(document.querySelector<HTMLElement>('#filter')!);
  expect(main().scrollTop).toBe(500);
  await click(document.querySelector<HTMLElement>('#other')!);
  expect(main().scrollTop).toBe(0);
  await act(async () => history.back());
  await waitFor(() => expect(location.pathname).toBe('/list'));
  await waitFor(() => expect(main().scrollTop).toBe(500));
});

it('starts at the top again when only the query went back before', async () => {
  await renderDom(createElement(Pages), { path: '/other' });
  await scrollTo(300);
  await click(document.querySelector<HTMLElement>('#list')!);
  await click(document.querySelector<HTMLElement>('#filter')!);
  await act(async () => history.back());
  await waitFor(() => expect(location.search).toBe(''));
  await click(document.querySelector<HTMLElement>('#other')!);
  expect(main().scrollTop).toBe(0);
});
