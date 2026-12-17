# Calendar write audit, 2026-12-16

Method: each tool ran twice on separate throwaway objects, once through the
REST service and once through the strict `google-mcp` server (`--mcp-variant
v1`), with identical arguments. `create_event`, `update_event` and
`respond_to_event` were also exercised on the default `--mcp-variant v1self`;
`delete_event` is absent there. Test events lived on a disposable secondary
calendar, except the primary-calendar respond checks, which used throwaway
events with the signed-in account as attendee. Only the signed-in account and
an alias of it were named as attendees; notifications were set to `none`.
Effects were read back over REST and results compared key by key. The
disposable calendar (36 events) and the four primary test events were deleted;
no test objects remain. The account is a personal Google account; ids and the
address are not compared by value. The readback summary is
`docs/research/write-audit-calendar-2026-12-16.json`.

## Results

- `google_calendar_create_event`: timed full arguments (transparent, overrides)
  matched result keys and values and the REST readback on `v1` and `v1self`
  after mapping upstream `availability` back to `transparency` and the
  `calendar.google.com` link host to the REST `www.google.com` host. All-day
  and recurring effects matched the REST readback. Results omit `reminders`
  when the event uses calendar default reminders; REST reports the stored
  defaults, which differ for all-day events and by calendar. Attendee handling
  differs when the signed-in account is in the list: a self-only list was
  dropped, and an event with the account plus another attendee arrived with
  the account `accepted` where REST kept `needsAction` and also carried a Meet
  link that REST did not create and the upstream result did not include. A
  secondary-calendar event with another address kept the same readback as
  REST, but upstream attendee items carry extra `optionalAttendee`/`id` fields.
  Stays `partial` for those gaps and the existing argument refusals.
- `google_calendar_update_event`: field update (summary, description,
  location, color, transparency, reminder override) matched result and
  readback. Start+end, a lone timed start (duration preserved) and
  `remindersUseDefault` matched the REST readback; the result omits `reminders`
  for default reminders, so it stays `partial`. The bridge now refuses a
  `timeZone` with no time range: upstream changed the stored time zone where
  REST ignores it. The audit also exposed a REST defect: switching a reminder
  override back to `remindersUseDefault: true` failed with "Cannot specify
  both default reminders and overrides at the same time"; the REST update now
  sends an empty override list and succeeds. Existing refusals (attendee
  replacement, recurrence, end-only, lone all-day start) all threw before an
  upstream call and left the event unchanged.
- `google_calendar_delete_event`: result `{status, eventId}` and the readback
  (status `cancelled`, the same as REST) matched on `v1`. It prompted for
  approval on `v1` and is absent from `v1self`. Now `exact`; `auto` routes it
  on `v1` and keeps REST on `v1self`.
- `google_calendar_respond`: on a primary-calendar event where the account is
  organizer and attendee, the readback matched REST on both variants and no
  prompt appeared. Result values still differed: `start`/`end` came back in
  UTC where REST returned the stored offset, attendee items carried extra
  `optionalAttendee`/`id` fields, and `reminders` was omitted. On a
  secondary-calendar event the upstream tool changed the organizer entry's
  responseStatus (the calendar id) and left the account's attendee entry
  `needsAction`, while REST changed the account attendee to `tentative`; that
  call prompted for approval on both variants. An explicit `email` is refused;
  the tool does not pre-check attendee membership. Stays `partial`.

Delete and guest-style responses asked for approval; create and update did not.
Create timed full matched result keys and values on `v1` and `v1self`, and
the full update-fields case matched on `v1`; the `v1self` update spot check
matched the readback and differed only by the omitted default reminders.

## Consequence

`google_calendar_delete_event` routes in `auto` on `v1` only and stays REST on
default `v1self`, where Google does not expose it.
`google_calendar_create_event`, `google_calendar_update_event` and
`google_calendar_respond` stay on REST in `auto`; the strict `google-mcp`
surface bridges them with the gaps above.
