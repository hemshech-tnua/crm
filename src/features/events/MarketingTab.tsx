import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useReferralLinks, useSettings, useSources, type EventWithStats } from '@/lib/data';
import { fmtDayLong, fmtTime, ilParts } from '@/lib/dates';
import { registerUrl } from '@/lib/links';
import { downloadFile } from '@/lib/csv';
import type { ReferralLink } from '@/lib/types';
import { Button, ButtonLink, Checkbox, IconButton, Input, Notice, Panel, Segmented, Select, cx } from '@/ui/kit';
import { Tri } from '@/ui/Shapes';
import { Icon } from '@/ui/Icon';
import { useConfirm, useCopy, useToast } from '@/ui/feedback';
import type { EventPeople } from './context';
import {
  POST_SIZE, canvasToPng, drawPost, instagramCaption, loadImage, loadPostFonts, programItems, whatsappGroupMessage,
  type CaptionInput, type PostContent, type PostFormat, type PostLayout, type PostPerson, type PostTheme,
} from './marketing';
import { ImageError, marketingImageUrl, personImageUrl, useDeleteMarketing, useMarketingFiles, useUploadMarketing, type MarketingFile, type MarketingKind } from './marketingImages';
import { errorMessage } from '@/lib/errors';
import { DEVICE_ART, PHOTOS } from './photos';
import { FLYER_STYLES, flyerDefaults, isFlyerStyle, type FlyerItem, type FlyerText } from './flyers';

const CTA_OPTIONS = ['הירשמו בקישור בביו', 'הירשמו בקישור', 'שמרו לכם מקום בקישור'];
/** The headline is an action line (the book: up to five words, a verb); the event's name goes in the line above it. */
const TITLES: Record<string, string> = { friday: 'בואו להמשיך תנועה', bonfire: 'נפגשים סביב המדורה', other: 'בואו להמשיך תנועה' };
const LAYOUTS: { value: PostLayout; label: string; hint: string }[] = [
  // the designer's own compositions first (Ori's flyers, December 2026)
  ...FLYER_STYLES,
  { value: 'photo', label: 'צילום', hint: 'תוכן קצר על צילום' },
  { value: 'shapes', label: 'צורות', hint: 'בלי צילום, הצורות נושאות את המסר' },
  { value: 'program', label: 'תוכנייה', hint: 'הרבה תוכן: מתי, איפה, מה ומי' },
  { value: 'people', label: 'מרצה ומדריך', hint: 'התמונות שלהם, ושורת תודה לספונסרים' },
];
const FORMATS: { value: PostFormat; label: string; noun: string; file: string }[] = [
  { value: 'portrait', label: 'פוסט 4:5', noun: 'פוסט', file: 'post' },
  { value: 'square', label: 'פוסט ריבועי', noun: 'פוסט ריבועי', file: 'post-square' },
  { value: 'story', label: 'סטורי', noun: 'סטורי', file: 'story' },
];
const shortTime = (iso: string) => fmtTime(iso).replace(/^0/, '');
const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

