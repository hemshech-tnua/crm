import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { useEvent, useSettings, useSites, useSpeakers, useEventsWithStats } from '@/lib/data';
import { errorMessage } from '@/lib/errors';
import { addDays, fmtDayLong, fromIl, ilParts, nextFriday, todayIl } from '@/lib/dates';
import { DISMISS_UNSAVED, EVENT_STATUS_LABEL, EVENT_TYPE_LABEL } from '@/lib/labels';
import { useTitle } from '@/lib/title';
import { useUnsavedGuard } from '@/lib/unsaved';
import { useHideTabBar } from '@/ui/chrome';
import type { EventRow, EventStatus, EventType, Settings, Site, Speaker } from '@/lib/types';
import { Button, ChoiceGroup, ErrorBox, Input, Notice, PageHeader, Panel, Select, Skeleton, Textarea, Checkbox, cx } from '@/ui/kit';
import { useToast } from '@/ui/feedback';
import { isPaymentUrl, parseAmount } from '@/lib/money';
import { DEFAULT_TIMES, DEFAULT_TITLE, useInvalidateEvent } from './queries';
import { StatusBadge, hasStarted } from './shared';

type Form = {
  type: EventType;
  title: string;
  date: string;
  start: string;
  end: string;
  site_id: string;
  location: string;
  capacity: string;
  waitlist_enabled: boolean;
  closes_early: boolean;
  closes_date: string;
  closes_time: string;
  activity_name: string;
  instructor_id: string;
  speaker_id: string;
  lecture_topic: string;
  lecture_description: string;
  description: string;
  internal_notes: string;
  status: EventStatus;
  price: string;
  payment_url: string;
  pair_payment_url: string;
  payment_note: string;
  arrival_notes: string;
  maps_url: string;
};
type Errors = Partial<Record<keyof Form | 'form', string>>;

const ACTIVITY_SUGGESTIONS = ['יוגה', 'פילאטיס', 'יוגה ופילאטיס', 'יוגה עדינה'];

/**
 * A payment link typed without its scheme ("pay.example.org/x", "//pay…") gets https:// in front. Anything with a
 * scheme is left as typed, so an http:// link is still refused by the check below.
 */
function withHttps(v: string): string {
  const t = v.trim();
  if (!t || /^[a-z][a-z0-9+.-]*:/i.test(t)) return t;
  if (t.startsWith('//')) return `https:${t}`;
  return /^[^\s/]+\.[^\s/]+/.test(t) ? `https://${t}` : t;
}

/** A meeting may run past midnight, but not into the next day: an end before the start and after this is a typo. */
const LATEST_NEXT_DAY_END = '06:00';
/**
 * A meeting that ends before its start time, by 06:00, ends the next day (a bonfire 20:00–01:00). The form keeps one date,
 * the start's; the end is placed on the day after.
 */
function overnight(f: Pick<Form, 'start' | 'end'>): boolean {
  return /^\d{2}:\d{2}$/.test(f.start) && /^\d{2}:\d{2}$/.test(f.end) && f.end < f.start && f.end <= LATEST_NEXT_DAY_END;
}
function endsAt(f: Pick<Form, 'date' | 'start' | 'end'>): string {
  return fromIl(overnight(f) ? addDays(f.date, 1) : f.date, f.end);
}

/** The coming Friday at 09:00 that has not started yet. */
function defaultFriday(): string {
  const d = nextFriday(todayIl());
  return new Date(fromIl(d, DEFAULT_TIMES.friday[0])).getTime() > Date.now() ? d : addDays(d, 7);
}

function newForm(settings: Settings | undefined, sites: Site[], taken: Set<string>): Form {
  const siteId = settings?.default_site_id ?? sites.find((s) => s.is_active)?.id ?? '';
  // S12: the first coming Friday that does not have a Friday meeting yet
  let date = defaultFriday();
  for (let i = 0; i < 12 && taken.has(date); i++) date = addDays(date, 7);
  return {
    type: 'friday',
    title: DEFAULT_TITLE.friday,
    date,
    start: DEFAULT_TIMES.friday[0],
    end: DEFAULT_TIMES.friday[1],
    site_id: siteId,
    location: sites.find((s) => s.id === siteId)?.address ?? '',
    capacity: settings?.default_capacity ? String(settings.default_capacity) : '',
    waitlist_enabled: true,
    closes_early: false,
    closes_date: addDays(date, -1),
    closes_time: '20:00',
    activity_name: 'יוגה',
    instructor_id: '',
    speaker_id: '',
    lecture_topic: '',
    lecture_description: '',
    description: '',
    internal_notes: '',
    status: 'draft',
    price: '',
    payment_url: '',
    pair_payment_url: '',
    payment_note: '',
    arrival_notes: '',
    maps_url: '',
  };
}

