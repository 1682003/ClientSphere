# Communications Sandbox API

Base URL: `/api/v1/communications`

All endpoints require authentication.

## GET /
Returns communication records visible to the authenticated user.

## POST /
Creates a communication record.

Supported kinds:
- EMAIL
- CALENDAR
- CALL

Supported directions:
- INBOUND
- OUTBOUND

Email requires a recipient.
Call requires a phone number.
Calendar requires a scheduled date/time.

## GET /:id
Returns a communication record by ID.

## Sandbox limitations
- Emails are recorded in ClientSphere; no real email is sent.
- Calendar events are stored in ClientSphere; no external calendar sync occurs.
- Calls are recorded in ClientSphere; no real telephony call is placed.
- Records are associated with the organization and user.
