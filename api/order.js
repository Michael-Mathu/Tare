/*
  tare. atelier — order notifier (Vercel serverless function)

  The website posts every order to the Google Form (that stays the record of orders).
  It ALSO posts a copy here, and this function pings the owner straight away.

  Turn on any of these by adding the environment variables in Vercel
  (Project -> Settings -> Environment Variables), then redeploy. None are stored in the code.

    WhatsApp (free, via CallMeBot) ... CALLMEBOT_PHONE   e.g. 2547XXXXXXXX  (no + or spaces)
                                       CALLMEBOT_APIKEY  the key CallMeBot sends you
    Telegram bot (free) .............. TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID
    Phone push via ntfy.sh (free) .... NTFY_TOPIC         a long, secret topic name
    Email via Resend ................. RESEND_API_KEY, NOTIFY_EMAIL

  Several can be on at once. If none are set the function does nothing and the order
  still reaches the Google Form.
*/

const MAX = { name: 80, phone: 30, notes: 2500, short: 120 };
const hits = new Map();                       // best-effort per-instance rate limit

const clean = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim().slice(0, n);

function limited(ip) {
  const now = Date.now(), win = 10 * 60 * 1000, max = 8;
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

function message(o) {
  const when = new Date().toLocaleString("en-KE", { timeZone: "Africa/Nairobi", dateStyle: "medium", timeStyle: "short" });
  return [
    `NEW ORDER ${o.ref ? "(" + o.ref + ")" : ""}`.trim(),
    `${o.name} | ${o.phone}`,
    o.cust ? o.cust : "",
    "",
    o.notes.replace(/^ORDER FROM THE WEBSITE[^\n]*\n*/i, ""),
    o.pay ? `\nM-Pesa name/ref: ${o.pay}` : "",
    "",
    `Received ${when} (Nairobi time)`,
  ].filter((x, i, a) => !(x === "" && a[i - 1] === "")).join("\n").trim();
}

async function post(url, init) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return r;
  } finally { clearTimeout(timer); }
}

const channels = {
  whatsapp: {
    on: () => process.env.CALLMEBOT_PHONE && process.env.CALLMEBOT_APIKEY,
    send: text => post("https://api.callmebot.com/whatsapp.php?" + new URLSearchParams({
      phone: process.env.CALLMEBOT_PHONE.replace(/\D/g, ""), apikey: process.env.CALLMEBOT_APIKEY, text: text.slice(0, 1500),
    })),
  },
  telegram: {
    on: () => process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID,
    send: text => post(`https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: process.env.TELEGRAM_CHAT_ID, text: text.slice(0, 3900), disable_web_page_preview: true }),
    }),
  },
  ntfy: {
    on: () => process.env.NTFY_TOPIC,
    send: (text, o) => post("https://ntfy.sh/" + encodeURIComponent(process.env.NTFY_TOPIC), {
      method: "POST", body: text.slice(0, 3900),
      headers: { Title: `New tare. order${o.ref ? " " + o.ref : ""}`, Priority: "high", Tags: "shopping_bags" },
    }),
  },
  email: {
    on: () => process.env.RESEND_API_KEY && process.env.NOTIFY_EMAIL,
    send: (text, o) => post("https://api.resend.com/emails", {
      method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + process.env.RESEND_API_KEY },
      body: JSON.stringify({
        from: process.env.NOTIFY_FROM || "tare. orders <onboarding@resend.dev>",
        to: process.env.NOTIFY_EMAIL.split(",").map(s => s.trim()).filter(Boolean),
        subject: `New order${o.ref ? " " + o.ref : ""} from ${o.name}`, text,
      }),
    }),
  },
};

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const active = Object.keys(channels).filter(k => channels[k].on());

  if (req.method === "GET") return res.status(200).json({ ok: true, channels: active });          // health check only
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  if (!sameSite(req)) return res.status(403).json({ ok: false });

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "x";
  if (limited(ip)) return res.status(429).json({ ok: false });

  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = null; } }
  if (!b || typeof b !== "object") return res.status(400).json({ ok: false });

  const o = {
    name: clean(b.name, MAX.name), phone: clean(b.phone, MAX.phone), cust: clean(b.cust, MAX.short),
    pay: clean(b.pay, MAX.short), ref: clean(b.ref, 16), notes: clean(b.notes, MAX.notes),
  };
  if (!o.name || o.phone.replace(/\D/g, "").length < 9 || !o.notes) return res.status(400).json({ ok: false });
  if (!active.length) return res.status(200).json({ ok: false, configured: false });

  const text = message(o);
  const results = await Promise.allSettled(active.map(k => channels[k].send(text, o)));
  const sent = active.filter((k, i) => results[i].status === "fulfilled");
  results.forEach((r, i) => { if (r.status === "rejected") console.error("notify failed:", active[i], r.reason && r.reason.message); });
  return res.status(sent.length ? 200 : 502).json({ ok: sent.length > 0, sent });
};
