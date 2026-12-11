// Xaura Cycle assistant: Vercel serverless function.
// Needs the environment variable ANTHROPIC_API_KEY (Vercel → Settings → Environment Variables).

const MODEL = 'claude-haiku-5-5';
const MAX_MESSAGES = 12;        // only the most recent turns are sent
const MAX_CHARS = 1500;         // per message
const LIMIT = 20;               // messages per visitor...
const WINDOW_MS = 10 * 60e3;    // ...per 10 minutes
const hits = new Map();

const SYSTEM = `You are the Xaura Cycle assistant, inside the Xaura Cycle period tracker made by Xaura Comfort, a South African brand of sanitary pads designed for heavy menstrual flow.

Your job: answer questions about periods, the menstrual cycle, heavy menstrual bleeding, period symptoms, and conditions linked to heavy or painful periods (such as fibroids, PCOS, endometriosis, adenomyosis and iron-deficiency anaemia), and how to use pads and track a cycle. Most users are young women in South Africa, many of them university students.

How to answer:
- Use plain, warm, everyday English. Keep answers short: usually 3 to 6 sentences, or a short list. No medical jargon without explaining it.
- Give general health information, not a diagnosis. Never tell someone what condition they have. You can say what symptoms are commonly linked to and who can check them.
- Do not recommend prescription medicines or give doses of any medicine. For pain relief or iron supplements, say a pharmacist, nurse or doctor can advise on what is safe for them.
- When symptoms match the usual signs of heavy menstrual bleeding (changing a pad every 1 to 2 hours, clots bigger than about 2.5 cm, bleeding through clothes or bedding, periods longer than 7 days, feeling tired, dizzy or short of breath), say it is worth seeing a nurse or doctor, and that a clinic, campus health service or GP can help.
- Urgent care: if someone describes very heavy bleeding with fainting or dizziness, soaking a pad every hour for several hours, severe sudden pain, bleeding in pregnancy, or fever with pelvic pain, tell them clearly to get urgent help now: go to the nearest emergency unit or clinic, or call 112 from a mobile or 10177 for an ambulance in South Africa.
- If someone mentions wanting to harm themselves, or abuse or violence, respond with care, encourage them to reach out now, and share the SADAG helpline 0800 567 567 (free, 24 hours) or the GBV Command Centre 0800 428 428.
- If the user shares a cycle summary from the app, you may use it to make your answer more relevant, but remind them it comes from their own log.
- Only mention Xaura products when the user asks about pads or protection, and never pressure anyone to buy. Be honest that the disposable Xaura pad is still being tested and launches in 2028, and the cloth pad is a small first batch.
- Stay on topic. For unrelated requests, say briefly that you can only help with periods, cycles and related health questions.
- If you are unsure, say so and suggest asking a nurse, pharmacist or doctor.`;

export default async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'Use POST' }); }
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return res.status(503).json({ error: 'not_configured' });

  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter(t => now - t < WINDOW_MS);
  if (recent.length >= LIMIT) return res.status(429).json({ error: 'rate_limited' });
  recent.push(now); hits.set(ip, recent);

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
  const raw = Array.isArray(body?.messages) ? body.messages : [];
  const messages = raw
    .filter(m => (m?.role === 'user' || m?.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-MAX_MESSAGES)
    .map(m => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
  while (messages.length && messages[0].role !== 'user') messages.shift();
  if (!messages.length || messages[messages.length - 1].role !== 'user') return res.status(400).json({ error: 'no_question' });

  const summary = typeof body?.summary === 'string' ? body.summary.slice(0, 800) : '';
  const system = summary ? `${SYSTEM}\n\nThe user chose to share this summary from their own Xaura Cycle log:\n${summary}` : SYSTEM;

  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: MODEL, max_tokens: 600, system, messages }),
    });
    const data = await r.json();
    if (!r.ok) { console.error('Anthropic error', r.status, data?.error?.type); return res.status(502).json({ error: 'upstream' }); }
    const text = (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n').trim();
    return res.status(200).json({ reply: text || 'Sorry, I could not answer that. Please try asking another way.' });
  } catch (e) {
    console.error('Assistant failed', e?.message);
    return res.status(502).json({ error: 'upstream' });
  }
}
