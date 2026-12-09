// Invitations after the designer's own flyers (Ori, "עוגן שישי", November–December 2026). Three compositions, drawn on a
// <canvas> like the brand-book layouts in marketing.ts, with the same font, colours and logo:
//
//   band      "תמונה ופס כחול"  a photograph on the top half with beige 45° stripes crossing its edge, the logo on it;
//                               a navy half below: a huge stacked title, the countdown, the date and the fine print on the
//                               right, the tagline, a summary and the "בשיתוף:" logos on the left
//   schedule  "לוח זמנים"       a photograph with the title over it; a navy band with the date and a ◀ schedule; a beige
//                               bar at the bottom with the fine print and the logos
//   stripes   "פסים"            a beige ground with three big navy stripes from the top-left corner; a huge two-line
//                               title, the date ◀, the place, the ◀ schedule, the call to register and the logos
//
// Every line comes from FlyerText (filled from the meeting, editable before download). Sizes are designed on the
// 1080-wide story and post; each composition shrinks its type to fit (never below ~60%) and never draws outside its zones.
import { LOGO_PATHS } from '../../ui/Logo';

export type FlyerStyle = 'band' | 'schedule' | 'stripes';
export type FlyerItem = { time: string; text: string; sub: string };
export type FlyerText = {
  /** the meeting's name, drawn huge (two words → two lines on band and stripes) */
  title: string;
  /** "בוקר של תנועה, מפגש והשראה" */
  tagline: string;
  /** "עוד יומיים זה קורה!" (band) */
  countdown: string;
  /** "שישי 18.12" */
  day: string;
  /** "9:00–11:00" (drawn left to right) */
  time: string;
  /** "הולמס פלייס מודיעין | עמק דותן 48" (stripes) */
  place: string;
  /** "20₪"; empty = no price line */
  price: string;
  /** the ◀ schedule (schedule, stripes) */
  items: FlyerItem[];
  /** band, left column: "יוגה, קפה ונשנושים ושיחה…" */
  summary: string;
  /** "מס' המקומות מוגבל!" */
  limited: string;
  /** "להרשמה ופרטים נוספים בתיאור" */
  more: string;
  /** "בשיתוף:" above the logos */
  partners: string;
};

export const FLYER_STYLES: { value: FlyerStyle; label: string; hint: string }[] = [
  { value: 'band', label: 'תמונה ופס כחול', hint: 'צילום למעלה, כותרת ענקית וספירה לאחור' },
  { value: 'schedule', label: 'לוח זמנים', hint: 'צילום עם כותרת, ולוח הבוקר שעה אחרי שעה' },
  { value: 'stripes', label: 'פסים', hint: 'בלי צילום: פסים גדולים, כותרת ולוח זמנים' },
];
export const isFlyerStyle = (v: string): v is FlyerStyle => v === 'band' || v === 'schedule' || v === 'stripes';

const NAVY = '#142837';
const BEIGE = '#EBDCB9';
const FAMILY = '"Google Sans Variable", "Google Sans", system-ui, sans-serif';
const font = (weight: number, size: number) => `${weight} ${Math.round(size)}px ${FAMILY}`;
const CAP = 0.74;
/** Keeps "9:00–11:00" and "18.12" in reading order inside a right-to-left line (Unicode isolate). */
export const iso = (t: string) => (t ? `⁦${t}⁩` : t);

// ───────────── defaults from the meeting ─────────────

const pad2 = (n: number) => String(n).padStart(2, '0');
const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

/** Israel-time parts of an instant: {y, m, d, wd, hh, mm}. */
function ilClock(isoTime: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
  }).formatToParts(new Date(isoTime)).map((x) => [x.type, x.value]));
  const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday);
  return { y: +p.year, m: +p.month, d: +p.day, wd, hh: +p.hour, mm: +p.minute };
}
const clock = (hh: number, mm: number) => `${hh}:${pad2(mm)}`;
const addMin = (hh: number, mm: number, add: number) => {
  const t = (hh * 60 + mm + add + 1440) % 1440;
  return clock(Math.floor(t / 60), t % 60);
};