function formFromEvent(e: EventRow): Form {
  const s = ilParts(e.starts_at);
  const en = ilParts(e.ends_at);
  const c = e.registration_closes_at ? ilParts(e.registration_closes_at) : null;
  return {
    type: e.type,
    title: e.title,
    date: s.date,
    start: s.time,
    end: en.time,
    site_id: e.site_id,
    location: e.location ?? '',
    capacity: e.capacity != null ? String(e.capacity) : '',
    waitlist_enabled: e.waitlist_enabled,
    closes_early: !!c,
    closes_date: c?.date ?? addDays(s.date, -1),
    closes_time: c?.time ?? '20:00',
    activity_name: e.activity_name ?? '',
    instructor_id: e.instructor_id ?? '',
    speaker_id: e.speaker_id ?? '',
    lecture_topic: e.lecture_topic ?? '',
    lecture_description: e.lecture_description ?? '',
    description: e.description ?? '',
    internal_notes: e.internal_notes ?? '',
    status: e.status,
    price: e.price != null && Number(e.price) > 0 ? String(Number(e.price)) : '',
    payment_url: e.payment_url ?? '',
    pair_payment_url: e.pair_payment_url ?? '',
    payment_note: e.payment_note ?? '',
    arrival_notes: e.arrival_notes ?? '',
    maps_url: e.maps_url ?? '',
  };
}

export function EventEditPage() {
  const { id } = useParams();
  const event = useEvent(id);
  const settings = useSettings();
  const sites = useSites();
  const speakers = useSpeakers();
  // a stable key (today's date): a key built from the current time would refetch forever
  const upcoming = useEventsWithStats({ from: fromIl(todayIl(), '00:00'), ascending: true });
  const takenFridays = new Set((upcoming.data ?? []).filter((e) => e.type === 'friday' && e.status !== 'cancelled').map((e) => ilParts(e.starts_at).date));

  useTitle(id ? [event.data ? `עריכה: ${event.data.title}` : 'עריכת מפגש', 'מפגשים'] : ['מפגש חדש', 'מפגשים']);
  const loading = (id && event.isLoading) || settings.isLoading || sites.isLoading || speakers.isLoading || (!id && upcoming.isLoading);
  const error = (id && event.error) || sites.error || speakers.error;

  return (
    <>
      <PageHeader
        title={id ? 'עריכת מפגש' : 'מפגש חדש'}
        back={id ? { to: `/app/events/${id}`, label: 'חזרה למפגש' } : { to: '/app/events', label: 'כל המפגשים' }}
      />
      {loading ? (
        <div className="flex flex-col gap-5">
          <Panel title="סוג ומועד"><Skeleton lines={5} /></Panel>
          <Panel title="מקום"><Skeleton lines={2} /></Panel>
        </div>
      ) : error ? (
        <ErrorBox error={errorMessage(error)} onRetry={() => { event.refetch(); sites.refetch(); speakers.refetch(); }} />
      ) : (
        <EventForm
          key={id ?? 'new'}
          event={id ? event.data : undefined}
          initial={id && event.data ? formFromEvent(event.data) : newForm(settings.data, sites.data ?? [], takenFridays)}
          sites={sites.data ?? []}
          speakers={speakers.data ?? []}
        />
      )}
    </>
  );
}

