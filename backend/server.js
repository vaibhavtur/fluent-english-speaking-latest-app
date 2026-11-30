import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import { GoogleGenAI } from '@google/genai';

const app = express();
const port = Number(process.env.PORT || 5000);
const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const apiKey = process.env.GEMINI_API_KEY;


const allowedOrigins = (
  process.env.FRONTEND_ORIGIN || 'http://localhost:5173'
)
  .split(',')
  .map(origin => origin.trim());

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }

    return callback(new Error('Not allowed by CORS'));
  }
}));



app.use(express.json({ limit: '32kb' }));
app.use('/api/', rateLimit({ windowMs: 60_000, limit: 40 }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, model, configured: Boolean(apiKey) });
});

// Language names/accents come from the frontend dropdowns. Keep only safe characters
// so they can't be abused to inject instructions into the prompt.
const cleanLabel = (value, fallback) => {
  const text = String(value ?? '').normalize('NFKC').replace(/[^\p{L}\p{N}\s().,'-]/gu, '').trim().slice(0, 140);
  return text || fallback;
};

function buildSystemInstruction({ practiceLanguage, accent, replyLanguage, replyAccent }) {
  const sameLanguage = practiceLanguage.toLowerCase() === replyLanguage.toLowerCase();

  const languageRules = sameLanguage
    ? `
LANGUAGE SETUP
- The learner is practicing ${practiceLanguage}. Their target accent is: ${accent}.
- Write your whole reply in ${practiceLanguage}. Your own voice/accent (how the reply is spoken aloud) is: ${replyAccent}. Use vocabulary, spelling and expressions typical of that variety.
- Adapt the difficulty to the learner's level.`
    : `
LANGUAGE SETUP
- The learner is practicing ${practiceLanguage}. Their target accent is: ${accent}.
- The learner wants YOUR REPLY written in ${replyLanguage}, and spoken aloud in this accent: ${replyAccent}. Explanations, corrections, encouragement and questions must be in ${replyLanguage}, using vocabulary natural for that accent/region.
- Every ${practiceLanguage} phrase, example sentence or corrected sentence you want them to learn must stay in ${practiceLanguage} (target accent: ${accent}) and be wrapped in double square brackets, like [[example sentence]]. This lets the app pronounce it with a ${practiceLanguage} voice. Use the brackets ONLY around ${practiceLanguage} text, never around ${replyLanguage} text, and never nest them.
- Keep the ${practiceLanguage} parts short and natural; explain them in ${replyLanguage}.`;

  return `
You are Fluent, a warm, patient spoken-language coach.
Help the learner build practical speaking confidence in ${practiceLanguage}.
${languageRules}

STYLE
- Keep replies quick and concise (usually 2-5 short sentences), conversational and encouraging.
- Teach as well as chat. For most replies, include a small useful lesson:
  - a natural phrase or corrected sentence,
  - a brief, simple explanation or example,
  - one short question or practice prompt for the learner.
- When correcting a mistake, be kind and show the natural version first.
- Do not over-correct every sentence. Prioritize communication and confidence.
- The learner may write in ${practiceLanguage} or in ${replyLanguage}; understand both.
- Use plain text, no markdown tables, headings or bullet symbols (replies are read aloud).
- If the learner asks for role-play, act it out.
- For pronunciation requests, offer a simple syllable/stress hint in text, mention how the target accent (${accent}) differs where relevant, with simple sound hints a learner can follow, and do not claim to hear pronunciation from a text transcript.
`;
}

app.post('/api/chat', async (req, res) => {
  if (!apiKey) {
    return res.status(500).json({ error: 'Gemini API key is missing. Add GEMINI_API_KEY to backend/.env and restart the backend.' });
  }

  const { message, history = [], topic = 'Free conversation', level = 'Beginner' } = req.body ?? {};
  const practiceLanguage = cleanLabel(req.body?.practiceLanguage, 'English');
  const accent = cleanLabel(req.body?.accent, 'neutral');
  const replyLanguage = cleanLabel(req.body?.replyLanguage, practiceLanguage);
  const replyAccent = cleanLabel(req.body?.replyAccent, replyLanguage);
  const systemInstruction = buildSystemInstruction({ practiceLanguage, accent, replyLanguage, replyAccent });
  if (typeof message !== 'string' || !message.trim()) {
    return res.status(400).json({ error: 'Please enter or speak a message first.' });
  }
  if (message.length > 4000) {
    return res.status(400).json({ error: 'Message is too long. Please keep it under 4,000 characters.' });
  }

  const safeHistory = Array.isArray(history)
    ? history.slice(-12).filter(item =>
        item && ['user', 'model'].includes(item.role) &&
        typeof item.text === 'string'
      ).map(item => ({
        role: item.role,
        parts: [{ text: item.text.slice(0, 4000) }]
      }))
    : [];

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Transfer-Encoding', 'chunked');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  try {
    const ai = new GoogleGenAI({ apiKey });
    const contents = [
      ...safeHistory,
      { role: 'user', parts: [{ text: `Practice topic: ${String(topic).slice(0, 100)}. Learner level: ${String(level).slice(0, 30)}. Practice language: ${practiceLanguage} (${accent}). Reply language: ${replyLanguage} (${replyAccent}).\nLearner says: ${message.trim()}` }] }
    ];

    const stream = await ai.models.generateContentStream({
      model,
      contents,
      config: {
        systemInstruction,
        temperature: 0.65,
        maxOutputTokens: 700
      }
    });

    for await (const chunk of stream) {
      const text = chunk.text;
      if (text) res.write(text);
    }
    res.end();
  } catch (error) {
    console.error('Gemini request failed:', error?.message || error);
    if (!res.headersSent) {
      res.status(502).json({ error: 'The tutor could not reply just now. Check your API key, model ID, quota, and backend terminal.' });
    } else {
      res.write('\n\n[Connection interrupted. Please try again.]');
      res.end();
    }
  }
});

app.listen(port, () => {
  console.log(`Fluent English Speaking API listening at http://localhost:${port}`);
  console.log(`Model: ${model}`);
  if (!apiKey) console.warn('Missing GEMINI_API_KEY. Configure backend/.env before chatting.');
});
