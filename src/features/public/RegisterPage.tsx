import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import type { PublicEvent } from '@/lib/types';
import { errorCode, errorMessage } from '@/lib/errors';
import { allEventsUrl, manageUrl, registerUrl } from '@/lib/links';
import { Button, ButtonLink, ChoiceGroup, EmptyState, ErrorBox, Input, Notice, Skeleton } from '@/ui/kit';
import { Icon } from '@/ui/Icon';
import { Tri } from '@/ui/Shapes';
import { registerFor, registrationQuery, usePublicEvent, usePublicSources, useRegistration, type Companion, type PublicSource, type RegisterResult } from './api';
import { forgetToken, saveToken, savedRegistrations } from './device';
import { EventTicket } from './EventTicket';
import { DetailsButton, MeetingSheet, PeopleOnPage, useDetailsSheet } from './MeetingDetails';
import { trackingQuery } from './tracking';
import { ConsentFields, PersonFields, PhoneExample, cleanText, nameError, phoneError, usePersonForm } from './PersonForm';
import { normalizePhone } from '@/lib/phone';
import { BeforeYouCome, CalendarButtons, ContactLine, InviteBlock, PayBlock, PersonalLink, type Payer, ResultTitle, SuccessMark, WaitMark, inviteMessage, usePageTitle, Directions } from './shared';
import { FRIDAY_FACTS } from './friday/facts';
import { fmtDayLong, fmtTime } from '@/lib/dates';
import { fmtMoney, isPriced } from '@/lib/money';
import { PayStep, paysFirst, useWatchExpired } from './PayStep';

const UTM_KEYS = ['source', 'medium', 'campaign'] as const;

export function RegisterPage() {
  const { code = '' } = useParams();
  // a new event (or invite) is a new page: never carry the previous form or success screen over
  const [params] = useSearchParams();
  return <Register key={`${code}|${params.get('ref') ?? ''}`} code={code} params={params} />;
}

