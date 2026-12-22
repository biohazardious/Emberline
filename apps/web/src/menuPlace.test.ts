import { describe, expect, it } from 'vitest';
import { menuPlace } from './components/ui/menuPlace';

const phone = { left: 0, top: 100, right: 390, bottom: 780 };
const menu = { width: 260, height: 300 };

describe('where a More menu opens', () => {
  it('lines up with the right edge of its button when there is room', () => {
    const at = menuPlace({ left: 300, top: 120, right: 380, bottom: 150 }, menu, phone, 'right');
    expect(at).toEqual({ left: 120, top: 156, maxHeight: 616 });
  });

  it('stays on the screen when its button is at the left edge', () => {
    const at = menuPlace({ left: 12, top: 120, right: 92, bottom: 150 }, menu, phone, 'right');
    expect(at.left).toBe(8);
  });

  it('stays on the screen when it opens to the right of a button at the right edge', () => {
    const at = menuPlace({ left: 330, top: 120, right: 380, bottom: 150 }, menu, phone, 'left');
    expect(at.left).toBe(390 - 8 - 260);
  });

  it('opens upwards when there is more room above', () => {
    const at = menuPlace({ left: 300, top: 700, right: 380, bottom: 730 }, menu, phone, 'right');
    expect(at.top).toBe(700 - 6 - 300);
  });

  it('is no taller than the room it has, so the rest of it scrolls', () => {
    const at = menuPlace(
      { left: 300, top: 300, right: 380, bottom: 330 },
      { width: 260, height: 900 },
      phone,
      'right',
    );
    expect(at).toMatchObject({ top: 336, maxHeight: 780 - 8 - 336 });
  });
});
