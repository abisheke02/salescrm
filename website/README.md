# VisionNex CRM website

A one-page marketing site for the CRM, with a "Book a demo" form that sends each
enquiry into the CRM as a lead. Plain HTML, CSS and a little JavaScript: no build
step, no framework, no third-party scripts. Any static host works.

| File | What it is |
|---|---|
| `index.html` | The page: hero, features, how it works, pricing, demo form, FAQ |
| `styles.css` | Look and layout (light and dark, works on phones) |
| `main.js` | The form: checks the fields, then sends them to the CRM |
| `config.js` | Two settings: the CRM address and the form's key |
| `config.local.js` | Optional, git-ignored overrides for testing on your own computer |

## Try it on your computer

```
cd website
python -m http.server 8080
```

Open http://localhost:8080. The form says "not connected yet" until a key is set
(next section).

## Connect the form (one time)

1. In the CRM sign in as admin, then Settings, Integrations, **Website lead capture**,
   **New API key**.
2. Kind **Publishable**. Writes to **Leads** (General lead). Allowed origins: the
   website's address exactly, for example `https://visioncrm.visionnextechnologies.com`
   (no path, no trailing slash). Add `http://localhost:8080` while testing.
3. Copy the key now. It is shown once.
4. Put it in `config.js` as `PUBLIC_KEY`, and the CRM's address as `API_URL`.

The key is meant to be visible in the page. It can only create a lead, only from the
addresses you listed, at the limit you set (10 per minute by default). If it is ever
abused, revoke it in the CRM and make a new one; nothing else is exposed.

Each enquiry arrives as a lead with the name, mobile, email, and a note holding the
business name, what they sell and their message. New web leads are assigned to your
agents in rotation, like any other web form.

## Put it on a subdomain

1. Choose the address, for example `visioncrm.visionnextechnologies.com`. The existing
   `crm.visionnextechnologies.com` is the live Flask CRM; do not reuse it.
2. In your DNS (where the domain is managed) add a record for that name pointing at the
   server or host that will serve these files (an `A` record to the server's IP, or a
   `CNAME` to the host's address).
3. Copy this folder to the host. On a Linux server with nginx, a minimal site is:

   ```
   server {
     server_name visioncrm.visionnextechnologies.com;
     root /var/www/visioncrm;
     index index.html;
     location / { try_files $uri $uri/ =404; }
   }
   ```

   then get a free HTTPS certificate with `certbot --nginx -d visioncrm.visionnextechnologies.com`.
4. Add that exact https address to the key's allowed origins in the CRM.

HTTPS is required: the CRM only accepts `https://` origins (plain `http://` only for
`localhost`).

## Before you publish

- The prices in `index.html` come from `docs/PRICING.md`, which is a **draft**. Confirm
  or change them first.
- No phone number or email address is shown, because none was supplied. Add them in the
  footer and the demo section if you want visitors to be able to call.
- WhatsApp messaging is shown as "coming soon" because it is not built yet. Update the
  page when it is.
- The pipeline picture is drawn in HTML with made-up names. Replace it with real
  screenshots (with sample data, never real customers) when you have them.