/** `before`: the meeting as saved (null for a new one): the payment-link rule is checked only when it changes. */
function validate(f: Form, before: Pick<EventRow, 'status' | 'price' | 'payment_url'> | null = null): { errors: Errors; starts?: string; ends?: string; closes?: string | null } {
  const errors: Errors = {};
  const title = f.title.trim();
  if (title.length < 2 || title.length > 120) errors.title = 'צריך כותרת (2 עד 120 תווים).';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.date)) errors.date = 'צריך לבחור תאריך.';
  if (!/^\d{2}:\d{2}$/.test(f.start)) errors.start = 'צריך שעת התחלה.';
  if (!/^\d{2}:\d{2}$/.test(f.end)) errors.end = 'צריך שעת סיום.';
  if (!f.site_id) errors.site_id = 'צריך לבחור מתחם.';
  if (f.location.length > 200) errors.location = 'עד 200 תווים.';
  if (f.capacity.trim() !== '') {
    const n = Number(f.capacity);
    if (!Number.isInteger(n) || n < 1 || n > 1000) errors.capacity = 'צריך מספר שלם בין 1 ל־1000. בלי הגבלה? משאירים ריק.';
  }
  if (f.activity_name.length > 60) errors.activity_name = 'עד 60 תווים.';
  if (f.lecture_topic.length > 160) errors.lecture_topic = 'עד 160 תווים.';
  if (f.lecture_description.length > 600) errors.lecture_description = 'עד 600 תווים.';
  if (f.description.length > 2000) errors.description = 'עד 2000 תווים.';
  if (f.internal_notes.length > 2000) errors.internal_notes = 'עד 2000 תווים.';
  const price = parseAmount(f.price);
  if (price != null && (!/^\d+(\.\d{1,2})?$/.test(f.price.replace(/[,₪\s]/g, '')) || price > 10000)) {
    errors.price = 'סכום בשקלים, למשל 20. ריק = בלי תשלום.';
  }
  if (f.payment_url.trim() && !isPaymentUrl(withHttps(f.payment_url))) errors.payment_url = 'הקישור צריך להתחיל ב־https:// (עד 500 תווים).';
  if (f.payment_url.trim() && !price && !errors.price) errors.price = 'יש קישור לתשלום: צריך גם סכום.';
  if (f.pair_payment_url.trim() && !isPaymentUrl(withHttps(f.pair_payment_url))) errors.pair_payment_url = 'הקישור צריך להתחיל ב־https:// (עד 500 תווים).';
  if (f.pair_payment_url.trim() && !f.payment_url.trim() && !errors.payment_url) errors.pair_payment_url = 'קודם צריך קישור לתשלום לאדם אחד.';
  // a meeting with a fee opens for registration only with a payment link (the database refuses it too)
  const linkRuleTouched = !before || before.status !== f.status || Number(before.price ?? 0) !== (price ?? 0)
    || (before.payment_url ?? '') !== f.payment_url.trim();
  if (price && !f.payment_url.trim() && f.status === 'open' && linkRuleTouched && !errors.payment_url) {
    errors.payment_url = 'מפגש בתשלום נפתח להרשמה רק עם קישור לתשלום. אפשר להוסיף קישור, או לבחור סטטוס טיוטה או הרשמה סגורה.';
  }
  if (f.payment_note.length > 200) errors.payment_note = 'עד 200 תווים.';
  if (f.arrival_notes.length > 600) errors.arrival_notes = 'עד 600 תווים.';
  if (f.maps_url.trim() && !isPaymentUrl(withHttps(f.maps_url))) errors.maps_url = 'הקישור צריך להתחיל ב־https:// (עד 500 תווים).';
  if (errors.date || errors.start || errors.end) return { errors };

  const starts = fromIl(f.date, f.start);
  // ending before the start time (by 06:00) = the next day (after midnight); the same time is no meeting at all
  const ends = endsAt(f);
  if (f.end === f.start) errors.end = 'שעת הסיום צריכה להיות אחרי שעת ההתחלה.';
  else if (f.end < f.start && !overnight(f)) errors.end = `שעת הסיום צריכה להיות אחרי שעת ההתחלה. מפגש שנמשך אחרי חצות יכול להסתיים עד ${LATEST_NEXT_DAY_END}.`;
  let closes: string | null = null;
  if (f.closes_early) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.closes_date) || !/^\d{2}:\d{2}$/.test(f.closes_time)) {
      errors.closes_date = 'צריך תאריך ושעה לסגירת ההרשמה.';
    } else {
      closes = fromIl(f.closes_date, f.closes_time);
      if (new Date(closes) > new Date(ends)) errors.closes_date = 'ההרשמה צריכה להיסגר לפני שהמפגש נגמר.';
    }
  }
  return Object.keys(errors).length ? { errors } : { errors, starts, ends, closes };
}

