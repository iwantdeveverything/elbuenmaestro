# Sprint 3 Design: Lead-to-Ticket Funnel

- `CreateTicketInput` gains optional `clienteUserId?: string | null`, persisted as `cliente_user_id` in `supabaseRepository.ts`.
- `POST /api/tickets/lead` creates a `solicitud_creada` ticket and sets `CLIENTE_TICKET_COOKIE` (`HttpOnly`, `SameSite=Lax`, `Secure` in prod, 3-day TTL) so the user lands directly on `/ticket/[codigo]` authenticated for their new ticket.
- `LeadForm.astro` passes `service` prop and renders Turnstile when `PUBLIC_TURNSTILE_SITE_KEY` is configured.
