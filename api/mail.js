/*
  tare. atelier — tells the website which inbox to email (Vercel serverless function)

  The website emails orders and questions through FormSubmit (formsubmit.co), sent from
  the visitor's browser. This keeps the shop's address out of the public code: set it in
  Vercel -> Project -> Settings -> Environment Variables, then redeploy:

      NOTIFY_EMAIL   the inbox that receives everything, or the random code FormSubmit
                     gives you after activation (better: the address then stays private)

  The first message ever sent makes FormSubmit email an "Activate Form" link to that
  inbox. Nothing is delivered until someone opens it and clicks the link.
*/
module.exports = function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  let ours = req.headers["sec-fetch-site"] === "same-origin";
  if (!ours) { try { ours = new URL(req.headers.referer).host === host; } catch (e) { ours = false; } }
  if (req.method !== "GET" || !ours) return res.status(403).json({ ok: false });
  return res.status(200).json({ ok: true, to: (process.env.NOTIFY_EMAIL || "").trim() });
};
