# Sprint 3 Spec: Lead-to-Ticket Conversion Funnel

## 1. Problem
`LeadForm.astro` previously redirected users directly to `wa.me` without creating a ticket in Supabase, issuing a tracking code, linking authenticated users, or reliably firing GA4 `generate_lead` conversions.

## 2. Requirements
1. **Public Lead Endpoint (`POST /api/tickets/lead`)**:
   - Enforce CSRF (`validateJsonMutationRequest`), rate limiting (<= 5/15m per IP), and server-side Turnstile (`verifyTurnstileToken`).
   - Validate and bound `name`, `phone`, `location`, `description`, and optional `service`.
   - Derive `clienteUserId` exclusively from `getAuthenticatedProfile(cookies)` on the server (anti-BOLA/IDOR).
   - Persist ticket via `getTicketRepository().createTicket(...)`, issue `ebm_cliente_ticket` `HttpOnly` session cookie, and return `{ ok: true, codigo, trackingUrl, whatsappUrl }`.
2. **LeadForm UX & GA4 Conversion**:
   - Submit to `/api/tickets/lead`, fire `trackEvent('generate_lead', { lead_location, lead_service, ticket_codigo })`, and display the generated ticket code with direct links to `/ticket/[codigo]` and WhatsApp.