/** "עוד יומיים זה קורה!" from today to the meeting (Israel dates); empty once it is over. */
export function countdownText(startsAt: string, now = new Date()): string {
  const a = ilClock(now.toISOString());
  const b = ilClock(startsAt);
  const days = Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 864e5);
  if (days < 0) return '';
  if (days === 0) return 'היום זה קורה!';
  if (days === 1) return 'מחר זה קורה!';
  if (days === 2) return 'עוד יומיים זה קורה!';
  return `עוד ${days} ימים זה קורה!`;
}

/** "מפגש ״עוגן שישי״" → "עוגן שישי": the name as the flyers set it, without the word "מפגש" and the quotes. */
export function flyerTitle(eventTitle: string): string {
  const t = eventTitle.replace(/[״"”“׳']/g, '').replace(/^\s*מפגש\s+/, '').trim();
  return t || eventTitle.trim();
}

/** "שיעור יוגה עם רוני הורנשטיין", "אימון קרוספיט עם יוגב מלר". */
export function activityLine(activity: string, instructor: string): string {
  const a = activity.trim();
  const what = !a ? 'אימון' : /^(שיעור|אימון|סדנ|הליכ|ריצ)/.test(a) ? a : /יוגה|פילאטיס|נשימ/.test(a) ? `שיעור ${a}` : `אימון ${a}`;
  return instructor.trim() ? `${what} עם ${instructor.trim()}` : what;
}

export type FlyerSource = {
  title: string; starts_at: string; ends_at: string; price: number | null; activity: string; instructor: string;
  speaker: string; topic: string; siteName: string; address: string;
};

/** The flyer's lines from the meeting: the activity at the start, coffee an hour later, the lecture half an hour after. */
export function flyerDefaults(s: FlyerSource, now = new Date()): FlyerText {
  const a = ilClock(s.starts_at);
  const b = ilClock(s.ends_at);
  const items: FlyerItem[] = [
    { time: clock(a.hh, a.mm), text: activityLine(s.activity, s.instructor), sub: '' },
    { time: addMin(a.hh, a.mm, 60), text: 'קפה ונשנושים', sub: '' },
  ];
  if (s.speaker.trim() || s.topic.trim()) {
    items.push({ time: addMin(a.hh, a.mm, 90), text: s.speaker.trim() ? `שיחה עם ${s.speaker.trim()}:` : 'הרצאת אורח:', sub: s.topic.trim() });
  }
  const what = `${s.activity.trim() || 'אימון'}, קפה ונשנושים`;
  const summary = s.speaker.trim() || s.topic.trim() ? `${what} והרצאת אורח` : what;
  // "<site> | <address>", unless the address already names the place ("הולמס פלייס, מודיעין (עמק דותן 48)")
  const site = s.siteName.trim();
  const addr = s.address.trim();
  const sameStart = site && addr && site.split(/\s+/)[0] === addr.split(/[\s,]+/)[0];
  const place = !addr ? site : !site || sameStart || addr.includes(site) ? addr : `${site} | ${addr}`;
  const price = s.price && s.price > 0 ? `${Number.isInteger(s.price) ? s.price : s.price.toFixed(2)}₪` : '';
  return {
    title: flyerTitle(s.title),
    tagline: 'בוקר של תנועה, מפגש והשראה',
    countdown: countdownText(s.starts_at, now),
    day: `${DAYS[a.wd]} ${pad2(a.d)}.${pad2(a.m)}`,
    time: `${clock(a.hh, a.mm)}–${clock(b.hh, b.mm)}`,
    place,
    price,
    items,
    summary,
    limited: 'מס\' המקומות מוגבל!',
    more: 'להרשמה ופרטים נוספים בתיאור',
    partners: 'בשיתוף:',
  };
}

// ───────────── drawing helpers ─────────────

type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];

function fillPoly(ctx: Ctx, pts: Pt[], color: string) {
  ctx.fillStyle = color;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  ctx.fill();
}

function drawLogo(ctx: Ctx, right: number, top: number, h: number, color: string) {
  const v = LOGO_PATHS.VARIANTS.full;
  const [vx, vy, , vh] = v.viewBox.split(' ').map(Number);
  const vw = Number(v.viewBox.split(' ')[2]);
  const k = h / vh;
  ctx.save();
  ctx.translate(right - vw * k, top);
  ctx.scale(k, k);
  ctx.translate(-vx, -vy);
  ctx.fillStyle = color;
  for (const part of v.parts) for (const [rule, d] of part) ctx.fill(new Path2D(d), rule);
  ctx.restore();
}

/** The ◀ bullet: its vertical side at `right`, pointing left, centred on `cy`. */
function tri(ctx: Ctx, right: number, cy: number, h: number, color: string) {
  fillPoly(ctx, [[right, cy - h / 2], [right, cy + h / 2], [right - h * 0.62, cy]], color);
}

function cover(ctx: Ctx, img: HTMLImageElement, x: number, y: number, w: number, h: number, focusY = 0.4) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  const k = Math.max(w / iw, h / ih);
  const sw = w / k;
  const sh = h / k;
  ctx.drawImage(img, (iw - sw) / 2, Math.max(0, Math.min(ih - sh, (ih - sh) * focusY)), sw, sh, x, y, w, h);
}

