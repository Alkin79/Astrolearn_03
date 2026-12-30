// Perantara antara AstroLearn dan Gemini. API key hanya ada di server.
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ code: 'method' });
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(500).json({ code: 'no_key' });
  // Tolak panggilan browser dari situs lain
  const origin = req.headers.origin;
  if (origin && new URL(origin).host !== req.headers.host) return res.status(403).json({ code: 'refused' });

  const { messages, images = [], json } = req.body || {};
  if (!Array.isArray(messages) || !messages.length || messages.length > 30 ||
      JSON.stringify(messages).length > 60000 || !Array.isArray(images) || images.length > 1)
    return res.status(400).json({ code: 'prompt_too_large' });

  const contents = messages.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(m.content) }]
  }));
  for (const im of images)
    contents[contents.length - 1].parts.unshift({ inline_data: { mime_type: im.mimeType, data: im.data } });

  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents, generationConfig: json ? { responseMimeType: 'application/json' } : {} })
    });
    const d = await r.json();
    if (!r.ok) {
      console.error(r.status, d.error && d.error.message);
      return res.status(r.status).json({ code: r.status === 429 ? 'rate_limited' : 'server_' + r.status });
    }
    const text = (d.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
    if (!text) return res.status(502).json({ code: 'empty_completion' });
    res.status(200).json({ text });
  } catch (e) {
    console.error(e);
    res.status(502).json({ code: 'server_502' });
  }
}
