import { describe, expect, it } from 'vitest';
import { readCron, sayCron, writeCron } from './scheduleTimes';

describe('schedule times', () => {
  it('reads what the choices can say, and writes it back the same', () => {
    for (const cron of ['0 2 * * *', '30 8 * * 1-5', '0 4 * * 1', '15 23 * * 0', '5 6 28 * *'])
      expect(writeCron(readCron(cron)!)).toBe(cron);
    expect(readCron('@daily')).toMatchObject({ every: 'day', time: '00:00' });
    expect(readCron('0 4 * * 7')).toMatchObject({ every: 'week', weekday: 0 });
  });

  it('leaves the rest to a cron expression', () => {
    for (const cron of [
      '*/5 * * * *',
      '0 2 31 * *',
      '0 2 1 * 1',
      '60 2 * * *',
      '0 24 * * *',
      '0 2 * 1 *',
      '',
    ])
      expect(readCron(cron), cron).toBeNull();
    expect(sayCron('*/5 * * * *')).toBe('*/5 * * * *');
  });

  it('says it in words', () => {
    expect(sayCron('0 2 * * *')).toBe('Every day, 02:00');
    expect(sayCron('30 8 * * 1-5')).toBe('Weekdays, 08:30');
    expect(sayCron('0 4 * * 1')).toBe('Every Monday, 04:00');
    expect(sayCron('0 4 3 * *')).toBe('Every month on day 3, 04:00');
  });
});
