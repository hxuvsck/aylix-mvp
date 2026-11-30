# AYLIX app

Traveler, operator and admin app for AYLIX (worldwide launch).
One Expo codebase runs on iOS, Android and the web. Backend is Supabase.

Locked launch model: $7 per Request · 80% guide ($5.60) / 20% AYLIX ($1.40) · guide accepts within 5 min or it moves on ·
no accept in 10 min → 100% refund · 1 free rematch · each guide sets their own hours and time zone (a Request is only
created when a guide is online for that city and language, so nothing is charged otherwise) · 48 h review window and payout hold.
In person only with verified guides who switch it on. Money is stored in US cents (`*_usd_cents`).

## Layout

| Path | What |
|---|---|
| `app/` | Expo Router app (screens follow the UX-flow IDs: TR-xx traveler, OP-xx operator, AD-xx admin, SH-xx shared) |
| `supabase/migrations/` | Database: tables, row-level security, and the Request state machine as SQL functions |
| `api/` | Old Express skeleton, no longer used |

## Run the app

```bash
cd app
npm install
npx expo start          # press i / a / w for iOS, Android, web
```

Without `app/.env` the app runs in **demo mode**: any phone number, any 6-digit code, operators reply on timers,
nothing is saved. Profile → "Demo: view the app as" switches between traveler, operator and admin.

## Supabase

Project **aylix** (`mgpkgnnnvagqdnjmmomj`, Seoul). The migrations in `supabase/migrations/` are applied, and the
`aylix-tick` cron job runs `tick()` every minute (5-min offer expiry, 10-min refund, 48 h payout release).
`app/.env.example` holds the public URL and publishable key; copy it to `app/.env`.

Still to do in the Supabase dashboard:
1. **Authentication → Providers → Phone:** turn on and connect an SMS provider (Twilio, MessageBird or Vonage).
   Until then, add test numbers with fixed codes under Phone → "Test phone numbers".
2. **Make yourself admin** after your first sign-in: `update profiles set role = 'admin' where phone = '<your phone, no +>';`
3. **Approve an operator** after their interview: they sign in once, then (as admin) `select admin_set_operator('<user id>', 'approved');`

## How a Request moves

```
awaiting_payment ──payment confirmed──▶ searching ──operator accepts──▶ matched ──traveler: Solved──▶ closed_solved
                                           │  5 min no answer → next operator          │ rematch (once) → searching
                                           └─ 10 min, nobody → refunded (100%)         └─ Not solved → under_review ──admin 100/50/0──▶ closed
```

All transitions are SQL functions (`create_request`, `submit_payment`, `admin_confirm_payment`, `respond_offer`,
`request_rematch`, `close_request`, `rate_request`, `admin_decide`, `tick`). Clients can't change status directly.

## Not built yet

- Stripe Checkout / webhook — until it is wired, the traveler enters the receipt and an admin confirms it by hand.
  USDC (crypto) is offered only where card payment doesn't work.
- Operator approval steps inside the app (ID + selfie upload, OP-02). Applications come from aylix.io/operators/apply.
- Operator "close with outcome" (OP-06); the traveler closes the Request for now.
- Push notifications for new offers (operators keep the app open while online).
- Payout batches (AD-04) — payouts are listed per item; batches are paid by hand twice a week.

## Phone features

- **Push notifications** (Expo): guides get new offers; travelers get "Your local is here", refunds and new
  messages. The app asks for permission after sign-in, not at first launch. Tokens live in `push_tokens`, and
  database triggers send through the Expo push API with `pg_net`. Needs an EAS project id: run `eas init` once.
- **Photos in chat**: camera or photo library, up to 5 MB, stored in the private `chat-photos` bucket. Only the
  two people in the Request (and admins) can open them, through links that expire after 1 hour.
- **Location checks (H11)**: location permission is required. The app records a private check when a Request starts
  and when a guide goes online (with whether the phone's city matches theirs). Only AYLIX sees them; kept 90 days.
  Sharing exact location in the chat is still the traveler's choice. Never in the background.
- **SOS (H12)**: alerts up to 5 trusted contacts (they must have AYLIX and accept), admins and the other person in
  the active Request, by push. `sos_events` keeps a snapshot of the person, location, contacts and Request.
- **Referrals (H13)**: every `app_settings.referral_goal` (default 3) invited friends who finish a first Request
  earn 1 free Request. The free Request keeps its $7 price, so the guide is still paid $5.60.
- Microphone and background location are blocked in the app config until voice calls are built.