function EventForm({ event, initial, sites, speakers }: { event?: EventRow; initial: Form; sites: Site[]; speakers: Speaker[] }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const fromDup = params.get('from') === 'dup';
  // a duplicate whose new title did not save: the title arrives typed in (and the form counts as unsaved)
  const location = useLocation();
  const dupTitle = fromDup ? (location.state as { dupTitle?: unknown } | null)?.dupTitle : undefined;
  const toast = useToast();
  const invalidate = useInvalidateEvent();
  const [f, setF] = useState<Form>(() => (typeof dupTitle === 'string' && dupTitle.trim() ? { ...initial, title: dupTitle } : initial));
  const [errors, setErrors] = useState<Errors>({});
  // two quick taps on "שמירה" must not create the meeting twice
  const inFlight = useRef(false);
  const [base] = useState(initial);
  const dirty = JSON.stringify(f) !== JSON.stringify(base);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setF((p) => ({ ...p, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const instructors = useMemo(
    () => speakers.filter((s) => s.kind === 'instructor' && (s.status === 'approved' || s.id === initial.instructor_id)),
    [speakers, initial.instructor_id],
  );
  const lecturers = useMemo(
    () => speakers.filter((s) => s.kind === 'speaker' && (s.status === 'approved' || s.status === 'proposed' || s.id === initial.speaker_id)),
    [speakers, initial.speaker_id],
  );
  const speaker = speakers.find((s) => s.id === f.speaker_id);
  const lockedStatus = f.status === 'completed' || f.status === 'cancelled';

  const changeType = (t: EventType) => {
    setF((p) => {
      const next = { ...p, type: t };
      if (!p.title.trim() || p.title === DEFAULT_TITLE[p.type]) next.title = DEFAULT_TITLE[t];
      const [s0, e0] = DEFAULT_TIMES[p.type];
      if (p.start === s0 && p.end === e0) [next.start, next.end] = DEFAULT_TIMES[t];
      if (t !== 'friday' && p.activity_name === 'יוגה' && !event) next.activity_name = '';
      if (t === 'friday' && !p.activity_name && !event) next.activity_name = 'יוגה';
      return next;
    });
  };

  const changeSite = (id: string) => {
    setF((p) => {
      const prev = sites.find((s) => s.id === p.site_id);
      const nextSite = sites.find((s) => s.id === id);
      const keepLocation = p.location.trim() && p.location !== (prev?.address ?? '');
      return { ...p, site_id: id, location: keepLocation ? p.location : nextSite?.address ?? '' };
    });
  };

  const changeSpeaker = (id: string) => {
    setF((p) => {
      const sp = speakers.find((s) => s.id === id);
      const prevSp = speakers.find((s) => s.id === p.speaker_id);
      // fill the topic from the speaker's card when it is empty or still the previous speaker's topic
      const topic = !p.lecture_topic.trim() || p.lecture_topic === (prevSp?.topic ?? '') ? sp?.topic ?? '' : p.lecture_topic;
      return { ...p, speaker_id: id, lecture_topic: topic };
    });
  };

  const save = useMutation({
    onSettled: () => { inFlight.current = false; },
    mutationFn: async (v: { starts: string; ends: string; closes: string | null }) => {
      const row = {
        type: f.type,
        title: f.title.trim(),
        starts_at: v.starts,
        ends_at: v.ends,
        site_id: f.site_id,
        location: f.location.trim() || null,
        capacity: f.capacity.trim() === '' ? null : Number(f.capacity),
        waitlist_enabled: f.waitlist_enabled,
        registration_closes_at: v.closes,
        activity_name: f.activity_name.trim() || null,
        instructor_id: f.instructor_id || null,
        speaker_id: f.speaker_id || null,
        lecture_topic: f.lecture_topic.trim() || null,
        lecture_description: f.lecture_description.trim() || null,
        description: f.description.trim() || null,
        internal_notes: f.internal_notes.trim() || null,
        price: parseAmount(f.price) || null,
        payment_url: withHttps(f.payment_url) || null,
        pair_payment_url: withHttps(f.pair_payment_url) || null,
        payment_note: f.payment_note.trim() || null,
        arrival_notes: f.arrival_notes.trim() || null,
        maps_url: withHttps(f.maps_url) || null,
        ...(lockedStatus ? {} : { status: f.status }),
      };
      if (event) {
        const { data, error } = await supabase.from('events').update(row).eq('id', event.id).select('id').single();
        if (error) throw error;
        return data.id as string;
      }
      const { data, error } = await supabase.from('events').insert(row).select('id').single();
      if (error) throw error;
      return data.id as string;
    },
    onSuccess: async (id) => {
      await invalidate(id);
      toast.success(event ? 'השינויים נשמרו' : f.status === 'draft' ? 'המפגש נוצר כטיוטה. כשהכול מוכן, פותחים הרשמה.' : 'המפגש נוצר');
      guard.release();
      navigate(`/app/events/${id}`);
      // the form ends far down the page: the meeting opens at its top
      window.scrollTo({ top: 0 });
    },
    onError: (err) => setErrors({ form: errorMessage(err) }),
  });
  // leaving with unsaved changes asks first; the save itself goes through (released right before it navigates)
  const guard = useUnsavedGuard(dirty && !save.isPending);
  // G1: on a phone the save bar is the one fixed element at the bottom, so the tab bar steps aside on this page
  useHideTabBar(true);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;
    const url = withHttps(f.payment_url);
    const pairUrl = withHttps(f.pair_payment_url);
    if (url !== f.payment_url || pairUrl !== f.pair_payment_url) setF((p) => ({ ...p, payment_url: url, pair_payment_url: pairUrl }));
    const v = validate({ ...f, payment_url: url, pair_payment_url: pairUrl }, event ?? null);
    setErrors(v.errors);
    if (Object.keys(v.errors).length || !v.starts || !v.ends) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"], [role="alert"]')?.focus?.());
      return;
    }
    inFlight.current = true;
    save.mutate({ starts: v.starts, ends: v.ends, closes: v.closes ?? null });
  };
  const leave = () => navigate(event ? `/app/events/${event.id}` : '/app/events');
  const saveLabel = event ? 'שמירת השינויים' : 'יצירת המפגש';

  const notFriday = f.type === 'friday' && /^\d{4}-\d{2}-\d{2}$/.test(f.date) && new Date(`${f.date}T12:00:00Z`).getUTCDay() !== 5;
  const isPast = !event && /^\d{4}-\d{2}-\d{2}$/.test(f.date) && /^\d{2}:\d{2}$/.test(f.end) && new Date(endsAt(f)).getTime() < Date.now();
  const started = event && hasStarted(event);
  const nextDay = overnight(f) && /^\d{4}-\d{2}-\d{2}$/.test(f.date);

  // after "שכפול לשבוע הבא" what changes every week (title, speaker, topic) comes first
  const titleField = <Input label="כותרת" required value={f.title} onChange={(e) => set('title', e.target.value)} error={errors.title} maxLength={120} />;
  const speakerField = (
    <Select
      label="מרצה"
      value={f.speaker_id}
      onChange={(e) => changeSpeaker(e.target.value)}
      hint={lecturers.length ? undefined : 'אין עדיין מרצים. מוסיפים במסך מרצים ומדריכים.'}
    >
      <option value="">לא נקבע</option>
      {lecturers.map((s) => (
        <option key={s.id} value={s.id}>
          {s.full_name}{s.topic ? ` · ${s.topic}` : ''}{s.status === 'proposed' ? ' (מחכה לאישור)' : s.status !== 'approved' ? ' (בלי אישור)' : ''}
        </option>
      ))}
    </Select>
  );
  const topicField = <Input label="נושא ההרצאה" value={f.lecture_topic} onChange={(e) => set('lecture_topic', e.target.value)} error={errors.lecture_topic} maxLength={160} />;
  const speakerNotes: ReactNode = (
    <>
      {speaker && speaker.status !== 'approved' && (
        <Notice tone="warn" icon="alert">
          {speaker.full_name}: {speaker.status === 'proposed' ? 'ההצעה עדיין מחכה לאישור מנהלים' : 'אין אישור מנהלים'}. אפשר לשבץ, וכדאי לאשר לפני שמפרסמים.
        </Notice>
      )}
      {speaker?.bio_line && <p className="text-small text-muted">{speaker.bio_line}</p>}
    </>
  );
  const lectureField = (
    <Textarea
      label="תיאור ההרצאה"
      value={f.lecture_description}
      onChange={(e) => set('lecture_description', e.target.value)}
      error={errors.lecture_description}
      maxLength={600}
      rows={3}
      hint={<>מוצג ב"כל הפרטים על המפגש", מתחת לנושא ההרצאה. <span className="whitespace-nowrap"><span className="num">{f.lecture_description.length}</span> מתוך <span className="num">600</span> תווים.</span></>}
    />
  );
  const weekly = fromDup && event?.status === 'draft';

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
      {weekly && (
        <>
          <Notice tone="tide" icon="copy">
            <span className="font-semibold">טיוטה חדשה, משוכפלת מהמפגש הקודם.</span> המרצה והנושא התאפסו: בוחרים מרצה ונושא, בודקים את הכותרת ושומרים.
            אחרי השמירה, בעמוד המפגש מופיע מה עוד חסר והכפתור "פתיחת הרשמה".
          </Notice>
          <Panel title="מה חדש במפגש הזה">
            <div className="flex flex-col gap-4">
              {titleField}
              <div className="grid gap-4 sm:grid-cols-2">{speakerField}{topicField}</div>
              {speakerNotes}
              {lectureField}
            </div>
          </Panel>
        </>
      )}
      {started && (
        <Notice tone="warn" icon="alert">המפגש כבר התחיל. שינוי של התאריך או השעה ישפיע על הדוחות ועל חלון הצ׳ק־אין.</Notice>
      )}

      <Panel title="סוג ומועד">
        <div className="flex flex-col gap-5">
          <ChoiceGroup<EventType>
            legend="סוג המפגש"
            columns={3}
            value={f.type}
            onChange={changeType}
            options={(['friday', 'bonfire', 'other'] as EventType[]).map((t) => ({ value: t, label: EVENT_TYPE_LABEL[t] }))}
          />
          {!weekly && titleField}
          <div className="grid gap-4 sm:grid-cols-3">
            <Input
              label="תאריך"
              type="date"
              required
              ltr
              value={f.date}
              onChange={(e) => set('date', e.target.value)}
              error={errors.date}
              hint={/^\d{4}-\d{2}-\d{2}$/.test(f.date) ? <span className={cx((notFriday || isPast) && 'font-semibold text-warn')}>{fmtDayLong(fromIl(f.date, '12:00'))}{notFriday ? ' (לא יום שישי)' : ''}{isPast ? ' · המועד כבר עבר (מתאים רק לתיעוד מפגש שהתקיים)' : ''}</span> : undefined}
            />
            <Input label="שעת התחלה" type="time" required ltr value={f.start} onChange={(e) => set('start', e.target.value)} error={errors.start} step={300} />
            <Input
              label="שעת סיום"
              type="time"
              required
              ltr
              value={f.end}
              onChange={(e) => set('end', e.target.value)}
              error={errors.end}
              step={300}
              hint={nextDay && !errors.end ? <span className="font-semibold text-ink">מסתיים למחרת, {fmtDayLong(fromIl(addDays(f.date, 1), '12:00'))}</span> : undefined}
            />
          </div>
          <p className="-mt-2 text-small text-muted">השעות לפי שעון ישראל.</p>
        </div>
      </Panel>

      <Panel title="מקום">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="מתחם" required value={f.site_id} onChange={(e) => changeSite(e.target.value)} error={errors.site_id}>
            {!f.site_id && <option value="">בחירה</option>}
            {sites.filter((s) => s.is_active || s.id === f.site_id).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
          <Input label="כתובת או מקום מדויק" value={f.location} onChange={(e) => set('location', e.target.value)} error={errors.location} maxLength={200} hint="מוצג בעמוד ההרשמה, עם כפתורי ניווט ב־Waze וב־Google Maps" />
          <Input
            label="קישור ניווט (לא חובה)"
            dir="ltr"
            value={f.maps_url}
            onChange={(e) => set('maps_url', e.target.value)}
            onBlur={() => { const url = withHttps(f.maps_url); if (url !== f.maps_url) set('maps_url', url); }}
            error={errors.maps_url}
            maxLength={500}
            placeholder="https://"
            hint="קישור מ־Waze או מ־Google Maps לנקודה המדויקת (למשל החניון או הכניסה). בלי קישור, הניווט נבנה מהכתובת."
          />
          <Textarea
            className="sm:col-span-2"
            label="הוראות הגעה (לא חובה)"
            value={f.arrival_notes}
            onChange={(e) => set('arrival_notes', e.target.value)}
            error={errors.arrival_notes}
            maxLength={600}
            rows={3}
            placeholder="למשל: נכנסים מהכניסה הראשית של הולמס פלייס, עולים לקומה 2, ואיתי מחכה ליד הקבלה."
            hint="מוצג בעמוד ההרשמה ובקישור האישי, מתחת לכפתורי הניווט"
          />
        </div>
      </Panel>

      <Panel title="תוכן המפגש">
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Input label="פעילות" list="activity-suggestions" value={f.activity_name} onChange={(e) => set('activity_name', e.target.value)} error={errors.activity_name} maxLength={60} placeholder="למשל: יוגה" />
              <datalist id="activity-suggestions">{ACTIVITY_SUGGESTIONS.map((a) => <option key={a} value={a} />)}</datalist>
            </div>
            <Select label="מדריך" value={f.instructor_id} onChange={(e) => set('instructor_id', e.target.value)} hint={instructors.length ? undefined : 'אין עדיין מדריכים מאושרים. מוסיפים במסך מרצים ומדריכים.'}>
              <option value="">לא נקבע</option>
              {instructors.map((s) => <option key={s.id} value={s.id}>{s.full_name}{s.status !== 'approved' ? ' (בלי אישור)' : ''}</option>)}
            </Select>
          </div>
          {!weekly && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">{speakerField}{topicField}</div>
              {speakerNotes}
              {lectureField}
            </>
          )}
          <Textarea
            label="תיאור המפגש"
            value={f.description}
            onChange={(e) => set('description', e.target.value)}
            error={errors.description}
            maxLength={2000}
            rows={3}
            hint="מוצג בעמוד ההרשמה. אפשר להשאיר ריק."
          />
        </div>
      </Panel>

      <Panel title="הרשמה">
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              label="מספר מקומות"
              type="number"
              inputMode="numeric"
              min={1}
              max={1000}
              ltr
              value={f.capacity}
              onChange={(e) => set('capacity', e.target.value)}
              error={errors.capacity}
              hint="ריק = בלי הגבלה"
            />
            <div className="flex flex-col justify-end pb-1 sm:pt-7">
              <Checkbox
                label="רשימת המתנה כשמלא"
                hint="בלי רשימת המתנה, הטופס נסגר כשאין מקום"
                checked={f.waitlist_enabled}
                onChange={(v) => set('waitlist_enabled', v)}
              />
            </div>
          </div>
          <Checkbox
            label="סגירת הרשמה לפני תחילת המפגש"
            hint="בלי סימון, ההרשמה נסגרת כשהמפגש מתחיל"
            checked={f.closes_early}
            onChange={(v) => set('closes_early', v)}
          />
          {f.closes_early && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label="תאריך סגירה" type="date" ltr value={f.closes_date} onChange={(e) => set('closes_date', e.target.value)} error={errors.closes_date} />
              <Input label="שעת סגירה" type="time" ltr value={f.closes_time} onChange={(e) => set('closes_time', e.target.value)} step={300} />
            </div>
          )}
          {lockedStatus ? (
            <div className="flex items-center gap-2 text-body">
              <span className="font-semibold">סטטוס:</span>
              <StatusBadge status={f.status} />
              <span className="text-small text-muted">{f.status === 'cancelled' ? 'המפגש בוטל.' : 'המפגש נסגר.'}</span>
            </div>
          ) : (
            <Select label="סטטוס" value={f.status} onChange={(e) => set('status', e.target.value as EventStatus)} hint="ביטול מפגש וסגירת מפגש שהתקיים נעשים מעמוד המפגש.">
              {(['draft', 'open', 'closed'] as EventStatus[]).map((s) => (
                <option key={s} value={s}>{s === 'draft' ? 'טיוטה (לא מוצג ללוחמים)' : s === 'open' ? 'הרשמה פתוחה' : EVENT_STATUS_LABEL[s]}</option>
              ))}
            </Select>
          )}
        </div>
      </Panel>

      <Panel title="תשלום" description="דמי השתתפות. התשלום עצמו נעשה בדף של ספק הסליקה, לא במערכת.">
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <Input
              label="מחיר (₪)"
              inputMode="decimal"
              ltr
              className="num"
              value={f.price}
              onChange={(e) => set('price', e.target.value)}
              error={errors.price}
              placeholder="20"
              hint="ריק = בלי תשלום"
            />
            <Input
              label="קישור לתשלום"
              type="url"
              inputMode="url"
              ltr
              value={f.payment_url}
              onChange={(e) => set('payment_url', e.target.value)}
              onBlur={() => { const url = withHttps(f.payment_url); if (url !== f.payment_url) set('payment_url', url); }}
              error={errors.payment_url}
              maxLength={500}
              placeholder="https://"
              hint="קישור לדף התשלום של ספק הסליקה (https:// נוסף לבד). מפגש בתשלום נפתח להרשמה רק עם קישור, והמקום נשמר רק אחרי התשלום."
            />
          </div>
          <Input
            label="קישור לתשלום לזוג (לא חובה)"
            type="url"
            inputMode="url"
            ltr
            value={f.pair_payment_url}
            onChange={(e) => set('pair_payment_url', e.target.value)}
            onBlur={() => { const url = withHttps(f.pair_payment_url); if (url !== f.pair_payment_url) set('pair_payment_url', url); }}
            error={errors.pair_payment_url}
            maxLength={500}
            placeholder="https://"
            hint={parseAmount(f.price)
              ? `דף תשלום על שני אנשים (${parseAmount(f.price)! * 2} ₪). עם קישור כזה, בטופס ההרשמה אפשר לבחור "מגיע עם בן או בת זוג" או "עם חבר או חברה", ומשלמים פעם אחת על שניהם.`
              : 'דף תשלום על שני אנשים (המחיר כפול 2). עם קישור כזה, בטופס ההרשמה אפשר להירשם יחד עם בן או בת זוג או עם חבר, ולשלם פעם אחת.'}
          />
          <Input
            label="הערה על התשלום"
            value={f.payment_note}
            onChange={(e) => set('payment_note', e.target.value)}
            error={errors.payment_note}
            maxLength={200}
            placeholder="אפשר לשלם גם במקום"
            hint="מוצג בעמוד ההרשמה, ליד המחיר"
          />
          {event && !Number(event.price) && parseAmount(f.price) ? (
            <Notice tone="light" icon="alert">אם כבר יש במפגש הרשמות מאושרות, אי אפשר להוסיף לו דמי השתתפות: הן נרשמו בלי תשלום.</Notice>
          ) : null}
        </div>
      </Panel>

      <Panel title="הערות לצוות">
        <Textarea
          label="הערות פנימיות"
          value={f.internal_notes}
          onChange={(e) => set('internal_notes', e.target.value)}
          error={errors.internal_notes}
          maxLength={2000}
          rows={3}
          hint="לא מוצג ללוחמים. בלי מידע אישי או רפואי."
        />
      </Panel>

      {errors.form && <ErrorBox error={errors.form} />}
      {Object.keys(errors).some((k) => k !== 'form' && errors[k as keyof Errors]) && (
        <p className="text-small font-medium text-bad" role="alert">יש שדות שצריך לתקן. ההסבר מופיע מתחת לכל שדה.</p>
      )}

      {/* wide screens: the actions end the form; a phone gets them in the bar fixed at the bottom (always in reach) */}
      <div className="flex flex-wrap gap-2 max-md:hidden">
        <Button type="submit" size="lg" busy={save.isPending} icon="check">{saveLabel}</Button>
        <Button variant="ghost" size="lg" onClick={leave}>{DISMISS_UNSAVED}</Button>
      </div>
      <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t border-edge bg-paper px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:hidden">
        <Button type="submit" busy={save.isPending} icon="check" className="flex-1">{saveLabel}</Button>
        <Button variant="ghost" onClick={leave}>{DISMISS_UNSAVED}</Button>
      </div>
    </form>
  );
}
