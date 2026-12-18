/*
  tare. atelier — tells the website which Web3Forms key to email through (Vercel serverless function)

  The website emails every order and question to the shop through Web3Forms (web3forms.com),
  sent from the visitor's browser. The access key it needs lives in Vercel, not in this repo:

      WEB3FORMS_KEY   the access key Web3Forms emails to the shop's inbox
                      (Vercel -> Project -> Settings -> Environment Variables, then redeploy)

  The key only lets someone send an email TO the shop's inbox; it can't read anything.
*/
module.exports = function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  let ours = req.headers["sec-fetch-site"] === "same-origin";
  if (!ours) { try { ours = new URL(req.headers.referer).host === host; } catch (e) { ours = false; } }
  if (req.method !== "GET" || !ours) return res.status(403).json({ ok: false });
  return res.status(200).json({ ok: true, key: (process.env.WEB3FORMS_KEY || "").trim() });
};
