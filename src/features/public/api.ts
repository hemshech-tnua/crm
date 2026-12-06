// Typed wrappers around the public API (supabase/migrations/…0400_public_api.sql is the source of truth).
import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { errorCode, must } from '@/lib/errors';
import type { Attendance, Membership, PaymentStatus, PublicEvent, RegStatus } from '@/lib/types';

export type PublicSource = { key: string; label: string; is_friend: boolean; asks_detail: boolean };

/**
 * 'pending_payment': a meeting with a fee and a payment link. Nothing is held until the provider confirms the payment;
 * the token lets the page watch for that.
 */
export type RegisterStatus = 'registered' | 'waitlisted' | 'pending_payment' | 'already_registered' | 'already_waitlisted' | 'phone_in_use';
export type RegisterResult = {
  status: RegisterStatus;
  first_name: string | null;
  token?: string | null;
  invite_code?: string | null;
  waitlist_position?: number | null;
  /** 2 when a companion was registered with this registration (one payment for both). */
  party_size?: number;
  companion_first_name?: string | null;
  event?: PublicEvent;
};

/** Who comes along: a partner or a friend, registered with the registrant and paid for together. */
export type Companion = { relation: 'partner' | 'friend'; full_name: string; phone: string };

export type RegistrationInfo = {
  status: RegStatus;
  attendance: Attendance;
  first_name: string | null;
  invite_code: string | null;
  waitlist_position: number | null;
  can_cancel: boolean;
  feedback_open: boolean;
  feedback_given: boolean;
  /** 'pending' at a priced meeting until the team (or the provider) marks it paid. */
  payment_status?: PaymentStatus;
  /** The registrant plus their live companions: how many the payment covers. */
  party_size?: number;
  /** For 'pending_payment' only: the name and phone as typed, to fill in the payment page. */
  full_name?: string | null;
  phone?: string | null;
  event: PublicEvent;
};

export type CheckinWindow = 'open' | 'not_open' | 'closed' | 'unavailable';
export type CheckinInfo = { window: CheckinWindow; opens_at: string; event: PublicEvent };

export type CheckinOutcome =
  | 'checked_in'
  | 'already_checked_in'
  | 'not_registered'
  | 'token_invalid'
  | 'device_invalid'
  | 'need_details'
  | 'window_not_open'
  | 'window_closed'
  | 'window_unavailable'
  /** a meeting with a fee, not paid yet: not checked in (the payment link, or cash to the team at the entrance) */
  | 'payment_required';
export type CheckinResult = {
  result: CheckinOutcome;
  first_name?: string | null;
  token?: string | null;
  /** Device token: this phone remembers the person for the next check-in. */
  device?: string | null;
  membership?: Membership;
  friday_count?: number;
  attended_count?: number;
  photo_opt_out?: boolean;
  invite_code?: string | null;
  opens_at?: string;
  can_undo?: boolean;
  /** with 'payment_required': the meeting's payment link can pay this registration */
  can_pay_online?: boolean;
  event?: PublicEvent;
};

export type FeedbackRatings = { overall: number | null; activity: number | null; lecture: number | null; comment: string | null };
export type FeedbackContext = {
  state: 'open' | 'not_yet' | 'closed';
  first_name: string | null;
  personal: boolean;
  has_activity: boolean;
  has_lecture: boolean;
  existing: FeedbackRatings | null;
  event: PublicEvent;
};

/** Person fields shared by registration and the walk-in form at the door. */
export type PersonPayload = {
  full_name: string;
  phone: string;
  city: string;
  age: string;
  source: string;
  source_detail?: string;
  referrer?: string;
  consent_updates: boolean;
  photo_opt_out: boolean;
  website: string;
};

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  return must(await supabase.rpc(fn, args)) as T;
}

/** Retry only when the network failed; a known server answer (event_not_found, token_invalid…) is final. */
const retry = (count: number, err: unknown) => errorCode(err) === 'network' && count < 2;

export const usePublicEvents = () =>
  useQuery({ queryKey: ['pub', 'events'], retry, queryFn: () => rpc<PublicEvent[]>('public_list_events') });

export const usePublicEvent = (code: string, ref: string | null) =>
  useQuery({
    queryKey: ['pub', 'event', code, ref],
    retry,
    queryFn: () => rpc<PublicEvent>('public_get_event', { p_code: code, p_ref: ref }),
  });

export const usePublicSources = () =>
  useQuery({ queryKey: ['pub', 'sources'], retry, staleTime: 10 * 60_000, queryFn: () => rpc<PublicSource[]>('public_sources') });

/** While a payment is awaited the page asks again every 5 s, only while the tab is visible, for up to 30 minutes. */
export const PAYMENT_POLL_MS = 5_000;
export const PAYMENT_POLL_FOR_MS = 30 * 60_000;

/**
 * The registration behind a personal token. With `watchPaymentSince` (when the watching started), a pending payment is
 * checked again on its own until it turns into a place (or the 30 minutes pass).
 */
/** The registration behind a token, as one query (shared by useRegistration and lists of saved registrations). */
export const registrationQuery = (token: string | null) => ({
  queryKey: ['pub', 'registration', token] as const,
  enabled: !!token,
  retry,
  queryFn: () => rpc<RegistrationInfo>('public_registration', { p_token: token }),
});

