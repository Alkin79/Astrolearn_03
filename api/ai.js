// Perantara antara AstroLearn dan Gemini. API key hanya ada di server (Vercel).
// Jika satu model sedang penuh (503) atau kuotanya habis (429), otomatis pindah ke model lain.
const MODELS = [
  process.env.GEMINI_MODEL,      // opsional: model pilihanmu sendiri, dicoba paling dulu
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3.5-flash'
].filter((m, i, a) => m && a.indexOf(m) === i);

const sleep = ms => new Promise(r => setTimeout(r, ms));

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ code: 'method' });
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) return res.status(500).json({ code: 'no_key' });
  // Tolak panggilan browser dari situs lain
  const origin = req.headers.origin;
  try { if (origin && new URL(origin).host !== req.headers.host) return res.status(403).json({ code: 'refused' }); }
  catch (e) { return res.status(403).json({ code: 'refused' }); }

  const { messages, images = [], json } = req.body || {};
  if (!Array.isArray(messages) || !messages.length || messages.length > 30 ||
      JSON.stringify(messages).length > 60000 || !Array.isArray(images) || images.length > 1)
    return res.status(400).json({ code: 'prompt_too_large' });

  const contents = messages.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: String(m.content) }]
  }));
  for (const im of images)
    contents[contents.length - 1].parts.unshift({ inline_data: { mime_type: String(im.mimeType || 'image/jpeg'), data: String(im.data || '') } });

  const started = Date.now();
  let last = { status: 503, msg: '' };

  for (const model of MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (Date.now() - started > 45000) break;          // jangan melewati batas waktu Vercel
      const generationConfig = {};
      if (json) generationConfig.responseMimeType = 'application/json';
      if (model.startsWith('gemini-2.5-flash')) generationConfig.thinkingConfig = { thinkingBudget: 0 }; // lebih cepat

      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 25000);
      let r = null, d = {};
      try {
        r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({ contents, generationConfig }),
          signal: ac.signal
        });
        d = await r.json().catch(() => ({}));
      } catch (e) { r = null; }
      finally { clearTimeout(timer); }

      if (r && r.ok) {
        const cand = d.candidates && d.candidates[0];
        const text = ((cand && cand.content && cand.content.parts) || []).filter(p => !p.thought).map(p => p.text || '').join('');
        if (text) return res.status(200).json({ text, model });
        if ((d.promptFeedback && d.promptFeedback.blockReason) || (cand && cand.finishReason === 'SAFETY'))
          return res.status(400).json({ code: 'refused' });
        last = { status: 502, msg: 'jawaban kosong dari ' + model };
        break;                                            // coba model berikutnya
      }

      const status = r ? r.status : 504;
      const msg = String((d.error && d.error.message) || (r ? '' : 'tidak ada jawaban dari Google (timeout)'));
      console.error(`[ai] ${model} percobaan ${attempt + 1}: ${status} ${msg}`);
      last = { status, msg };

      // Masalah API key: tidak ada gunanya mencoba model lain
      if (status === 401 || status === 403 || (status === 400 && /api key/i.test(msg)))
        return res.status(status).json({ code: 'bad_key', detail: msg.slice(0, 200) });
      // Model sedang penuh atau gangguan sesaat: tunggu sebentar, coba model yang sama sekali lagi
      if ((status === 503 || status === 500 || status === 504) && attempt === 0) { await sleep(1500); continue; }
      break;                                              // 404, 429, dll: langsung model berikutnya
    }
  }

  const code = last.status === 429 ? 'rate_limited' : 'server_' + last.status;
  res.status(last.status >= 400 ? last.status : 503).json({ code, detail: last.msg.slice(0, 200) });
}