function text(ctx: Ctx, t: string, right: number, base: number, weight: number, size: number, color: string, maxW?: number) {
  ctx.font = font(weight, size);
  ctx.fillStyle = color;
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.fillText(t, right, base, maxW);
}
function textCentered(ctx: Ctx, t: string, cx: number, base: number, weight: number, size: number, color: string) {
  ctx.font = font(weight, size);
  ctx.fillStyle = color;
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.fillText(t, cx, base);
}
const measure = (ctx: Ctx, t: string, weight: number, size: number) => {
  ctx.font = font(weight, size);
  return ctx.measureText(t).width;
};

function wrap(ctx: Ctx, t: string, weight: number, size: number, width: number, maxLines = 4): string[] {
  ctx.font = font(weight, size);
  const words = t.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    const n = cur ? `${cur} ${w}` : w;
    if (!cur || ctx.measureText(n).width <= width) cur = n;
    else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  return out.slice(0, maxLines);
}

/** Like wrap(), with even line lengths; a comma is the preferred break ("בוקר של תנועה, / מפגש והשראה"). */
function balanced(ctx: Ctx, t: string, weight: number, size: number, width: number, maxLines = 4): string[] {
  const lines = wrap(ctx, t, weight, size, width, maxLines);
  if (lines.length !== 2) return lines;
  const c = t.indexOf(', ');
  if (c > 0) {
    const a = t.slice(0, c + 1);
    const b = t.slice(c + 2);
    if (measure(ctx, a, weight, size) <= width && measure(ctx, b, weight, size) <= width) return [a, b];
  }
  let lo = width * 0.4;
  let hi = width;
  let best = lines;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2;
    const tryL = wrap(ctx, t, weight, size, mid, 9);
    if (tryL.length === 2) { best = tryL; hi = mid; } else lo = mid;
  }
  return best;
}

/** The largest size ≤ `size` at which every line of `lines` fits `width`. */
function fitLines(ctx: Ctx, lines: string[], weight: number, size: number, width: number, min = 10) {
  let s = size;
  while (s > min && lines.some((l) => measure(ctx, l, weight, s) > width)) s -= 2;
  return s;
}

/** The title on two lines when it has two or more words ("עוגן / שישי"), split where the lines come out most even. */
function stackTitle(ctx: Ctx, title: string): string[] {
  const w = title.trim().split(/\s+/).filter(Boolean);
  if (w.length < 2) return [title.trim()];
  let best: string[] = [w.join(' ')];
  let diff = Infinity;
  for (let i = 1; i < w.length; i++) {
    const a = w.slice(0, i).join(' ');
    const b = w.slice(i).join(' ');
    const d = Math.abs(measure(ctx, a, 700, 100) - measure(ctx, b, 700, 100));
    if (d < diff) { diff = d; best = [a, b]; }
  }
  return best;
}

