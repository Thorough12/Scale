// Public privacy policy and text-message terms. US carriers review these when registering the
// agency's texting number, so they must be reachable without signing in.
import { Router } from 'express';
import { asc } from 'drizzle-orm';
import { smsConsentText } from '@swift/shared';
import { db, schema } from '../db/index.js';
import { config } from '../config.js';

export const router = Router();

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

async function agencyName() {
  const [a] = await db.select({ name: schema.agencies.name }).from(schema.agencies).orderBy(asc(schema.agencies.id)).limit(1);
  return a?.name ?? 'Our agency';
}

function page(title: string, body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
body{font:17px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;color:#1d2a33;max-width:44rem;margin:0 auto;padding:2.5rem 1.25rem 4rem}
h1{font-size:1.75rem;line-height:1.25;margin:0 0 .25rem}h2{font-size:1.15rem;margin:2rem 0 .5rem}.meta{color:#5b6b75;margin:0 0 2rem}
blockquote{margin:1rem 0;padding:.75rem 1rem;border-left:4px solid #2f7d6d;background:#f2f7f6}a{color:#1f5f8b}</style></head>
<body>${body}</body></html>`;
}

function send(res: import('express').Response, html: string) {
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  res.set('Cache-Control', 'public, max-age=300');
  res.type('html').send(html);
}

const contact = () => config.LEGAL_CONTACT_EMAIL
  ? `email <a href="mailto:${esc(config.LEGAL_CONTACT_EMAIL)}">${esc(config.LEGAL_CONTACT_EMAIL)}</a>`
  : 'contact your agency office';

router.get('/sms-terms', async (_req, res) => {
  const brand = esc(await agencyName());
  send(res, page(`${brand} text alerts: terms`, `
<h1>${brand} shift alerts by text: terms</h1>
<p class="meta">Last updated December 4, 2026</p>
<h2>What this program is</h2>
<p>${brand} sends text messages to its own home care aides when a shift near them needs coverage or a new case opens. Texts tell the aide to open the Swift scheduling app to see details and accept. Texts never include patient names, addresses or health information.</p>
<h2>Who gets these texts</h2>
<p>Only aides employed by ${brand} who choose to opt in. When an aide joins the Swift platform, they see a separate, unchecked consent box with this wording:</p>
<blockquote>${esc(smsConsentText(await agencyName()))}</blockquote>
<p>Aides can change their choice at any time under <b>My profile</b> in the app.</p>
<h2>How often</h2>
<p>Message frequency varies with how many shifts need coverage near you.</p>
<h2>Cost</h2>
<p>${brand} does not charge for these texts. Message and data rates from your mobile carrier may apply.</p>
<h2>How to stop or get help</h2>
<p>Reply <b>STOP</b> to any message to stop receiving texts. You'll get one confirmation and no further texts. Reply <b>HELP</b> for help, or ${contact()}.</p>
<h2>Carriers</h2>
<p>Mobile carriers are not liable for delayed or undelivered messages.</p>
<h2>Privacy</h2>
<p>See our <a href="./privacy">privacy policy</a>.</p>`));
});

router.get('/privacy', async (_req, res) => {
  const brand = esc(await agencyName());
  send(res, page(`${brand} privacy policy`, `
<h1>${brand} privacy policy for the Swift app and text alerts</h1>
<p class="meta">Last updated December 4, 2026</p>
<h2>What this covers</h2>
<p>This policy covers the Swift scheduling app that ${brand} uses with its aides and clients, and the shift alerts it sends by text message.</p>
<h2>What we collect</h2>
<p>Name, contact details including mobile number, work location used to find nearby shifts, employment and scheduling details, and, for clients, the health information needed to provide care. Health information is protected under HIPAA, encrypted in storage and in transit, and only shown to staff who need it.</p>
<h2>How we use it</h2>
<p>To schedule care, fill open shifts, send shift alerts to aides who opted in, and meet our legal and regulatory duties.</p>
<h2>Mobile numbers and text messages</h2>
<p>We use your mobile number only to send the alerts you agreed to. <b>We do not sell, rent or share mobile numbers or text-message opt-in data with third parties or affiliates for marketing or promotional purposes.</b> Opt-in data and consent are not shared with any third party except the service providers that deliver our texts.</p>
<h2>Who we share with</h2>
<p>Only service providers that run the app and deliver messages for us (such as our cloud host), under contracts that require them to protect your information, and where the law requires it.</p>
<h2>How long we keep it</h2>
<p>As long as needed for care, employment and legal record-keeping, then it is deleted or anonymized.</p>
<h2>Your choices</h2>
<p>Reply STOP to stop texts, or change your choice under My profile. To see or correct your information, ${contact()}.</p>`));
});