function Register({ code, params }: { code: string; params: URLSearchParams }) {
  const ref = params.get('ref')?.trim().toLowerCase() || null;
  const utm: Record<string, string> = {};
  for (const k of UTM_KEYS) {
    const v = params.get(`utm_${k}`)?.trim();
    if (v) utm[k] = v.slice(0, 100);
  }
  const event = usePublicEvent(code, ref);
  const sources = usePublicSources();
  const [done, setDone] = useState<RegisterResult | null>(null);
  const [payer, setPayer] = useState<Payer | null>(null);
  // the payment of a pay-first registration arrived while this page was open
  const [paid, setPaid] = useState(false);
  const home = `/${trackingQuery(params)}`;
  const sheet = useDetailsSheet();
  usePageTitle(pageTitle(done, event.data));
  const shown = done?.event ?? event.data;
  // the details sheet sits over the form or the success screen, which keep their state underneath (?d=1)
  // over the form the sheet ends with «חזרה להרשמה»: it closes and puts the cursor in the first field still empty
  const details = shown ? (
    <MeetingSheet event={shown} open={sheet.open} onClose={sheet.hide} onBackToForm={done ? undefined : focusFirstEmpty} />
  ) : null;

  if (done && event.data) {
    const another = () => { setDone(null); setPayer(null); setPaid(false); window.scrollTo(0, 0); };
    return (
      <>
        {done.status === 'pending_payment' ? (
          <AwaitingPayment result={done} event={done.event ?? event.data} payer={payer} onPaid={(r) => { setPaid(true); setDone(r); }} />
        ) : (
          <Registered result={done} event={done.event ?? event.data} payer={payer} paid={paid} onAnother={another} onDetails={sheet.show} />
        )}
        {details}
      </>
    );
  }

  if (event.isPending) return <Skeleton lines={8} className="py-6" />;
  // a refetch that fails (a short drop) keeps the page and whatever is typed in the form
  if (event.isError && !event.data) {
    const code = errorCode(event.error);
    if (code === 'registration_not_open') {
      return (
        <EmptyState icon="calendar" titleAs="h1" title="ההרשמה עוד לא נפתחה" action={<ButtonLink to={home}>למפגשים הקרובים</ButtonLink>}>
          המפגש הזה עוד בהכנה. נסו שוב בקרוב, או עקבו אחרינו באינסטגרם ובקבוצות&nbsp;הוואטסאפ.
        </EmptyState>
      );
    }
    return code === 'event_not_found' ? (
      <EmptyState icon="calendar" titleAs="h1" title="לא מצאנו את המפגש" action={<ButtonLink to={home}>למפגשים הקרובים</ButtonLink>}>
        ייתכן שהקישור ישן או שהוקלד לא נכון.
      </EmptyState>
    ) : (
      <ErrorBox error={errorMessage(event.error)} onRetry={() => event.refetch()} />
    );
  }

  const e = event.data;
  const closed = e.status === 'cancelled' || !e.registration_open || (e.is_full && !e.waitlist_enabled);

  return (
    <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[24rem_minmax(0,1fr)] lg:items-start lg:gap-10">
      <div className="flex flex-col gap-5 lg:sticky lg:top-6">
        {e.invited_by && (
          <div className="flex flex-col items-start gap-1.5">
            <p className="flex items-center gap-2 rounded-[var(--radius-control)] bg-ink px-3.5 py-1.5 font-semibold text-light">
              <Icon name="heart" size={18} />
              הזמנה מ{e.invited_by}
            </p>
            {/* someone who got only a link: what this is, in one line, and where to read more */}
            <p className="text-body-sm text-ink-soft">
              <span className="whitespace-nowrap">המשך תנועה</span> היא הבית ללוחמים וללוחמות אחרי&nbsp;השירות.{' '}
              <Link to={`/friday${trackingQuery(params)}`} className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-tide underline underline-offset-4 sm:min-h-0">
                על מפגשי שישי
                <Tri className="text-tide" />
              </Link>
            </p>
          </div>
        )}
        <h1 className="font-display text-title">{closed ? 'פרטי המפגש' : 'הרשמה למפגש'}</h1>
        {/* phone, over the form: no date column (the visitor just saw the ticket), so the first field is higher */}
        <EventTicket event={e} highlight detailed showStatus="notable" compact={!closed} />
        {/* how to get there: Waze and Google Maps (the team's own link where set) and the arrival notes */}
        <Directions event={e} showPlace={false} className="rounded-[var(--radius-panel)] border border-edge bg-paper p-4" />
        {/* who leads the morning and the lecture, on the page itself (not behind «כל הפרטים») */}
        <PeopleOnPage event={e} />
        {!closed && <AfterRegistering event={e} />}
      </div>
      <div className="lg:rounded-[var(--radius-panel)] lg:border lg:border-edge lg:bg-paper lg:p-8">
        {closed ? (
          <>
            <SavedHere code={e.code} />
            <ClosedState event={e} home={home} />
          </>
        ) : sources.isError ? (
          <ErrorBox error={errorMessage(sources.error)} onRetry={() => sources.refetch()} />
        ) : sources.isPending ? (
          <Skeleton lines={6} />
        ) : (
          <>
            <SavedHere code={e.code} />
            <RegisterForm event={e} sources={sources.data} refCode={ref} utm={utm} onDone={(r, who) => { setPayer(who); setDone(r); }} />
          </>
        )}
      </div>
      {details}
    </div>
  );
}

/** Back from the details sheet to the form: the first field still empty (or the first unanswered choice) gets the cursor. */
function focusFirstEmpty() {
  const form = document.querySelector<HTMLFormElement>('form[aria-label="טופס הרשמה"]');
  if (!form) return;
  const fields = [...form.querySelectorAll<HTMLInputElement>('input:not([type=hidden]):not([type=checkbox]):not([tabindex="-1"])')];
  const empty = fields.find((f) => (f.type === 'radio' ? !form.querySelector(`input[name="${f.name}"]:checked`) : !f.value.trim()));
  const target = empty ?? form.querySelector<HTMLElement>('button[type=submit]');
  target?.focus();
  target?.scrollIntoView({ block: 'center' });
}

/** The registration form's first field gets the cursor (after "זו לא ההרשמה שלי"). */
function focusFirstField() {
  requestAnimationFrame(() => {
    const field = document.querySelector<HTMLInputElement>('form[aria-label="טופס הרשמה"] input:not([type=hidden]):not([tabindex="-1"])');
    field?.focus();
  });
}

type SavedRow = { token: string; name: string | null; status: 'registered' | 'waitlisted' | 'pending_payment' };