// ───────────── logos ─────────────

const tintMemo = new WeakMap<HTMLImageElement, Map<string, CanvasImageSource>>();
/**
 * A logo for a ground: on navy, a logo with a transparent background is drawn in beige (as the designer's own story),
 * an opaque one keeps its colours on a small beige card; on beige every logo keeps its colours.
 */
function logoFor(img: HTMLImageElement, onNavy: boolean): { src: CanvasImageSource; card: boolean } {
  if (!onNavy) return { src: img, card: false };
  let m = tintMemo.get(img);
  if (!m) { m = new Map(); tintMemo.set(img, m); }
  const hit = m.get('beige');
  if (hit) return { src: hit, card: false };
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  try {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    if (!x) return { src: img, card: true };
    x.drawImage(img, 0, 0);
    const edge = [x.getImageData(0, 0, 1, 1), x.getImageData(w - 1, 0, 1, 1), x.getImageData(0, h - 1, 1, 1), x.getImageData(w - 1, h - 1, 1, 1)];
    const transparent = edge.filter((d) => d.data[3] < 40).length >= 3;
    if (!transparent) return { src: img, card: true };
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = BEIGE;
    x.fillRect(0, 0, w, h);
    m.set('beige', c);
    return { src: c, card: false };
  } catch {
    return { src: img, card: true };
  }
}

/** The logos in a row inside [left, right], one height, centred; returns nothing (draws). */
function logoRow(ctx: Ctx, logos: HTMLImageElement[], left: number, right: number, top: number, h: number, onNavy: boolean) {
  if (!logos.length) return;
  const gap = h * 0.55;
  const ws = (k: number) => logos.map((l) => Math.min(k * 3.4, ((l.naturalWidth || l.width) / Math.max(1, l.naturalHeight || l.height)) * k));
  let k = h;
  while (k > h * 0.45 && ws(k).reduce((a, b) => a + b, 0) + gap * (logos.length - 1) > right - left) k -= 2;
  const widths = ws(k);
  const total = widths.reduce((a, b) => a + b, 0) + gap * (logos.length - 1);
  let x = (left + right) / 2 + total / 2;
  const y = top + (h - k) / 2;
  logos.forEach((l, i) => {
    const { src, card } = logoFor(l, onNavy);
    const w = widths[i];
    if (card) {
      const p = k * 0.14;
      ctx.fillStyle = BEIGE;
      ctx.fillRect(x - w - p, y - p, w + 2 * p, k + 2 * p);
    }
    ctx.drawImage(src, x - w, y, w, k);
    x -= w + gap;
  });
}

// ───────────── the compositions ─────────────

export type FlyerDesign = { photo?: HTMLImageElement | null; logos?: HTMLImageElement[]; titleScale?: number };

/** Draws one of the designer's compositions onto a canvas already sized W×H and filled. */
export function drawFlyer(ctx: Ctx, W: number, H: number, style: FlyerStyle, t: FlyerText, d: FlyerDesign) {
  ctx.textBaseline = 'alphabetic';
  if (style === 'band') return drawBand(ctx, W, H, t, d);
  if (style === 'schedule') return drawSchedule(ctx, W, H, t, d);
  return drawStripes(ctx, W, H, t, d);
}

/** No photograph yet: a quiet navy field with the brand's stripes, so the layout still reads. */
function photoOrField(ctx: Ctx, photo: HTMLImageElement | null | undefined, x: number, y: number, w: number, h: number, focusY = 0.4) {
  if (photo) return cover(ctx, photo, x, y, w, h, focusY);
  ctx.fillStyle = '#1d3446';
  ctx.fillRect(x, y, w, h);
}

