# Per-registration vendor email (isolated candidate)
No production deploy, mail, or customer records used. The action is for single registration correspondence, never bulk delivery and never a registration/payment mutation.
- Preview POST: {regId,sessionId,subject,body} plus existing tenant/staff credentials; response contains to, subject, body, previewKey, expiresAt.
- Send POST: {regId,sessionId,previewKey} plus same credentials; returns accepted/rejected/pending/unknown. Accepted means accepted by the delivery provider, not delivered to inbox.
- Existing staff review scope is rechecked against the exact event on preview and send. Recipient is read server-side from that registration and checked again just before send. The URL-safe preview token carries editable-window data signed for ten minutes and must never be logged or persisted by the browser.
- A separate, private service-role ledger stores attempt metadata (recipient, subject, staff, exact registration scope), not the email body. Duplicate confirmation of the same preview cannot retrigger the provider. Unknown provider status or interrupted ledger prevents a replay for the same preview. No automated retry.
- Prerequisites: confirm private-ledger role grants and exact schema in isolated QA; protected read-only check of the exact active SHA, alternate tenant/session permissions, assistant UI lock after ambiguous send, desktop/mobile and hardware acceptance with mocked delivery. No production migrations without explicit authority.
- Local tests: node qa/vendor-registration-email/test-vendor-email.mjs
- Overlay: node qa/vendor-registration-email/overlay.mjs worker /local-verified-active.mjs /local-new-candidate.mjs
