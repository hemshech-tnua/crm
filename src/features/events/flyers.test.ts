import { describe, expect, it } from 'vitest';
import { activityLine, countdownText, flyerDefaults, flyerTitle } from './flyers';

describe('flyer lines', () => {
  it('the title without "מפגש" and quotes', () => {
    expect(flyerTitle('מפגש ״עוגן שישי״')).toBe('עוגן שישי');
    expect(flyerTitle('עוגן שישי')).toBe('עוגן שישי');
  });
  it('the activity line', () => {
    expect(activityLine('יוגה', 'רוני הורנשטיין')).toBe('שיעור יוגה עם רוני הורנשטיין');
    expect(activityLine('קרוספיט', 'יוגב מלר')).toBe('אימון קרוספיט עם יוגב מלר');
    expect(activityLine('סדנת נשימות וקרח', '')).toBe('סדנת נשימות וקרח');
  });
  it('the countdown in Israel dates', () => {
    const fri = '2026-12-18T07:00:00Z';
    expect(countdownText(fri, new Date('2026-12-16T21:30:00Z'))).toBe('עוד יומיים זה קורה!');
    expect(countdownText(fri, new Date('2026-12-17T10:00:00Z'))).toBe('מחר זה קורה!');
    expect(countdownText(fri, new Date('2026-12-18T05:00:00Z'))).toBe('היום זה קורה!');
    expect(countdownText(fri, new Date('2026-12-10T10:00:00Z'))).toBe('עוד 8 ימים זה קורה!');
    expect(countdownText(fri, new Date('2026-12-19T10:00:00Z'))).toBe('');
  });
  it('the schedule and the place from the meeting', () => {
    const t = flyerDefaults({
      title: 'עוגן שישי', starts_at: '2026-12-04T06:30:00Z', ends_at: '2026-12-04T09:00:00Z', price: 20, activity: 'יוגה',
      instructor: 'רוני הורנשטיין', speaker: 'רועי בן דור', topic: 'חשיבה בתוך הקופסה', siteName: 'הולמס פלייס מודיעין', address: 'עמק דותן 48',
    }, new Date('2026-12-02T10:00:00Z'));
    expect(t.day).toBe('שישי 04.12');
    expect(t.time).toBe('8:30–11:00');
    expect(t.items.map((x) => x.time)).toEqual(['8:30', '9:30', '10:00']);
    expect(t.items[2]).toEqual({ time: '10:00', text: 'שיחה עם רועי בן דור:', sub: 'חשיבה בתוך הקופסה' });
    expect(t.place).toBe('הולמס פלייס מודיעין | עמק דותן 48');
    expect(t.price).toBe('20₪');
    expect(t.countdown).toBe('עוד יומיים זה קורה!');
  });
  it('an address that already names the place is used alone', () => {
    const t = flyerDefaults({
      title: 'עוגן שישי', starts_at: '2026-12-18T07:00:00Z', ends_at: '2026-12-18T09:00:00Z', price: null, activity: '',
      instructor: '', speaker: '', topic: '', siteName: 'הולמס פלייס מודיעין', address: 'הולמס פלייס, מודיעין (עמק דותן 48)',
    });
    expect(t.place).toBe('הולמס פלייס, מודיעין (עמק דותן 48)');
    expect(t.price).toBe('');
    expect(t.items).toHaveLength(2);
  });
});