/** Ori's story 1: the photograph above, beige stripes crossing its lower edge, a navy half with two columns. */
function drawBand(ctx: Ctx, W: number, H: number, t: FlyerText, d: FlyerDesign) {
  const story = H / W > 1.6;
  const square = H === W;
  const photoH = Math.round(H * (story ? 0.485 : square ? 0.4 : 0.44));
  ctx.fillStyle = NAVY;
  ctx.fillRect(0, 0, W, H);
  photoOrField(ctx, d.photo, 0, 0, W, photoH, 0.35);

  // the stripes: two short beige strokes in the top-left corner, and a stepped run of four crossing the photo's edge
  // at the bottom right (45°, as in her story)
  const u = 34 * (W / 1080); // a stripe's horizontal half-width unit
  const sw = u * 2.6; // horizontal width of a stripe
  const sg = u * 1.6; // horizontal gap
  const topH = Math.round(photoH * 0.185);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, photoH);
  ctx.clip();
  for (const x0 of [-sw * 0.35, sw + sg - sw * 0.35]) {
    fillPoly(ctx, [[x0, 0], [x0 + sw, 0], [x0 + sw + topH, topH], [x0 + topH, topH]], BEIGE);
  }
  const t1 = Math.round(photoH * 0.22); // the lower tier, up to the photo's edge
  const t2 = Math.round(photoH * 0.22); // the upper tier
  const yA = photoH - t1;
  const yB = yA - t2 - u * 0.4;
  const lower = [W * 0.56, W * 0.56 + (sw + sg), W * 0.56 + 2 * (sw + sg), W * 0.56 + 3 * (sw + sg)];
  for (const x of lower) fillPoly(ctx, [[x, photoH], [x + sw, photoH], [x + sw + t1, yA], [x + t1, yA]], BEIGE);
  for (const x of lower.slice(0, 3)) {
    const bx = x + t1 + (sw + sg) * 0.5;
    fillPoly(ctx, [[bx, yA - u * 0.4], [bx + sw, yA - u * 0.4], [bx + sw + t2, yB], [bx + t2, yB]], BEIGE);
  }
  ctx.restore();

  const M = Math.round(W * 0.046);
  const logoH = story ? 140 : square ? 96 : 110;
  drawLogo(ctx, W - M - 6, story ? 110 : M, logoH, BEIGE);

  // the navy half: right column (title, countdown, date, fine print), left column (tagline, summary, logos)
  const right = W - M;
  const colGap = Math.round(W * 0.05);
  const rightW = Math.round((W - 2 * M - colGap) * 0.5);
  const leftR = right - rightW - colGap;
  const leftW = leftR - M;
  const top = photoH + Math.round(story ? 62 : H * 0.04);
  const bottom = story ? H - 360 : H - M;
  const titleLines = stackTitle(ctx, t.title);
  const logos = d.logos ?? [];

  const plan = (s: number) => {
    const ts = fitLines(ctx, titleLines, 700, 146 * s * (d.titleScale ?? 1), rightW + M * 0.4);
    const cs = 44 * s;
    const ds = fitLines(ctx, [`${t.day} | ${iso(t.time)}`], 700, 52 * s, rightW + M * 0.4);
    const fs = 27 * s;
    const fine = [t.price ? `ההרשמה בעלות ${t.price}` : '', t.limited, t.more].filter((x) => x.trim());
    const rightH = ts * CAP + (titleLines.length - 1) * ts * 0.9 + ts * 0.22 + (t.countdown ? cs * 1.15 : 0)
      + ds * (t.countdown ? 1.25 : 1.1) + (fine.length ? fs * 1.55 + (fine.length - 1) * fs * 1.3 : 0) + fs * 0.3;
    const hs = 50 * s;
    const head = balanced(ctx, t.tagline, 700, hs, leftW, 3);
    const ss = 30 * s;
    const sum = balanced(ctx, t.summary, 400, ss, leftW, 4);
    const lh = 84 * s;
    const leftH = hs * CAP + (head.length - 1) * hs * 1.12 + (sum.length ? ss * 0.35 + sum.length * ss * 1.3 : 0)
      + (logos.length ? ss * 1.5 + 24 * s * 0.6 + lh : 0);
    return { ts, cs, ds, fs, fine, rightH, hs, head, ss, sum, lh, leftH };
  };
  let s = 1;
  let p = plan(s);
  while (s > 0.55 && Math.max(p.rightH, p.leftH) > bottom - top) { s -= 0.03; p = plan(s); }

  // right column: the title's cap line is the column's top edge
  let y = top + p.ts * CAP;
  titleLines.forEach((l, i) => {
    if (i) y += p.ts * 0.9;
    text(ctx, l, right + 4, y, 700, p.ts, BEIGE);
  });
  y += p.ts * 0.22;
  if (t.countdown) {
    y += p.cs * 1.15;
    text(ctx, t.countdown, right, y, 700, p.cs, BEIGE, rightW + M * 0.4);
  }
  y += p.ds * (t.countdown ? 1.25 : 1.1);
  text(ctx, `${t.day} | ${iso(t.time)}`, right, y, 700, p.ds, BEIGE, rightW + M * 0.4);
  p.fine.forEach((l, i) => {
    y += i ? p.fs * 1.3 : p.fs * 1.55;
    text(ctx, l, right, y, 400, p.fs, BEIGE, rightW + M * 0.4);
  });

  // left column: the tagline's cap line level with the title's
  let ly = top + p.hs * CAP;
  p.head.forEach((l, i) => {
    if (i) ly += p.hs * 1.12;
    text(ctx, l, leftR, ly, 700, p.hs, BEIGE);
  });
  ly += p.ss * 0.35;
  for (const l of p.sum) {
    ly += p.ss * 1.3;
    text(ctx, l, leftR, ly, 400, p.ss, BEIGE);
  }
  if (logos.length) {
    ly += p.ss * 1.5;
    if (t.partners.trim()) textCentered(ctx, t.partners, M + leftW / 2, ly, 400, 24 * s, BEIGE);
    ly += 24 * s * 0.6;
    logoRow(ctx, logos, M, leftR, ly, p.lh, true);
  }
}