export function MarketingTab({ event: e, people }: { event: EventWithStats; people: EventPeople }) {
  const settings = useSettings();
  const links = useReferralLinks();
  const sources = useSources();
  const copy = useCopy();
  const toast = useToast();
  const org = settings.data?.org_name ?? 'המשך תנועה';

  const defaults = useMemo<PostContent>(() => ({
    org,
    title: TITLES[e.type] ?? TITLES.other,
    kicker: e.title,
    date: fmtDayLong(e.starts_at),
    time: `${shortTime(e.starts_at)}–${shortTime(e.ends_at)}`,
    place: people.place ?? '',
    program: programItems(e.type, e.activity_name ?? '', !!people.speaker).join(' · '),
    speakerName: people.speaker?.full_name ?? '',
    topic: e.lecture_topic ?? '',
    cta: CTA_OPTIONS[0],
    link: '',
  }), [org, e, people.place, people.speaker]);

  const [edits, setEdits] = useState<Partial<PostContent>>({});
  const [theme, setTheme] = useState<PostTheme>('navy');
  // no bundled photographs of people: the default invitation is carried by the brand's shapes (grid type 01)
  const [layout, setLayout] = useState<PostLayout>('stripes');
  const flyer = isFlyerStyle(layout);
  const [format, setFormat] = useState<PostFormat>('portrait');
  const [photoKey, setPhotoKey] = useState<string>(PHOTOS[0].key);
  const [ownPhoto, setOwnPhoto] = useState<string | null>(null);
  /** the library photograph shown (its blob: URL is ownPhoto) */
  const [ownPhotoPath, setOwnPhotoPath] = useState<string | null>(null);
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const picked = PHOTOS.find((x) => x.key === photoKey) ?? PHOTOS[0];
  const photoUrl = ownPhoto ?? picked.url;
  useEffect(() => {
    let alive = true;
    loadImage(photoUrl).then((img) => { if (alive) setPhoto(img); }, () => { if (alive) setPhoto(null); });
    return () => { alive = false; };
  }, [photoUrl]);
  // a photograph picked from the device stays on the device: drawn from a local blob, never uploaded
  useEffect(() => () => { if (ownPhoto) URL.revokeObjectURL(ownPhoto); }, [ownPhoto]);
  const [withLink, setWithLink] = useState(false);
  const content: PostContent = { ...defaults, ...edits };

  // the lines of the designer's compositions, from the meeting; each one editable before download
  const flyerBase = useMemo<FlyerText>(() => flyerDefaults({
    title: e.title, starts_at: e.starts_at, ends_at: e.ends_at, price: e.price, activity: e.activity_name ?? '',
    instructor: people.instructor?.full_name ?? '', speaker: people.speaker?.full_name ?? '', topic: e.lecture_topic ?? '',
    siteName: people.site?.name ?? '', address: e.location?.trim() || people.site?.address || '',
  }), [e, people.instructor, people.speaker, people.site]);
  const [flyerEdits, setFlyerEdits] = useState<Partial<FlyerText>>({});
  const flyerText: FlyerText = { ...flyerBase, ...flyerEdits };

  // the people layout: the meeting's instructor and speaker, their portraits from the `people` bucket
  const cast = useMemo(() => [
    people.instructor && { key: 'instructor', name: people.instructor.full_name, role: people.instructor.role_label || (e.activity_name ? `${e.activity_name}` : 'הדרכה'), photo: people.instructor.photo_path },
    people.speaker && { key: 'speaker', name: people.speaker.full_name, role: people.speaker.role_label || 'הרצאת אורח', photo: people.speaker.photo_path },
  ].filter(Boolean) as { key: string; name: string; role: string; photo: string | null }[], [people.instructor, people.speaker, e.activity_name]);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [portraits, setPortraits] = useState<Record<string, HTMLImageElement | null>>({});
  useEffect(() => {
    let alive = true;
    const urls: string[] = [];
    for (const p of cast) {
      if (!p.photo) continue;
      personImageUrl(p.photo).then((u) => { urls.push(u); return loadImage(u); })
        .then((img) => { if (alive) setPortraits((x) => ({ ...x, [p.key]: img })); }, () => undefined);
    }
    return () => { alive = false; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [cast]);
  const postPeople: PostPerson[] = cast.filter((p) => !hidden.has(p.key)).map((p) => ({ img: portraits[p.key] ?? null, name: p.name, role: p.role }));

  // sponsors' and suppliers' logos for the "בתודה ל…" row, chosen from the shared library
  const library = useMarketingFiles();
  const [logoPaths, setLogoPaths] = useState<string[]>([]);
  const [logoImgs, setLogoImgs] = useState<Record<string, HTMLImageElement>>({});
  useEffect(() => {
    let alive = true;
    const urls: string[] = [];
    for (const path of logoPaths) {
      if (logoImgs[path]) continue;
      marketingImageUrl(path).then((u) => { urls.push(u); return loadImage(u); })
        .then((img) => { if (alive) setLogoImgs((x) => ({ ...x, [path]: img })); }, () => undefined);
    }
    return () => { alive = false; };
    // logoImgs is a cache: reading it does not need to re-run the loads
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logoPaths]);
  const postLogos = logoPaths.map((p) => logoImgs[p]).filter(Boolean) as HTMLImageElement[];

  // channel links (so the reports know where registrations came from): suggested per channel, changeable
  const active = useMemo(() => [...(links.data ?? [])].filter((l) => l.is_active).sort((a, b) => a.created_at.localeCompare(b.created_at)), [links.data]);
  const suggest = (key: string, code: string, label: RegExp) => {
    const src = sources.data?.find((x) => x.key === key);
    const mine = active.filter((l) => src && l.source_id === src.id);
    return (mine.find((l) => l.code === code) ?? mine.find((l) => label.test(l.label)) ?? mine[0])?.id ?? '';
  };
  const [igPick, setIgPick] = useState<string | null>(null);
  const [waPick, setWaPick] = useState<string | null>(null);
  const igId = igPick ?? suggest('instagram', 'ig-bio', /ביו/);
  const waId = waPick ?? suggest('whatsapp_group', 'wa-group', /קבוצ/);
  const igLink = active.find((l) => l.id === igId);
  const waLink = active.find((l) => l.id === waId);
  const publicUrl = registerUrl(e.public_code, igLink?.code);
  const waUrl = registerUrl(e.public_code, waLink?.code);
  // a link printed on the image is for typing: no protocol and no tracking query (nobody types "?ref=…")
  const shownLink = publicUrl.replace(/^https?:\/\//, '').replace(/\?.*$/, '');
  // the image never says "the link is in the bio" right above a printed link
  const drawnCta = withLink && /בביו/.test(content.cta) ? 'הירשמו בקישור' : content.cta;
  const drawn: PostContent = { ...content, cta: drawnCta, link: withLink ? shownLink : '' };

  const canvases = useRef<Partial<Record<PostFormat, HTMLCanvasElement | null>>>({});
  const [fontsReady, setFontsReady] = useState(false);

  useEffect(() => {
    let alive = true;
    loadPostFonts().then(() => { if (alive) setFontsReady(true); });
    return () => { alive = false; };
  }, []);

  const drawKey = JSON.stringify({ drawn, theme, layout, flyer: flyerText, who: postPeople.map((p) => [p.name, p.role, !!p.img]), logos: postLogos.length });
  const latest = useRef({ postPeople, postLogos });
  latest.current = { postPeople, postLogos };
  useEffect(() => {
    if (!fontsReady) return;
    const art = ownPhoto ? DEVICE_ART : (PHOTOS.find((x) => x.key === photoKey) ?? PHOTOS[0]);
    const c = JSON.parse(drawKey) as { drawn: PostContent; theme: PostTheme; layout: PostLayout; flyer: FlyerText };
    const { postPeople: ppl, postLogos: lgs } = latest.current;
    for (const f of FORMATS) {
      const canvas = canvases.current[f.value];
      if (canvas) drawPost(canvas, c.drawn, f.value, { layout: c.layout, theme: c.theme, photo, art, people: ppl, logos: lgs, flyer: c.flyer });
    }
  }, [fontsReady, drawKey, photo, ownPhoto, photoKey]);

  const date = ilParts(e.starts_at).date;
  const save = async (fmt: PostFormat) => {
    const canvas = canvases.current[fmt];
    if (!canvas) throw new Error('no canvas');
    const blob = await canvasToPng(canvas);
    downloadFile(`hemshech-tnua-${FORMATS.find((x) => x.value === fmt)!.file}-${date}.png`, blob);
  };
  const download = async (fmts: PostFormat[]) => {
    try {
      for (const f of fmts) await save(f);
      toast.success(fmts.length > 1 ? 'שלושת הקבצים ירדו' : fmts[0] === 'story' ? 'הסטורי ירד' : 'הפוסט ירד');
    } catch {
      toast.error('לא הצלחנו ליצור את התמונה. נסו שוב.');
    }
  };

  const cap: CaptionInput = {
    type: e.type,
    org,
    title: e.title,
    date: content.date,
    time: content.time,
    place: content.place,
    activity: e.activity_name ?? '',
    speakerName: content.speakerName,
    topic: content.topic,
    description: e.description ?? '',
  };
  const igText = instagramCaption(cap, content.cta === CTA_OPTIONS[0] ? 'ההרשמה בקישור בביו.' : `להרשמה:\n${publicUrl}`);
  const waText = whatsappGroupMessage(cap, waUrl);

  const set = <K extends keyof PostContent>(k: K, v: PostContent[K]) => setEdits((x) => ({ ...x, [k]: v }));
  const missingSpeaker = e.type === 'friday' && (!people.speaker || !e.lecture_topic);
  const titleWords = words(content.title);
  const current = FORMATS.find((f) => f.value === format)!;

  return (
    <div className="flex min-w-0 flex-col gap-5">
      {missingSpeaker && (
        <Notice tone="warn" icon="alert">
          {!people.speaker && !e.lecture_topic ? 'עוד לא נקבעו מרצה ונושא.' : !people.speaker ? 'עוד אין מרצה.' : 'עוד לא נקבע נושא להרצאה.'}{' '}
          אפשר ליצור הזמנה גם עכשיו, אבל הזמנה עם מרצה ונושא מביאה יותר נרשמים.{' '}
          <ButtonLink to={`/app/events/${e.id}/edit`} variant="ghost" size="sm">עריכת המפגש</ButtonLink>
        </Notice>
      )}
      {people.speaker && people.speaker.status !== 'approved' && (
        <Notice tone="warn" icon="alert">{people.speaker.full_name}: עדיין אין אישור. כדאי לאשר לפני שמפרסמים.</Notice>
      )}
      {e.status === 'draft' && <Notice tone="light" icon="alert">המפגש עדיין טיוטה. הקישור יעבוד רק אחרי פתיחת ההרשמה (בלשונית "סקירה").</Notice>}

      <p className="max-w-3xl text-body text-ink-soft">
        מכינים הזמנה בשלושה צעדים: בוחרים עיצוב, בודקים את הטקסט, מורידים ומפרסמים. מקבלים פוסט, סטורי ופוסט ריבועי, טקסט לאינסטגרם והודעה לוואטסאפ.
      </p>

      <div className="grid min-w-0 grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-rows-[auto_auto_1fr]">
        {/* 1 · design */}
        <Panel title="1 · עיצוב" className="min-w-0 lg:col-start-1 lg:row-start-1">
          <div className="flex flex-col gap-5">
            <fieldset>
              <legend className="mb-1.5 text-small font-medium">סוג העיצוב</legend>
              <div className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-4">
                {LAYOUTS.map((l) => (
                  <Choice key={l.value} on={layout === l.value} onClick={() => setLayout(l.value)}>
                    <span className="font-bold">{l.label}</span>
                    <span className="text-small font-normal text-muted">{l.hint}</span>
                  </Choice>
                ))}
              </div>
            </fieldset>
            {(layout === 'photo' || layout === 'band' || layout === 'schedule') && (
              <fieldset>
                <legend className="mb-1.5 text-small font-medium">צילום</legend>
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-7 lg:grid-cols-4 2xl:grid-cols-7">
                  {PHOTOS.map((ph) => {
                    const on = !ownPhoto && photoKey === ph.key;
                    return (
                      <button
                        key={ph.key}
                        type="button"
                        aria-pressed={on}
                        onClick={() => { setOwnPhoto(null); setOwnPhotoPath(null); setPhotoKey(ph.key); }}
                        className={cx('relative overflow-hidden rounded-[var(--radius-control)] text-start outline-offset-2', on ? 'ring-[3px] ring-ink' : 'ring-1 ring-edge hover:ring-ink/50')}
                      >
                        <img src={ph.url} alt="" className={cx('aspect-[4/5] w-full object-cover', ph.mirror && '-scale-x-100')} loading="lazy" />
                        <span className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-ink/85 px-1.5 py-1 text-[0.72rem] leading-tight font-semibold text-light">
                          {on && <Tri />}
                          {ph.label}
                        </span>
                      </button>
                    );
                  })}
                  {(library.data ?? []).filter((x) => x.kind === 'photos').map((x) => (
                    <LibraryPhoto key={x.path} file={x} on={ownPhotoPath === x.path} onPick={(url) => { setOwnPhotoPath(x.path); setOwnPhoto(url); }} />
                  ))}
                  <label className={cx(
                    'flex aspect-[4/5] cursor-pointer flex-col items-center justify-center gap-1 rounded-[var(--radius-control)] border p-1 text-center text-[0.78rem] leading-tight font-semibold has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-ink',
                    ownPhoto ? 'border-solid border-ink bg-paper' : 'border-control-line bg-paper hover:border-ink',
                  )}>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      onChange={(x) => {
                        const f = x.target.files?.[0];
                        if (f && f.size < 25_000_000) { setOwnPhotoPath(null); setOwnPhoto(URL.createObjectURL(f)); }
                        x.target.value = '';
                      }}
                    />
                    {ownPhoto && !ownPhotoPath ? <Tri /> : <Icon name="image" size={22} />}
                    <span>בחירה מהמכשיר</span>
                  </label>
                </div>
                <p className="mt-1.5 text-small text-muted">תמונת הנוף היא הדמיה שנוצרה לעמותה. לצילום של אנשים בוחרים צילום אמיתי מהמכשיר (נשאר במכשיר), או מעלים אותו לספרייה של העמותה כדי להשתמש בו שוב.</p>
                <UploadButton kind="photos" label="העלאת צילום לספרייה" className="mt-2" />
              </fieldset>
            )}
            {layout === 'people' && (
              <fieldset>
                <legend className="mb-1.5 text-small font-medium">מי בתמונה</legend>
                {cast.length ? (
                  <div className="flex flex-col gap-1">
                    {cast.map((p) => (
                      <Checkbox key={p.key} label={<>{p.name} <span className="text-muted">· {p.role}</span></>}
                        hint={p.photo ? undefined : 'אין תמונה בכרטיס. מוסיפים תמונה בעמוד "מרצים ומדריכים".'}
                        checked={!hidden.has(p.key)}
                        onChange={(v) => setHidden((x) => { const n = new Set(x); if (v) n.delete(p.key); else n.add(p.key); return n; })} />
                    ))}
                  </div>
                ) : (
                  <p className="text-small text-muted">למפגש עוד אין מדריך או מרצה. בוחרים אותם בעריכת המפגש, והתמונות שלהם מופיעות כאן לבד.</p>
                )}
              </fieldset>
            )}
            <LogoPicker library={library.data ?? []} loading={library.isLoading} error={library.error} chosen={logoPaths}
              onToggle={(path, on) => setLogoPaths((x) => (on ? [...x, path] : x.filter((y) => y !== path)))}
              drawnOn={layout === 'people' || flyer} onPeople={() => setLayout('people')} />
            {!flyer && <fieldset>
              <legend className="mb-1.5 text-small font-medium">צבע הרקע</legend>
              <div className="flex flex-wrap gap-2">
                {(['navy', 'beige'] as PostTheme[]).map((t) => (
                  <Choice key={t} on={theme === t} onClick={() => setTheme(t)} row>
                    <span className={cx('h-5 w-5 rounded-tag border border-ink/50', t === 'navy' ? 'bg-ink' : 'bg-light')} aria-hidden="true" />
                    {t === 'navy' ? 'כחול כהה' : 'בז׳'}
                  </Choice>
                ))}
              </div>
            </fieldset>}
          </div>
        </Panel>

        {/* the preview: right under step 1 on a phone, beside the steps (sticky) on a wide screen */}
        <section aria-label="תצוגה מקדימה" className="min-w-0 rounded-[var(--radius-panel)] border border-edge bg-paper p-4 sm:p-5 lg:sticky lg:top-6 lg:col-start-2 lg:row-span-3 lg:row-start-1">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-heading font-semibold">תצוגה מקדימה</h2>
            <Segmented label="גודל" options={FORMATS.map((f) => ({ value: f.value, label: f.label }))} value={format} onChange={setFormat} />
          </div>
          {!fontsReady && <p className="mt-2 text-small text-muted">טוען גופנים…</p>}
          <div className="mt-4 flex justify-center rounded-[var(--radius-control)] bg-mist p-3 sm:p-4">
            {FORMATS.map((f) => {
              const { w, h } = POST_SIZE[f.value];
              return (
                <div key={f.value} className={cx('min-w-0', f.value !== format && 'hidden')} style={{ width: `min(100%, calc(min(70vh, 760px) * ${w / h}))` }}>
                  <canvas
                    ref={(el) => { canvases.current[f.value] = el; }}
                    width={w}
                    height={h}
                    className="block h-auto w-full shadow-sm"
                    role="img"
                    aria-label={`תצוגה מקדימה: ${f.label}, ${w}×${h}`}
                  />
                </div>
              );
            })}
          </div>
          <p className="mt-2 text-center text-small text-muted"><span className="num" dir="ltr">{POST_SIZE[format].w}×{POST_SIZE[format].h}</span></p>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <Button icon="download" onClick={() => download([format])} disabled={!fontsReady}>הורדת {current.noun}</Button>
            <Button icon="download" variant="ghost" onClick={() => download(FORMATS.map((f) => f.value))} disabled={!fontsReady}>הורדת שלושת הגדלים</Button>
          </div>
        </section>

        {/* 2 · text */}
        <Panel title="2 · טקסט" className="min-w-0 lg:col-start-1 lg:row-start-2">
          {flyer ? (
            <FlyerFields style={layout} value={flyerText} edited={Object.keys(flyerEdits).length > 0}
              onChange={(k, v) => setFlyerEdits((x) => ({ ...x, [k]: v }))} onReset={() => setFlyerEdits({})} />
          ) : (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1fr)]">
              <Input label="שורה מעל" value={content.kicker} onChange={(x) => set('kicker', x.target.value)} maxLength={40} />
              <Input
                label="כותרת"
                hint={<span className={titleWords > 5 ? 'font-medium text-warn' : undefined}>{titleWords}/5 מילים</span>}
                value={content.title}
                onChange={(x) => set('title', x.target.value)}
                maxLength={40}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input label="תאריך" value={content.date} onChange={(x) => set('date', x.target.value)} maxLength={40} />
              <Input label="שעות" ltr value={content.time} onChange={(x) => set('time', x.target.value)} maxLength={20} />
            </div>
            <Input label="מה בתוכנית" hint="מפרידים בנקודה אמצעית (·): יוגה · קפה ונשנושים" value={content.program} onChange={(x) => set('program', x.target.value)} maxLength={90} />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input label="שם המרצה" value={content.speakerName} onChange={(x) => set('speakerName', x.target.value)} maxLength={60} />
              <Input label="מקום" value={content.place} onChange={(x) => set('place', x.target.value)} maxLength={60} />
            </div>
            <Input label="נושא ההרצאה" value={content.topic} onChange={(x) => set('topic', x.target.value)} maxLength={160} />
            <Select label="קריאה להרשמה" value={content.cta} onChange={(x) => set('cta', x.target.value)}>
              {CTA_OPTIONS.map((o) => <option key={o} value={o}>{o}</option>)}
            </Select>
            {Object.keys(edits).length > 0 && (
              <div><Button variant="ghost" size="sm" icon="undo" onClick={() => setEdits({})}>חזרה לפרטי המפגש</Button></div>
            )}
          </div>
          )}
        </Panel>

        {/* 3 · publish, per channel */}
        <Panel title="3 · פרסום" className="min-w-0 lg:col-start-1 lg:row-start-3">
          <div className="flex flex-col gap-5">
            <Channel
              title="אינסטגרם"
              text={igText}
              onCopy={() => copy(igText, 'הטקסט לאינסטגרם הועתק')}
              copyLabel="העתקת הטקסט"
              link={<LinkPick label="קישור לביו ולתמונה" value={igId} onChange={setIgPick} links={active} url={publicUrl} onCopy={() => copy(publicUrl, 'הקישור הועתק')} />}
              extra={<Checkbox label="להוסיף את הקישור לתמונה" hint={<span dir="ltr" className="num break-all">{shownLink}</span>} checked={withLink} onChange={setWithLink} />}
              downloads={
                <>
                  <Button icon="download" variant="secondary" onClick={() => download(['portrait'])} disabled={!fontsReady}>הורדת פוסט</Button>
                  <Button icon="download" variant="secondary" onClick={() => download(['story'])} disabled={!fontsReady}>הורדת סטורי</Button>
                </>
              }
            />
            <Channel
              title="קבוצות וואטסאפ"
              text={waText}
              onCopy={() => copy(waText, 'ההודעה הועתקה')}
              copyLabel="העתקת ההודעה"
              link={<LinkPick label="קישור בהודעה" value={waId} onChange={setWaPick} links={active} url={waUrl} onCopy={() => copy(waUrl, 'הקישור הועתק')} />}
              downloads={<Button icon="download" variant="secondary" onClick={() => download(['square'])} disabled={!fontsReady}>הורדת פוסט ריבועי</Button>}
            />
          </div>
        </Panel>
      </div>
    </div>
  );
}

/** The lines of the designer's compositions (flyers.ts), every one editable; the schedule as rows of time · what · detail. */
function FlyerFields({ style, value: v, edited, onChange, onReset }: {
  style: PostLayout; value: FlyerText; edited: boolean;
  onChange: <K extends keyof FlyerText>(k: K, v: FlyerText[K]) => void; onReset: () => void;
}) {
  const setItem = (i: number, patch: Partial<FlyerItem>) => onChange('items', v.items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input label="כותרת (שם המפגש)" value={v.title} onChange={(x) => onChange('title', x.target.value)} maxLength={30} />
        <Input label="שורת משנה" value={v.tagline} onChange={(x) => onChange('tagline', x.target.value)} maxLength={60} />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Input label="יום ותאריך" value={v.day} onChange={(x) => onChange('day', x.target.value)} maxLength={24} />
        <Input label="שעות" ltr value={v.time} onChange={(x) => onChange('time', x.target.value)} maxLength={20} />
        <Input label="מחיר" hint="ריק: בלי שורת מחיר" value={v.price} onChange={(x) => onChange('price', x.target.value)} maxLength={16} />
      </div>
      {style === 'band' && (
        <>
          <Input label="ספירה לאחור" hint="מחושב מהתאריך. ריק: בלי השורה" value={v.countdown} onChange={(x) => onChange('countdown', x.target.value)} maxLength={40} />
          <Input label="מה בבוקר (בעמודה השמאלית)" value={v.summary} onChange={(x) => onChange('summary', x.target.value)} maxLength={90} />
        </>
      )}
      {style === 'stripes' && <Input label="מקום" value={v.place} onChange={(x) => onChange('place', x.target.value)} maxLength={70} />}
      {style !== 'band' && (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-small font-medium">לוח הזמנים</legend>
          {v.items.map((it, i) => (
            <div key={i} className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-end gap-2 rounded-[var(--radius-control)] border border-edge p-2">
              <Input label="שעה" ltr value={it.time} onChange={(x) => setItem(i, { time: x.target.value })} maxLength={8} />
              <Input label="מה" value={it.text} onChange={(x) => setItem(i, { text: x.target.value })} maxLength={60} />
              <IconButton icon="close" label="הסרת השורה" onClick={() => onChange('items', v.items.filter((_, j) => j !== i))} />
              <div className="col-span-3">
                <Input label="פירוט (לא חובה)" value={it.sub} onChange={(x) => setItem(i, { sub: x.target.value })} maxLength={140} />
              </div>
            </div>
          ))}
          {v.items.length < 5 && (
            <div><Button size="sm" variant="ghost" icon="plus" onClick={() => onChange('items', [...v.items, { time: '', text: '', sub: '' }])}>הוספת שורה</Button></div>
          )}
        </fieldset>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Input label="שורת הדחיפות" value={v.limited} onChange={(x) => onChange('limited', x.target.value)} maxLength={40} />
        <Input label="איפה נרשמים" value={v.more} onChange={(x) => onChange('more', x.target.value)} maxLength={50} />
      </div>
      <Input label="מעל הלוגואים" value={v.partners} onChange={(x) => onChange('partners', x.target.value)} maxLength={20} />
      {edited && <div><Button variant="ghost" size="sm" icon="undo" onClick={onReset}>חזרה לפרטי המפגש</Button></div>}
    </div>
  );
}

/** One channel: its link, the text to paste and copy, and the image sizes that channel uses. */
function Channel({ title, text, onCopy, copyLabel, link, extra, downloads }: {
  title: string; text: string; onCopy: () => void; copyLabel: string; link: ReactNode; extra?: ReactNode; downloads: ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-[var(--radius-control)] border border-edge p-3.5 sm:p-4">
      <h3 className="text-body font-semibold">{title}</h3>
      <div className="mt-3 flex flex-col gap-3">
        {link}
        {extra}
        {/* a long text scrolls in its box: focusable, so it scrolls from the keyboard too */}
        <div tabIndex={0} role="region" aria-label={`הטקסט ל${title}`} className="max-h-72 overflow-y-auto rounded-[var(--radius-control)] bg-mist px-3.5 py-3 text-body-sm leading-relaxed break-words whitespace-pre-line select-all focus-visible:outline-3 focus-visible:outline-ink">{text}</div>
        <div className="flex flex-wrap gap-2">
          <Button icon="copy" onClick={onCopy}>{copyLabel}</Button>
          {downloads}
        </div>
      </div>
    </section>
  );
}

/** Which registration link a channel uses: the general one or a channel link, so registrations are counted per channel. */
function LinkPick({ label, value, onChange, links, url, onCopy }: {
  label: string; value: string; onChange: (v: string) => void; links: ReferralLink[]; url: string; onCopy: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Select label={label} value={value} onChange={(x) => onChange(x.target.value)} hint={links.length ? undefined : 'אפשר ליצור קישור לכל ערוץ בלשונית "סקירה", כדי לדעת כמה נרשמו מכל ערוץ.'}>
        <option value="">הקישור הכללי</option>
        {links.map((l) => <option key={l.id} value={l.id}>{l.label} ({l.code})</option>)}
      </Select>
      <div className="flex min-w-0 items-center gap-2">
        <span dir="ltr" className="min-w-0 flex-1 truncate text-left text-small text-muted">{url}</span>
        <Button size="sm" variant="ghost" icon="copy" onClick={onCopy} className="shrink-0">העתקת הקישור</Button>
      </div>
    </div>
  );
}

/** A large choice: selected is told by a 2px navy frame, the weight and a leading ◀, not by colour alone. */
function Choice({ on, onClick, children, row = false }: { on: boolean; onClick: () => void; children: ReactNode; row?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cx(
        'relative flex min-h-11 rounded-[var(--radius-control)] bg-paper py-2 text-start font-semibold text-ink transition-colors',
        row ? 'items-center gap-2' : 'flex-col items-start gap-0.5',
        on ? 'border-2 border-ink pe-[13px] ps-[30px]' : 'border border-control-line pe-3.5 ps-[31px] hover:border-ink',
      )}
    >
      {on && <Tri className={cx("absolute start-3", row ? "top-1/2 -translate-y-1/2" : "top-[1.05rem]")} />}
      {children}
    </button>
  );
}

/** One upload into the library (logos or photographs); the file is shrunk in the browser first. */
function UploadButton({ kind, label, className = '' }: { kind: MarketingKind; label: string; className?: string }) {
  const upload = useUploadMarketing();
  const toast = useToast();
  return (
    <label className={cx('inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-[var(--radius-control)] border border-control-line bg-paper px-3.5 text-small font-semibold text-ink hover:border-ink has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-ink', upload.isPending && 'opacity-60', className)}>
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        disabled={upload.isPending}
        onChange={(x) => {
          const f = x.target.files?.[0];
          x.target.value = '';
          if (!f) return;
          upload.mutate({ file: f, kind }, {
            onSuccess: () => toast.success(kind === 'logos' ? 'הלוגו נוסף לספרייה' : 'הצילום נוסף לספרייה'),
            onError: (e) => toast.error(e instanceof ImageError ? e.message : errorMessage(e)),
          });
        }}
      />
      <Icon name="plus" size={18} />
      {upload.isPending ? 'מעלה…' : label}
    </label>
  );
}

/** A library image as a blob: URL (so a canvas it is drawn on stays exportable); null while it loads or if it fails. */
function useBlob(path: string) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    let made: string | null = null;
    marketingImageUrl(path).then((u) => { made = u; if (alive) setUrl(u); else URL.revokeObjectURL(u); }, () => undefined);
    return () => { alive = false; if (made) URL.revokeObjectURL(made); };
  }, [path]);
  return url;
}

