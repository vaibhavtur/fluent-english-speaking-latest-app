# Fluent English Speaking — React + Vite + Express + Gemini

A full-stack, multi-language AI speaking tutor with a colorful 3D-style UI, typed chat, browser speech recognition, optional spoken replies, topic selection, and a conversation counter.

## Folder layout

- `frontend/` — React + Vite user interface
- `backend/` — Express API; Gemini key stays on the server

## Requirements

- Node.js 20+ recommended
- A Gemini API key from Google AI Studio
- A browser with Web Speech API support for microphone dictation (Chrome/Edge generally work best)

## 1. Configure the backend

Open a terminal in `fluent-english-speaking/backend`:

```bash
npm install
```

Copy `.env.example` to `.env` and add your API key:

```env
GEMINI_API_KEY=your_real_key_here
GEMINI_MODEL=gemini-3.5-flash-lite
PORT=5000
FRONTEND_ORIGIN=http://localhost:5173
```

The current Gemini Flash-Lite model ID used by default is `gemini-3.5-flash-lite`. There is no model ID called `Gemini 3.0 Flash-Lite` in the current model list. If your Google AI Studio account offers another model, set its exact model ID in `GEMINI_MODEL`.

Start the backend:

```bash
npm run dev
```

It should report that the API is listening on port 5000.

## 2. Start the frontend

Open a second terminal in `fluent-english-speaking/frontend`:

```bash
npm install
npm run dev
```

Open the local URL printed by Vite, usually `http://localhost:5173`.

## Features

- **Four language dropdowns** (sidebar):
  1. **I want to practice** — the language you are learning (21 languages: English, Hindi, Marathi, Spanish, French, German, Portuguese, Italian, Japanese, Korean, Chinese, Arabic, Russian, Bengali, Tamil, Telugu, Gujarati, Urdu, Turkish, Dutch, Indonesian).
  2. **Accent** (practice language) — changes with dropdown 1 (e.g. English → American, British, Indian, Australian…; Spanish → Spain, Mexico, Argentina…; **Hindi → Standard, South Indian, Punjabi, Gujarati**). It sets the microphone locale and the voice used for the phrases you practice, and tells the AI which accent to coach.
  3. **AI replies in (read & heard)** — the language the tutor writes *and* speaks in. "Same as practice language" gives full immersion; choose e.g. Hindi/Marathi to get explanations in your own language while the phrases you should learn stay in the practice language (highlighted in yellow and pronounced with the practice-language voice and accent).
  4. **AI voice accent** — changes with dropdown 3 (the reply language). Picking an accent immediately plays a short sample, and every tutor reply is then spoken with that accent's voice. When the reply language equals the practice language it starts out linked to your practice accent, and you can change it independently.
- Your choices are remembered in the browser (localStorage).
- English tutor conversations with short, practical replies
- Streaming responses: text appears as the model generates it, rather than waiting for the whole answer
- Type messages or use the microphone dictation button
- Automatic browser text-to-speech for tutor replies (enabled by default; toggle it with the speaker button)
- Topic selector and topic/conversation counters
- Mini-lessons in replies: useful phrases, kind corrections, brief explanations, and a follow-up practice question
- Clear chat button
- Responsive medium-color, glassy 3D-inspired design

## Adding a language or accent

Edit `frontend/src/languages.js`. Add an object with `code`, `name`, `native`, a list of `accents` (`label` + BCP-47 `locale`) and a `greeting`. The backend needs no change.

## Voices and accents

For languages with real regional locales (English US/UK/India/Australia…, Spanish Mexico/Spain…, French Canada/France…, Portuguese, German, Arabic, Chinese…), the voice changes because a different installed voice is chosen for each locale.

The Hindi regional accents (South Indian, Punjabi, Gujarati) share one locale (`hi-IN`) because browsers do not ship regional-Hindi voices. For those, the AI adapts its wording and pronunciation tips to the accent, and the app picks a different installed Hindi voice per accent (if the device has several) with a slightly different pace and pitch. For a truly regional-sounding voice you would need a cloud text-to-speech service; the accent data in `languages.js` is ready for that (`voiceSlot`, `rate`, `pitch`).

Accents work through the browser's built-in voices (`speechSynthesis`) and recognition (`SpeechRecognition`). If a voice for a language/accent is not installed on the device, the browser falls back to a default voice and the app shows a hint. Install the language's voice in your OS settings (Windows: Settings → Time & language → Speech; Android/iOS: system text-to-speech settings). Chrome and Edge give the best coverage.

## Microphone notes

The microphone uses the browser's built-in `SpeechRecognition` / `webkitSpeechRecognition` API to convert speech into text. Browser support varies; if the microphone button is unavailable, use the text box. Microphone access generally requires localhost or HTTPS and browser permission.

The tutor's spoken reply uses the browser's speech synthesis voices. It is not a separate real-time audio stream. A true low-latency full-duplex voice agent would require a dedicated live-audio integration.

## Speed notes

The backend streams model output, keeps responses concise, limits output tokens, and uses a Flash-Lite model by default. Actual speed depends on network latency, model availability, quotas, and the length of the question. No application can guarantee a fixed response time.

## Security

- Never put `GEMINI_API_KEY` in the frontend or commit your `.env` file. This zip intentionally contains no `.env`; copy `.env.example` and add your own key.
- `.env` is ignored by Git.
- For public deployment, configure environment variables on your backend host and set `FRONTEND_ORIGIN` to your deployed frontend origin.
- Add authentication and rate limiting before exposing the API publicly.

## Troubleshooting

- **Missing API key:** check `backend/.env` and restart the backend.
- **Model not found:** set `GEMINI_MODEL` to a model ID available to your account.
- **Network error:** ensure backend is running at `http://localhost:5000`.
- **Microphone does not work:** grant microphone permission and try Chrome or Edge on localhost/HTTPS.
