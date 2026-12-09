# Meta WhatsApp Cloud API — Onboarding, MX Rules & Pricing

## 1. Account & Production Onboarding Checklist (Zero BSP)

1. **Meta Business Portfolio**: Create/claim a Business Portfolio in Meta Business Suite (`business.facebook.com`).
2. **Meta App**: In Meta for Developers (`developers.facebook.com`), create a **Business** app and add the **WhatsApp** product.
   - Meta automatically provisions a sandbox **WhatsApp Business Account (WABA)** and a **Test Phone Number** (restricted to manually verified test recipients).
3. **System User Permanent Token** (mandatory for production; dashboard tokens expire in 24h):
   - Go to **Business Settings > Users > System Users > Add** (role: **Admin**).
   - Assign your **Meta App** and your **WABA** to the System User.
   - Generate a token with `whatsapp_business_messaging` and `whatsapp_business_management` permissions.
4. **Dedicated Production Phone Number**:
   - Must NOT be registered on WhatsApp Messenger or WhatsApp Business mobile app. If previously used, delete the account in the mobile app and allow up to 24h before registering via Cloud API SMS/voice verification.
5. **Business Verification & Payment Method**:
   - Add a payment method in WABA billing settings (MXN or USD).
   - Complete **Business Verification** (Security Center) with legal/tax documents to lift sandbox/unverified caps (250 -> 2,000+ unique users / 24h).

## 2. Authentication Templates (Strict Meta Rules)

- Graph API endpoint (latest version `v27.0`):
  - Create template: `POST https://graph.facebook.com/v27.0/{WABA_ID}/message_templates`
  - Send message: `POST https://graph.facebook.com/v27.0/{PHONE_NUMBER_ID}/messages`
- Fixed preset copy: `<VERIFICATION_CODE> is your verification code.` (localized when `language` is `es_MX`).
- Optional security disclaimer: `"add_security_recommendation": true`.
- Optional expiration footer: `"code_expiration_minutes": 5` (recommended `<= 10` min).
- Button: `"type": "otp"`, `"otp_type": "copy_code"` (or `"one_tap"` for native mobile apps).
- Forbidden inside `authentication` templates: promotional language, emojis, media headers, custom URLs.

## 3. Mexico Phone Normalization (`+52` vs `521`)

- Domestic Mexican mobile numbers are 10 digits, E.164 is `+52XXXXXXXXXX`.
- WhatsApp's legacy routing still frequently emits `521XXXXXXXXXX` (`wa_id`) in inbound webhook payloads while outbound Cloud API accepts `52XXXXXXXXXX` or `521XXXXXXXXXX`.
- Always store canonical E.164 (`+52` + 10 digits) as primary identity key and write a normalizer that strips the `1` trunk digit after `52` when matching 13-digit `521...` numbers.

## 4. Per-Message Pricing Model (Direct Meta Rates, MX `+52`)

Meta bills per **delivered** template message (failed deliveries are not billed):
- **Authentication** (OTPs / 2FA): ~\$0.0085 USD per delivered message (no BSP markup).
- **Utility** (work progress updates, quote ready alerts, appointment confirmations): ~\$0.0085 USD per delivered message.
- **Marketing**: ~\$0.0397 USD per delivered message.
- **Service** (replies within 24h user-initiated window): first 1,000/month free, then ~\$0.0085 USD.