function LibraryPhoto({ file, on, onPick }: { file: MarketingFile; on: boolean; onPick: (url: string) => void }) {
  const url = useBlob(file.path);
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label="צילום מהספרייה"
      disabled={!url}
      onClick={async () => { const u = await marketingImageUrl(file.path); onPick(u); }}
      className={cx('relative overflow-hidden rounded-[var(--radius-control)] bg-mist outline-offset-2', on ? 'ring-[3px] ring-ink' : 'ring-1 ring-edge hover:ring-ink/50')}
    >
      {url ? <img src={url} alt="" className="aspect-[4/5] w-full object-cover" /> : <span className="block aspect-[4/5] w-full" />}
      {on && <span className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-ink/85 px-1.5 py-1 text-[0.72rem] font-semibold text-light"><Tri />נבחר</span>}
    </button>
  );
}

/** The sponsors' and suppliers' logos: pick which appear in the "בתודה ל…" row, add new ones, remove old ones. */
function LogoPicker({ library, loading, error, chosen, onToggle, drawnOn, onPeople }: {
  library: MarketingFile[]; loading: boolean; error: unknown; chosen: string[]; onToggle: (path: string, on: boolean) => void;
  drawnOn: boolean; onPeople: () => void;
}) {
  const logos = library.filter((x) => x.kind === 'logos');
  return (
    <fieldset>
      <legend className="mb-1.5 text-small font-medium">לוגואים של ספקים ותורמים (בתודה ל…)</legend>
      {error ? <p className="text-small text-warn">לא הצלחנו לטעון את הספרייה: {errorMessage(error)}</p> : loading ? <p className="text-small text-muted">טוען…</p> : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-3 2xl:grid-cols-5">
          {logos.map((l) => <LogoTile key={l.path} file={l} on={chosen.includes(l.path)} onToggle={(v) => onToggle(l.path, v)} />)}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <UploadButton kind="logos" label="העלאת לוגו" />
        {!drawnOn && chosen.length > 0 && (
          <Button size="sm" variant="ghost" onClick={onPeople}>שורת התודה מופיעה בעיצוב "מרצה ומדריך": מעבר אליו</Button>
        )}
      </div>
      <p className="mt-1.5 text-small text-muted">לוגו עם רקע שקוף (PNG) נראה הכי טוב. הספרייה משותפת לכל המפגשים.</p>
    </fieldset>
  );
}

function LogoTile({ file, on, onToggle }: { file: MarketingFile; on: boolean; onToggle: (v: boolean) => void }) {
  const url = useBlob(file.path);
  const remove = useDeleteMarketing();
  const toast = useToast();
  const confirm = useConfirm();
  return (
    <div className="relative">
      <button
        type="button"
        aria-pressed={on}
        aria-label={on ? 'לוגו נבחר: הסרה מהתמונה' : 'בחירת הלוגו לתמונה'}
        onClick={() => onToggle(!on)}
        className={cx('flex aspect-[3/2] w-full items-center justify-center rounded-[var(--radius-control)] bg-light px-2 pb-2 pt-8 outline-offset-2', on ? 'ring-[3px] ring-ink' : 'ring-1 ring-edge hover:ring-ink/50')}
      >
        {url ? <img src={url} alt="" className="max-h-full max-w-full object-contain" /> : null}
        {on && <span className="absolute start-1 top-1"><Tri /></span>}
      </button>
      <button
        type="button"
        aria-label="מחיקת הלוגו מהספרייה"
        title="מחיקה מהספרייה"
        disabled={remove.isPending}
        onClick={async () => {
          const ok = await confirm({ title: 'למחוק את הלוגו מהספרייה?', body: 'הלוגו יימחק לכל המפגשים. תמונות שכבר הורדו לא משתנות.', confirm: 'מחיקה', cancel: 'לא, להשאיר', danger: true });
          if (!ok) return;
          if (on) onToggle(false);
          remove.mutate(file.path, { onSuccess: () => toast.success('הלוגו נמחק מהספרייה'), onError: (e) => toast.error(errorMessage(e)) });
        }}
        className="absolute end-0.5 top-0.5 inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-control)] bg-paper/90 text-ink-soft hover:text-ink"
      >
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