/**
 * Registrations of this meeting made from this phone (any status, any age): a notice above the form, never instead of
 * it, so on a shared phone the next person can still register. It says only the first name and where the registration
 * stands, never the phone or other details, with a link to its page and "זו לא ההרשמה שלי", which forgets it on this
 * phone. With several saved (a shared phone) it names nobody and links nowhere: it only offers to forget them all.
 * A cancelled registration, or one the server no longer knows, is not offered.
 */
function SavedHere({ code }: { code: string }) {
  const [saved, setSaved] = useState(() => savedRegistrations(code));
  const regs = useQueries({ queries: saved.map((x) => registrationQuery(x.token)) });
  const rows: SavedRow[] = [];
  saved.forEach((x, i) => {
    const st = regs[i]?.data?.status;
    if (st === 'registered' || st === 'waitlisted' || st === 'pending_payment') {
      rows.push({ token: x.token, name: x.name ?? regs[i].data?.first_name ?? null, status: st });
    }
  });
  if (!rows.length) return null;
  const notMine = (token: string) => {
    forgetToken(code, token);
    setSaved((list) => list.filter((x) => x.token !== token));
    focusFirstField();
  };
  const forgetAll = () => {
    rows.forEach((r) => forgetToken(code, r.token));
    setSaved([]);
    focusFirstField();
  };
  const where = (r: SavedRow) => (r.status === 'pending_payment' ? 'המקום נשמר רק אחרי\u00a0התשלום.' : r.status === 'waitlisted' ? 'ההרשמה ברשימת\u00a0ההמתנה.' : null);
  const link = 'inline-flex min-h-11 items-center gap-1.5 font-semibold text-tide underline underline-offset-4';
  const quiet = 'inline-flex min-h-11 items-center font-semibold text-ink-soft underline underline-offset-4';
  const one = rows.length === 1 ? rows[0] : null;
  return (
    <div className="mb-5" data-testid="saved-here">
      <Notice icon={rows.some((r) => r.status === 'pending_payment') ? 'card' : 'check'}>
        {one ? (
          <>
            <p className="text-body-sm">
              {one.status === 'pending_payment' ? 'התחלת הרשמה מהטלפון הזה' : 'נרשמת מהטלפון הזה'}{one.name ? <>: <span className="font-semibold">{one.name}</span></> : null}.{where(one) && <> {where(one)}</>}
            </p>
            <p className="mt-1 flex flex-wrap items-center gap-x-5">
              <Link to={`/m/${one.token}`} className={link}>
                {one.status === 'pending_payment' ? 'להשלמת התשלום' : 'לעמוד ההרשמה שלי'}
                <Tri className="text-tide" />
              </Link>
              <button type="button" onClick={() => notMine(one.token)} className={quiet}>זו לא ההרשמה שלי</button>
            </p>
          </>
        ) : (
          // several people registered from this phone: no names, statuses or links here, so nobody on a shared phone
          // can open another person's page (each has their own personal link from the registration)
          <>
            <p className="text-body-sm">מהטלפון הזה נרשמו כמה אנשים למפגש הזה. לכל אחד יש קישור אישי מההרשמה.</p>
            <p className="mt-1">
              <button type="button" onClick={forgetAll} className={quiet}>לשכוח את ההרשמות בטלפון הזה</button>
            </p>
          </>
        )}
      </Notice>
    </div>
  );
}

/**
 * Wide screen only, in the column under the ticket: what happens after registering, from what the site really does
 * (the personal page, the one-tap check-in) and the facts the team confirmed (FRIDAY_FACTS). Numbered steps, no bullets.
 */
