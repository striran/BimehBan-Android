-- Store the policy number snapshot with each invitation.
-- The API separately validates that the customer's SMS preference is opted_in immediately before sending.

alter table public.customer_feedback_invitations
  add column if not exists policy_number text;

alter table public.customer_feedback_sms_preferences
  drop constraint if exists customer_feedback_sms_preferences_consent_status_check;
alter table public.customer_feedback_sms_preferences
  add constraint customer_feedback_sms_preferences_consent_status_check
  check (consent_status in ('unknown','opted_in','opted_out'));

alter table public.customer_feedback_campaigns enable row level security;
alter table public.customer_feedback_invitations enable row level security;
alter table public.customer_feedback_invitation_tokens enable row level security;
alter table public.customer_feedback_responses enable row level security;
alter table public.customer_feedback_cases enable row level security;
alter table public.customer_feedback_sms_preferences enable row level security;
alter table public.customer_feedback_audit enable row level security;

revoke all on table public.customer_feedback_campaigns from anon, authenticated;
revoke all on table public.customer_feedback_invitations from anon, authenticated;
revoke all on table public.customer_feedback_invitation_tokens from anon, authenticated;
revoke all on table public.customer_feedback_responses from anon, authenticated;
revoke all on table public.customer_feedback_cases from anon, authenticated;
revoke all on table public.customer_feedback_sms_preferences from anon, authenticated;
revoke all on table public.customer_feedback_audit from anon, authenticated;