export const useRegistration = (token: string | null, watchPaymentSince?: number) =>
  useQuery({
    queryKey: ['pub', 'registration', token],
    enabled: !!token,
    retry,
    refetchInterval: (q) =>
      watchPaymentSince != null && q.state.data?.status === 'pending_payment' && Date.now() - watchPaymentSince < PAYMENT_POLL_FOR_MS
        ? PAYMENT_POLL_MS
        : false,
    refetchIntervalInBackground: false,
    queryFn: () => rpc<RegistrationInfo>('public_registration', { p_token: token }),
  });

export const useCheckinInfo = (code: string) =>
  useQuery({
    queryKey: ['pub', 'checkin', code],
    retry,
    // waiting at the entrance before the window opens: the page opens by itself
    // (checked again two seconds after the opening time, and once a minute in case the time was changed)
    refetchInterval: (q) => {
      const d = q.state.data;
      if (d?.window !== 'not_open') return false;
      const ms = new Date(d.opens_at).getTime() + 2000 - Date.now();
      return ms > 0 && ms < 60_000 ? ms : 60_000;
    },
    queryFn: () => rpc<CheckinInfo>('public_checkin_info', { p_code: code }),
  });

export const useFeedbackContext = (by: { token: string } | { event: string }) =>
  useQuery({
    queryKey: ['pub', 'feedback', by],
    retry,
    // the form is filled from this once; refetching while someone types would not change it
    refetchOnWindowFocus: false,
    queryFn: () => rpc<FeedbackContext>('public_feedback_context', { p: by }),
  });

/** `token`: this phone's saved link for the same person, so asking again keeps the same link while it is unpaid. */
export const registerFor = (p: PersonPayload & {
  event: string; ref?: string | null; utm?: Record<string, string>; token?: string | null;
  /** "איפה שירתת?" (optional) */
  service_unit?: string;
  companion?: Companion;
}) =>
  rpc<RegisterResult>('public_register', { p });

export const cancelRegistration = (token: string, reason: string | null) =>
  rpc<{ status: 'cancelled' }>('public_cancel', { p_token: token, p_reason: reason });

export const checkIn = (p: { code: string; device?: string; token?: string; phone?: string }) => rpc<CheckinResult>('public_checkin', { p });

export const walkIn = (p: PersonPayload & { code: string }) => rpc<CheckinResult>('public_walkin', { p });

/** Someone already on file, not registered for this meeting: phone + full name checks in; otherwise "need_details". */
export const checkInKnown = (p: { code: string; phone: string; full_name: string; website: string }) =>
  rpc<CheckinResult>('public_checkin_known', { p });

/** "That's not me": undo a self check-in made in the last 10 minutes. */
export const undoCheckin = (token: string) => rpc<{ ok: boolean }>('public_checkin_undo', { p_token: token });

export type MembershipResult = { result: 'requested' | 'already_requested' | 'already_member' | 'device_invalid'; first_name?: string | null };
/** "I want to join the association": by the phone's device token, or by name and phone. */
export const requestMembership = (p: { device: string } | { full_name: string; phone: string; website: string }) =>
  rpc<MembershipResult>('public_membership', { p });

export type SiteCheckin = {
  site: string;
  /** Meetings at this site open for check-in now (normally one). */
  open: { checkin_code: string; event: PublicEvent }[];
  /** When nothing is open: the next meeting here and when its check-in opens. */
  next: { opens_at: string; event: PublicEvent } | null;
};
export const useSiteCheckin = (code: string) =>
  useQuery({
    queryKey: ['pub', 'site', code],
    retry,
    // standing at the sign before check-in opens: the page moves on by itself
    refetchInterval: (q) => {
      const d = q.state.data;
      return d && !d.open.length && d.next && new Date(d.next.opens_at).getTime() - Date.now() < 12 * 3600_000 ? 60_000 : false;
    },
    queryFn: () => rpc<SiteCheckin>('public_site_checkin', { p_code: code }),
  });

export type OrgInfo = { org_name: string; contact_phone: string | null };
export const useOrgInfo = () =>
  useQuery({ queryKey: ['pub', 'org'], staleTime: 10 * 60_000, queryFn: () => rpc<OrgInfo>('public_org_info') });

/** Status of several registrations saved on this phone (to show who already checked in). */
export const useSavedStatuses = (tokens: string[]) =>
  useQuery({
    queryKey: ['pub', 'saved-status', tokens],
    enabled: tokens.length > 0,
    queryFn: async () => {
      const out: Record<string, string> = {};
      for (const t of tokens) {
        try {
          out[t] = (await rpc<RegistrationInfo>('public_registration', { p_token: t })).attendance;
        } catch {
          out[t] = 'invalid';
        }
      }
      return out;
    },
  });

export const submitFeedback = (p: {
  token?: string;
  event?: string;
  phone?: string;
  overall: number;
  activity?: number | null;
  lecture?: number | null;
  comment?: string | null;
  website: string;
}) => rpc<{ ok: boolean }>('public_submit_feedback', { p });

export const propose = (p: {
  kind: 'speaker' | 'instructor';
  full_name: string;
  phone: string;
  topic: string;
  bio_line?: string;
  social_url?: string;
  message?: string;
  website: string;
}) => rpc<{ ok: boolean }>('public_propose', { p });