function AfterRegistering({ event: e }: { event: PublicEvent }) {
  const friday = e.type === 'friday';
  const steps: ReactNode[] = [
    paysFirst(e)
      ? 'משלמים בדף התשלום המאובטח, וההרשמה מאושרת מיד אחרי התשלום.'
      : 'מקבלים קישור אישי לעמוד ההרשמה. שם אפשר להוסיף ליומן, או לבטל אם משהו משתנה.',
    ...(friday && FRIDAY_FACTS.reminder ? [FRIDAY_FACTS.reminder] : []),
    'בכניסה סורקים את הברקוד ולוחצים "הגעתי". הטלפון כבר זוכר את ההרשמה.',
    ...(friday && FRIDAY_FACTS.greeter ? [`${FRIDAY_FACTS.greeter} מהצוות מחכה בכניסה למי שבא בפעם הראשונה.`] : []),
  ];
  return (
    <section aria-labelledby="after-register" className="hidden lg:block">
      <h2 id="after-register" className="text-heading font-semibold">מה קורה אחרי ההרשמה</h2>
      <ol className="mt-3 flex flex-col gap-3">
        {steps.map((step, i) => (
          <li key={i} className="grid grid-cols-[1.75rem_minmax(0,1fr)] items-baseline gap-x-2 text-body-sm text-ink-soft">
            <span className="num font-display text-heading text-ink" aria-hidden="true">{i + 1}</span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The browser tab's title: what this screen is, then the meeting ("הרשמה: מפגש שישי"). */
function pageTitle(done: RegisterResult | null, e: PublicEvent | undefined): string | null {
  if (!e) return null;
  if (done) {
    if (done.status === 'pending_payment') return `תשלום: ${e.title}`;
    if (done.status === 'waitlisted' || done.status === 'already_waitlisted') return `רשימת ההמתנה: ${e.title}`;
    return done.status === 'already_registered' ? `כבר נרשמת: ${e.title}` : `ההרשמה נשמרה: ${e.title}`;
  }
  const closed = e.status === 'cancelled' || !e.registration_open || (e.is_full && !e.waitlist_enabled);
  return closed ? e.title : `הרשמה: ${e.title}`;
}

function ClosedState({ event: e, home }: { event: PublicEvent; home: string }) {
  const [title, body] =
    e.status === 'cancelled'
      ? ['המפגש הזה בוטל', 'מצטערים על השינוי. נשמח לראות אתכם באחד המפגשים הבאים.']
      : e.registration_open && e.is_full
        ? ['כל המקומות נתפסו', 'למפגש הזה אין רשימת המתנה. נשמח לראות אתכם במפגש הבא.']
        : ['ההרשמה למפגש הזה נסגרה', 'אפשר להירשם לאחד המפגשים הבאים.'];
  return (
    <section className="rounded-[var(--radius-panel)] border border-edge bg-paper px-5 py-6 text-center lg:border-0 lg:p-0">
      <h2 className="text-heading font-bold">{title}</h2>
      <p className="mt-1 text-muted">{body}</p>
      <ButtonLink to={home} className="mt-4">למפגשים הקרובים</ButtonLink>
    </section>
  );
}

type Party = 'alone' | 'partner' | 'friend';
type CompanionErrors = { name?: string; phone?: string };

function RegisterForm({ event, sources, refCode, utm, onDone }: {
  event: PublicEvent;
  sources: PublicSource[];
  refCode: string | null;
  utm: Record<string, string>;
  onDone: (r: RegisterResult, payer: Payer) => void;
}) {
  // arriving through a friend's personal link: "a friend brought me" is already chosen
  const friendKey = refCode?.startsWith('f-') ? (sources.find((s) => s.is_friend)?.key ?? '') : '';
  // a channel link (e.g. ?ref=ig-bio) already says where they heard about us
  const linkKey = event.ref_source && sources.some((s) => s.key === event.ref_source) ? event.ref_source : '';
  const form = usePersonForm({ source: friendKey || linkKey });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ReactNode>(null);
  const [service, setService] = useState('');
  const [party, setParty] = useState<Party>('alone');
  const [compName, setCompName] = useState('');
  const [compPhone, setCompPhone] = useState('');
  const [compErrors, setCompErrors] = useState<CompanionErrors>({});
  const qc = useQueryClient();
  const waitlist = event.is_full && event.waitlist_enabled;
  // coming with someone: only where the meeting has a payment link for two, and while places are open
  const pairs = paysFirst(event) && !!event.pair_payment_url && !waitlist;
  const together = pairs && party !== 'alone';
  const amount = isPriced(event.price) ? Number(event.price) * (together ? 2 : 1) : null;

  const checkCompanion = (): boolean => {
    if (!together) return true;
    const errs: CompanionErrors = { name: nameError(compName), phone: phoneError(compPhone) };
    if (!errs.phone && normalizePhone(compPhone) && normalizePhone(compPhone) === normalizePhone(form.values.phone)) {
      errs.phone = 'למי שמגיע איתך צריך מספר טלפון משלו.';
    }
    setCompErrors(errs);
    const first = errs.name ? 'companion-name' : errs.phone ? 'companion-phone' : null;
    if (first) document.getElementById(first)?.focus();
    return !first;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    setError(null);
    if (busy || !form.check() || !checkCompanion()) return;
    setBusy(true);
    try {
      const person = form.payload(sources);
      const companion: Companion | undefined = together
        ? { relation: party as Companion['relation'], full_name: cleanText(compName), phone: compPhone.trim() }
        : undefined;
      const res = await registerFor({
        event: event.code,
        ...person,
        // asking again from this phone while it is unpaid keeps the same personal link
        token: paysFirst(event) ? ownSaved(event.code, person.full_name.trim().split(/\s+/)[0] ?? null) : null,
        ref: refCode,
        utm: Object.keys(utm).length ? utm : undefined,
        service_unit: cleanText(service) || undefined,
        companion,
      });
      if (res.status === 'phone_in_use') {
        setBusy(false);
        setError(<>מספר הטלפון הזה כבר רשום למפגש בשם אחר. אם הטלפון משותף, אפשר להירשם עם מספר נייד אחר. <ContactLine inline /></>);
        return;
      }
      saveToken(res.event?.code ?? event.code, res.token, res.first_name);
      void qc.invalidateQueries({ queryKey: ['pub', 'events'] });
      // a pay-first registration goes on to the payment, on this same screen (the provider's page in a frame)
      onDone(res, { name: person.full_name, phone: person.phone });
    } catch (err) {
      setBusy(false);
      const code = errorCode(err);
      if (code === 'invalid_companion_name' || code === 'invalid_companion_phone' || code === 'companion_same_phone') {
        const field = code === 'invalid_companion_name' ? 'name' : 'phone';
        setCompErrors({ [field]: errorMessage(err) });
        document.getElementById(field === 'name' ? 'companion-name' : 'companion-phone')?.focus();
        return;
      }
      if (form.serverError(err)) return;
      if (['registration_closed', 'event_cancelled', 'event_full', 'companion_unavailable'].includes(code)) {
        void qc.invalidateQueries({ queryKey: ['pub', 'event', event.code] });
      }
      setError(errorMessage(err));
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5" aria-label="טופס הרשמה">
      {waitlist && (
        <Notice tone="warn" icon="alert">
          המפגש מלא כרגע. אפשר להצטרף לרשימת ההמתנה, ואם יתפנה מקום נחזור אליכם. ההצטרפות לרשימה עוד לא מבטיחה מקום.
        </Notice>
      )}
      {isPriced(event.price) && (
        <p className="flex flex-wrap items-baseline gap-x-2 rounded-[var(--radius-control)] border-s-[3px] border-ink bg-mist px-3.5 py-2.5">
          {/* the ticket above already shows the price and the team's note: here only how paying works */}
          <span className="font-bold">תשלום</span>
          <span className="text-small text-ink-soft">
            {waitlist
              ? 'משלמים רק אם מתפנה מקום.'
              : event.payment_url
                ? 'המקום נשמר רק אחרי התשלום. אחרי הכפתור בסוף הטופס משלמים כאן, בדף התשלום המאובטח, בכרטיס אשראי.'
                : 'המקום נשמר רק אחרי התשלום, בתיאום עם צוות העמותה.'}
          </span>
        </p>
      )}
      <p className="-mb-1 text-body text-ink-soft">רק ארבעה פרטים ושאלה אחת.</p>
      <PersonFields form={form} sources={sources} invitedBy={event.invited_by} />
      <Input
        id="service-unit"
        label="איפה שירתת?"
        hint="לא חובה. למשל: גולני, שריון, 8200."
        autoComplete="off"
        maxLength={80}
        enterKeyHint="next"
        value={service}
        onChange={(e) => setService(e.target.value)}
      />
      {pairs && (
        <div className="flex flex-col gap-4" data-testid="party">
          <ChoiceGroup<Party>
            legend="עם מי מגיעים?"
            columns={1}
            options={[
              { value: 'alone', label: <>לבד <span className="text-ink-soft">· <span className="num">{fmtMoney(event.price)}</span></span></> },
              { value: 'partner', label: <>עם בן או בת זוג <span className="text-ink-soft">· <span className="num">{fmtMoney(Number(event.price) * 2)}</span> לשניכם</span></> },
              { value: 'friend', label: <>עם חבר או חברה <span className="text-ink-soft">· <span className="num">{fmtMoney(Number(event.price) * 2)}</span> לשניכם</span></> },
            ]}
            value={party}
            onChange={(v) => { setParty(v); setCompErrors({}); }}
          />
          {together && (
            <div className="flex flex-col gap-5 rounded-[var(--radius-control)] border-s-[3px] border-ink bg-mist px-3.5 py-3.5">
              <p className="text-small text-ink-soft">
                {party === 'partner' ? 'הפרטים של בן או בת הזוג' : 'הפרטים של החבר או החברה'}: נרשום גם אותם, כדי שיקבלו תזכורת ויוכלו לעשות צ׳ק־אין בכניסה. משלמים פעם אחת על שניכם.
              </p>
              <Input
                id="companion-name"
                label="שם מלא"
                required
                autoComplete="off"
                maxLength={80}
                enterKeyHint="next"
                value={compName}
                onChange={(e) => setCompName(e.target.value)}
                error={compErrors.name}
              />
              <Input
                id="companion-phone"
                label="טלפון נייד"
                required
                type="tel"
                inputMode="tel"
                autoComplete="off"
                ltr
                maxLength={20}
                hint={<PhoneExample />}
                value={compPhone}
                onChange={(e) => setCompPhone(e.target.value)}
                error={compErrors.phone}
              />
            </div>
          )}
        </div>
      )}
      <ConsentFields form={form} />
      {error && <ErrorBox error={error} />}
      <Button type="submit" size="lg" cta busy={busy} className="w-full">
        {waitlist ? 'להרשמה לרשימת ההמתנה' : paysFirst(event) ? <>לתשלום <span className="num">{fmtMoney(amount)}</span></> : 'להרשמה'}
      </Button>
      {!waitlist && (
        <p className="-mt-2 text-center text-small text-balance text-muted">
          {isPriced(event.price)
            ? together ? 'המקומות של שניכם נשמרים רק אחרי התשלום.' : 'המקום נשמר רק אחרי התשלום.'
            : 'אחרי ההרשמה יופיע כאן קישור אישי. דרכו אפשר לבטל אם משהו משתנה.'}
        </p>
      )}
    </form>
  );
}

function ownSaved(code: string, firstName: string | null | undefined): string | null {
  const saved = savedRegistrations(code);
  if (firstName) return saved.find((x) => x.name === firstName)?.token ?? null;
  return saved.length === 1 ? saved[0].token : null;
}

/**
 * A pay-first registration while the payment is awaited: the pay step, checked every few seconds. When the payment
 * arrives it hands the new status up, and the page shows "נרשמת!" (or the waitlist, when the places ran out meanwhile).
 */
function AwaitingPayment({ result, event, payer, onPaid }: { result: RegisterResult; event: PublicEvent; payer: Payer | null; onPaid: (r: RegisterResult) => void }) {
  const [since] = useState(() => Date.now());
  const reg = useRegistration(result.token ?? null, since);
  const expired = useWatchExpired(since);
  const info = reg.data;
  useEffect(() => {
    if (info?.status === 'registered' || info?.status === 'waitlisted') {
      onPaid({ ...result, status: info.status, waitlist_position: info.waitlist_position, event: info.event });
    }
  }, [info, result, onPaid]);
  return (
    <PayStep
      event={info?.event ?? event}
      payer={payer ?? (info?.full_name && info.phone ? { name: info.full_name, phone: info.phone } : null)}
      token={result.token ?? null}
      firstName={result.first_name}
      expired={expired}
      embed
      partySize={info?.party_size ?? result.party_size ?? 1}
      companionName={result.companion_first_name}
      onCheck={async () => (await reg.refetch()).data?.status === 'pending_payment'}
    />
  );
}

function Registered({ result: r, event, payer, paid = false, onAnother, onDetails }: {
  result: RegisterResult; event: PublicEvent; payer: Payer | null;
  /** the payment of a pay-first registration was just confirmed */
  paid?: boolean;
  onAnother: () => void; onDetails: () => void;
}) {
  const another = (
    <button type="button" onClick={onAnother} className="min-h-11 self-center px-3 font-semibold text-balance text-tide underline underline-offset-4">
      הרשמה של עוד מישהו מהטלפון הזה
    </button>
  );
  const name = r.first_name ? `${r.first_name}, ` : '';
  // while registration is open the invite points at this event; otherwise at the list of upcoming ones
  const invite = r.invite_code
    ? event.registration_open
      ? { url: registerUrl(event.code, r.invite_code), message: inviteMessage(event) }
      : { url: allEventsUrl(r.invite_code), message: inviteMessage(null) }
    : null;

  if (r.status === 'waitlisted' || r.status === 'already_waitlisted') {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
        <div className="pt-2 text-center">
          <WaitMark />
          <ResultTitle className="mt-4">{r.status === 'waitlisted' ? 'נכנסת לרשימת ההמתנה' : 'כבר ברשימת ההמתנה'}</ResultTitle>
          {r.waitlist_position != null && (
            <p className="mt-2 text-lg">
              המקום שלך בתור: <span className="num font-display text-2xl">{r.waitlist_position}</span>
            </p>
          )}
          <p className="mx-auto mt-2 max-w-sm text-ink-soft">
            {name}אם יתפנה מקום, נחזור אליך בוואטסאפ או בטלפון. עד אז ההרשמה עוד לא סופית.
          </p>
        </div>
        {paid && (
          <Notice icon="check">
            התשלום התקבל, אבל בינתיים כל המקומות נתפסו. הצוות יחזור אליך בהקדם כדי למצוא מקום או להחזיר את&nbsp;התשלום.
          </Notice>
        )}
        <EventTicket event={event} highlight showStatus={false} />
        {r.token && <PersonalLink url={manageUrl(r.token)} token={r.token} waitlist />}
        {another}
      </div>
    );
  }

  const again = r.status === 'already_registered';
  // registered before from this phone: their own page is one tap away (the server does not send the link again).
  // A shared phone may hold several people's registrations, so only the one with this first name is offered.
  const mine = again && !r.token ? ownSaved(event.code, r.first_name) : null;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-5">
      <div className="pt-2 text-center">
        <SuccessMark />
        <ResultTitle className="mt-4">{again ? 'כבר נרשמת למפגש הזה' : 'נרשמת!'}</ResultTitle>
        <p className="mx-auto mt-2 max-w-sm text-lg text-balance text-ink-soft">
          {again ? `${name}ההרשמה שלך בתוקף. לא צריך להירשם שוב.` : (
            <>
              {name}שמרנו לך מקום.{' '}
              <span className="block">
                נתראה ב<span className="whitespace-nowrap">{fmtDayLong(event.starts_at)}</span> ב־<span className="num whitespace-nowrap">{fmtTime(event.starts_at)}</span>.
              </span>
            </>
          )}
        </p>
        {again && !r.token && (
          mine ? (
            <ButtonLink to={`/m/${mine}`} variant="secondary" className="mt-4">לעמוד ההרשמה שלי</ButtonLink>
          ) : (
            <p className="mx-auto mt-1 max-w-sm text-small text-muted">צריך לבטל? עושים את זה בקישור האישי שקיבלת בהרשמה. אין לך אותו? <ContactLine inline /></p>
          )
        )}
      </div>
      {paid ? (
        <Notice icon="check">התשלום התקבל. תודה!</Notice>
      ) : (
        !again && <PayBlock event={event} payer={payer} />
      )}
      {/* the pay block above says the amount; the calendar is this screen's one main next step */}
      <EventTicket event={event} highlight showStatus={false} showPrice={paid || again}>
        <p className="mt-4 text-body-sm font-medium text-pretty text-ink">
          כדאי להכניס ליומן עכשיו, כדי ש{event.type === 'friday' ? 'השישי הזה' : 'המפגש'} לא ייבלע&nbsp;בשבוע.
        </p>
        <div className="mt-3">
          <CalendarButtons event={event} primary />
        </div>
        <DetailsButton event={event} onOpen={onDetails} className="mt-2" />
      </EventTicket>
      <BeforeYouCome event={event} />
      {r.token && <PersonalLink url={manageUrl(r.token)} token={r.token} />}
      {invite && (
        <InviteBlock
          url={invite.url}
          message={invite.message}
          title="באים ביחד?"
          quiet
          lead={<>
            קל יותר להגיע בפעם הראשונה עם מישהו&nbsp;מוכר. אפשר לשלוח את קישור ההזמנה לחבר או לחברה&nbsp;מהשירות.
            <span className="block">הקישור אישי, כך נדע להגיד לך&nbsp;תודה.</span>
          </>}
        />
      )}
      {another}
    </div>
  );
}