/** Ori's post 2: the photograph with the title over it, a navy band with the date and the schedule, a beige bar. */
function drawSchedule(ctx: Ctx, W: number, H: number, t: FlyerText, d: FlyerDesign) {
  const story = H / W > 1.6;
  const square = H === W;
  const M = Math.round(W * (story ? 0.085 : 0.075));
  const right = W - M;
  const logos = d.logos ?? [];
  const safeBottom = story ? 230 : 0;

  // the beige bar: its fine print on the right, the logos on the left
  const barLines = [t.limited, t.price ? `עלות השתתפות ${t.price}` : '', t.more].filter((x) => x.trim());
  const bs = (square ? 25 : 29) * (story ? 1.12 : 1);
  const barPad = Math.round(bs * 1.1);
  const barH = Math.max(barLines.length * bs * 1.35 + barPad * 2, logos.length ? 150 * (square ? 0.85 : 1) : 0) + safeBottom;
  const barTop = H - barH;

  const photoH = Math.round(H * (story ? 0.44 : square ? 0.42 : 0.48));
  ctx.fillStyle = NAVY;
  ctx.fillRect(0, 0, W, H);
  photoOrField(ctx, d.photo, 0, 0, W, photoH, 0.4);
  // a soft shade under the title so it reads on a bright photograph
  const g = ctx.createLinearGradient(0, photoH * 0.25, 0, photoH);
  g.addColorStop(0, 'rgba(20,40,55,0)');
  g.addColorStop(0.45, 'rgba(20,40,55,0.32)');
  g.addColorStop(1, 'rgba(20,40,55,0.5)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, photoH);
  drawLogo(ctx, right + M * 0.35, story ? 170 : Math.round(M * 0.6), story ? 120 : square ? 80 : 92, BEIGE);

  // the title and the tagline over the photograph, centred, with a soft drop shadow
  const ts = fitLines(ctx, [t.title], 700, (story ? 200 : square ? 150 : 175) * (d.titleScale ?? 1), W - 2 * M);
  const gs = fitLines(ctx, [t.tagline], 700, story ? 44 : square ? 34 : 38, W - 2 * M);
  const titleBase = photoH * (story ? 0.6 : 0.55) + ts * 0.3;
  ctx.save();
  ctx.shadowColor = 'rgba(10,24,34,0.55)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetX = 4;
  ctx.shadowOffsetY = 6;
  textCentered(ctx, t.title, W / 2, titleBase, 700, ts, BEIGE);
  if (t.tagline.trim()) textCentered(ctx, t.tagline, W / 2, titleBase + gs * 1.75, 700, gs, BEIGE);
  ctx.restore();

  // the navy band: the date, then the ◀ schedule, laid out at the largest scale that fits and centred in the band
  const top = photoH + Math.round(H * 0.035);
  const room = barTop - Math.round(H * 0.03) - top;
  const dateLine = `יום ${t.day.replace(/^יום\s+/, '')} | ${iso(t.time)}`;
  const rows = t.items.filter((x) => x.time.trim() || x.text.trim());
  const textR = right - 0;
  const band = (s: number, y0: number, draw: boolean) => {
    const ds = fitLines(ctx, [dateLine], 700, (story ? 76 : 66) * s, W - 2 * M);
    const is = (story ? 48 : 43) * s;
    const ss = is * 0.86;
    const bR = right + is * 0.1;
    const tR = textR - is * 0.85;
    let y = y0 + ds * CAP;
    if (draw) text(ctx, dateLine, right, y, 700, ds, BEIGE, W - 2 * M);
    y += ds * 0.25;
    for (const r of rows) {
      y += is * 1.6;
      if (draw) {
        tri(ctx, bR, y - is * 0.34, is * 0.7, BEIGE);
        text(ctx, `${r.time.trim()}${r.time.trim() && r.text.trim() ? ' | ' : ''}${r.text.trim()}`, tR, y, 400, is, BEIGE, tR - M);
      }
      for (const l of r.sub.trim() ? wrap(ctx, r.sub, 400, ss, tR - M, 3) : []) {
        y += ss * 1.28;
        if (draw) text(ctx, l, tR, y, 400, ss, BEIGE, tR - M);
      }
      y += is * 0.25;
    }
    return y - is * 0.25 + is * 0.3 - y0;
  };
  let s = 1.2;
  while (s > 0.55 && band(s, top, false) > room) s -= 0.02;
  const used = band(s, top, false);
  band(s, top + Math.max(0, (room - used) * 0.4), true);

  // the beige bar
  ctx.fillStyle = BEIGE;
  ctx.fillRect(0, barTop, W, barH);
  const contentH = barH - safeBottom;
  let by = barTop + (contentH - barLines.length * bs * 1.35) / 2 + bs * CAP + bs * 0.12;
  for (const l of barLines) {
    text(ctx, l, right, by, 700, bs, NAVY, W * 0.56);
    by += bs * 1.35;
  }
  if (logos.length) {
    const lr = Math.round(W * 0.42);
    const labelS = bs * 0.95;
    const labelY = barTop + contentH * 0.22 + labelS * 0.5;
    if (t.partners.trim()) textCentered(ctx, t.partners, (M * 0.6 + lr) / 2, labelY, 400, labelS, NAVY);
    const lh = Math.min(contentH * 0.46, 86);
    logoRow(ctx, logos, M * 0.6, lr, labelY + labelS * 0.5, lh, false);
  }
}

/** Ori's story 5: a beige ground, three big navy stripes from the top-left corner, everything else in navy. */
function drawStripes(ctx: Ctx, W: number, H: number, t: FlyerText, d: FlyerDesign) {
  const story = H / W > 1.6;
  const square = H === W;
  ctx.fillStyle = BEIGE;
  ctx.fillRect(0, 0, W, H);

  // three wide 45° stripes ("/") from the top edge down to the left edge, thin beige gaps between them
  const k = W / 1080;
  const reach = (story ? 830 : square ? 560 : 640) * k; // where the widest stripe's far edge meets the top edge
  const spans: [number, number][] = [[0, 0.2], [0.245, 0.535], [0.575, 1]].map(([a, b]) => [a * reach, b * reach]);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  for (const [a, b] of spans) fillPoly(ctx, [[a, 0], [b, 0], [0, b], [0, a]], NAVY);
  ctx.restore();

  const M = Math.round(W * 0.1);
  const right = W - M;
  const logoH = story ? 140 : square ? 92 : 108;
  const logoTop = story ? 150 : Math.round(W * 0.06);
  drawLogo(ctx, right + 6, logoTop, logoH, NAVY);

  const logos = d.logos ?? [];
  const bottom = story ? H - 70 : H - Math.round(W * 0.05);
  const titleLines = stackTitle(ctx, t.title);
  const items = t.items.filter((x) => x.time.trim() || x.text.trim());
  const textR = right - 34 * k;
  const bulletR = right + 8 * k;
  const titleW = W - 2 * M;

  const top = logoTop + logoH + (story ? 110 : square ? 26 : 50) * k;
  const dateLine = `יום ${t.day.replace(/^יום\s+/, '')} | ${iso(t.time)}`;

  /** Lays the column out at scale `s`; draws only when `draw`; returns where it ends. */
  const body = (s: number, draw: boolean) => {
    const T = (str: string, r: number, base: number, w: number, size: number, maxW?: number) => { if (draw) text(ctx, str, r, base, w, size, NAVY, maxW); };
    const B = (cy: number, h: number) => { if (draw) tri(ctx, bulletR, cy, h, NAVY); };
    const ts = fitLines(ctx, titleLines, 700, 250 * s * (d.titleScale ?? 1), titleW + M * 0.3);
    const gs = fitLines(ctx, [t.tagline], 700, 48 * s, titleW);
    const ds = fitLines(ctx, [dateLine], 700, 64 * s, textR - M * 0.4);
    const ps = 30 * s;
    const is = 46 * s;
    const ss = 34 * s;
    const cs = 56 * s;
    let y = top + ts * CAP;
    titleLines.forEach((l, i) => { if (i) y += ts * 0.92; T(l, right, y, 700, ts); });
    if (t.tagline.trim()) { y += ts * 0.24 + gs * 1.05; T(t.tagline, right, y, 700, gs, titleW); }
    y += ds * 1.75;
    B(y - ds * 0.36, ds * 0.78);
    T(dateLine, textR, y, 700, ds, textR - M * 0.4);
    if (t.place.trim()) { y += ps * 1.55; T(t.place, textR, y, 400, ps, textR - M * 0.3); }
    y += ps * 0.5;
    for (const it of items) {
      y += is * 1.55;
      B(y - is * 0.36, is * 0.78);
      const tm = it.time.trim();
      const rest = `${tm && it.text.trim() ? ' | ' : ''}${it.text.trim()}`;
      let x = textR;
      if (tm) { T(iso(tm), x, y, 700, is); x -= measure(ctx, iso(tm), 700, is); }
      if (rest) T(rest, x, y, 400, is, x - M * 0.3);
      for (const l of it.sub.trim() ? wrap(ctx, it.sub, 400, ss, textR - M * 0.3, 3) : []) { y += ss * 1.25; T(l, textR, y, 400, ss, textR - M * 0.3); }
    }
    const cta = [t.limited, t.more].filter((x) => x.trim());
    if (cta.length) y += cs * 0.55;
    for (const l of cta) { y += cs * 1.4; T(l, right, y, 700, cs, titleW); }
    if (logos.length) {
      const ls = 28 * s;
      y += cs * 0.75 + ls;
      if (t.partners.trim() && draw) textCentered(ctx, t.partners, W * 0.43, y, 400, ls, NAVY);
      y += ls * 0.45;
      const lh = 150 * s;
      if (draw) logoRow(ctx, logos, M * 0.35, W * 0.56, y, lh, false);
      y += lh;
    }
    return y;
  };
  let s = 1.15;
  while (s > 0.5 && body(s, false) > bottom) s -= 0.02;
  body(s, true);
}
