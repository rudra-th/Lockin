# Lockin bridge (Cloudflare Worker)

One endpoint: `POST /notify` with `Authorization: Bearer <Firebase ID token>`
and `{"requestId": "..."}`. The Worker checks the token, reads that request
from Firestore as the user (so the security rules apply), and forwards it to
the owner's Telegram chat. The app saves the request to Firestore first and
ignores a failed ping, so a Telegram hiccup never loses a request.

## Deploy (owner only, once)

```sh
cd workers/bridge
npx wrangler login
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_CHAT_ID
npx wrangler deploy
```

Copy the printed `https://lockin-bridge.<subdomain>.workers.dev` address into
`NOTIFY_URL` in `app/assets/js/feedback.js`.

Secrets live only in Cloudflare: never commit them, never put them in
`wrangler.toml`.

## Limits

- Free plan is plenty: one call per request sent.
- Only requests created in the last 15 minutes are forwarded, so replaying an
  old request id cannot buzz the phone again.
- `GET /health` returns `{"ok":true}` for a quick liveness check.
