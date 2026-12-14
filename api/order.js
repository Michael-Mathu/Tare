/*
  tare. atelier — email notifier (Vercel serverless function)

  Emails the shop every order and every question or help request sent from the website.
  Orders are ALSO saved in the Google Form, which stays the record of orders.

  Email is delivered by FormSubmit (formsubmit.co): free, no account or password.
  Set this in Vercel -> Project -> Settings -> Environment Variables, then redeploy:
      NOTIFY_EMAIL   the inbox that receives everything
      SITE_URL       optional, only if the website moves to a new address

  The first message ever sent makes FormSubmit email an "Activate Form" link to that
  inbox. Nothing is delivered until someone opens it and clicks the link.
*/

const SITE = process.env.SITE_URL || "https://tare-orpin-nine.vercel.app";
const TOPICS = {
  question: "Question", order: "Help with an order", custom: "Custom colour or design",
  a11y: "Accessibility problem", other: "Something else",
};
const hits = new Map();                       // best-effort per-instance rate limit

const clean = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, n);
const oneLine = (v, n) => clean(v, n).replace(/\s+/g, " ");
const isPhone = v => /^[+\d\s()-]+$/.test(v) && v.replace(/\D/g, "").length >= 9 && v.replace(/\D/g, "").length <= 13;
const isEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

function limited(ip) {
  const now = Date.now(), win = 10 * 60 * 1000, max = 12;
  const list = (hits.get(ip) || []).filter(t => now - t < win);
  list.push(now); hits.set(ip, list);
  if (hits.size > 500) for (const [k, v] of hits) if (!v.some(t => now - t < win)) hits.delete(k);
  return list.length > max;
}

function sameSite(req) {
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  const from = req.headers.origin || req.headers.referer || "";
  if (!from) return false;
  try { const h = new URL(from).host; return h === host || h === "localhost:5173"; } catch (e) { return false; }
}

const now = () => new Date().toLocaleString("en-KE", { timeZone: "Africa/Nairobi", dateStyle: "medium", timeStyle: "short" });

/* Turns a request into the email to send, or null if something required is missing. */
function compose(b) {
  const name = oneLine(b.name, 80);
  if (b.kind === "message") {
    const contact = oneLine(b.contact, 120), message = clean(b.message, 1500);
    const topic = Object.prototype.hasOwnProperty.call(TOPICS, b.topic) ? TOPICS[b.topic] : TOPICS.other;
    if (!name || message.length < 3 || !(isPhone(contact) || isEmail(contact))) return null;
    return {
      _subject: `${topic} from ${name} (website)`,
      ...(isEmail(contact) ? { _replyto: contact } : {}),
      Topic: topic, Name: name, "Reply to": contact, Message: message,
      Language: b.lang === "sw" ? "Kiswahili" : "English", Received: `${now()} (Nairobi)`,
    };
  }
  const phone = oneLine(b.phone, 30), ref = oneLine(b.ref, 16), notes = clean(b.notes, 2500);
  if (!name || phone.replace(/\D/g, "").length < 9 || !notes) return null;
  return {
    _subject: `New order ${ref} from ${name}`.replace(/\s+/g, " "),
    "Order code": ref, Name: name, Phone: phone, Customer: oneLine(b.cust, 60),
    "M-Pesa message": clean(b.pay, 400),
    "Order details": notes.replace(/^ORDER FROM THE WEBSITE[^\n]*\n*/i, ""),
    Received: `${now()} (Nairobi)`,
  };
}

async function sendEmail(to, mail) {
  const body = { _template: "box", _captcha: "false" };
  for (const [k, v] of Object.entries(mail)) if (v) body[k] = v;
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch("https://formsubmit.co/ajax/" + encodeURI(to), {
      method: "POST", signal: ctl.signal,
      headers: { "content-type": "application/json", accept: "application/json", origin: SITE, referer: SITE + "/" },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d || String(d.success) !== "true") throw new Error((d && d.message) || "HTTP " + r.status);
  } finally { clearTimeout(timer); }
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const to = (process.env.NOTIFY_EMAIL || "").trim();

  if (req.method === "GET") return res.status(200).json({ ok: true, email: Boolean(to) });          // health check only
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  if (!sameSite(req)) return res.status(403).json({ ok: false });

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "x";
  if (limited(ip)) return res.status(429).json({ ok: false });

  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = null; } }
  if (!b || typeof b !== "object") return res.status(400).json({ ok: false });
  if (b.hp) return res.status(200).json({ ok: true });                                             // a bot filled the hidden field

  const mail = compose(b);
  if (!mail) return res.status(400).json({ ok: false });
  if (!to) return res.status(503).json({ ok: false, reason: "not-configured" });

  try {
    await sendEmail(to, mail);
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error("email failed:", e && e.message);
    return res.status(502).json({ ok: false, reason: /activat/i.test(e && e.message) ? "needs-activation" : "send-failed" });
  }
};
