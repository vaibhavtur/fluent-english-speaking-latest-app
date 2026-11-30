import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines, BookOpen, Bot, Check, ChevronDown, CircleHelp, Clock3,
  Headphones, Languages, Mic, MicOff, MessageCircle, RotateCcw, Send, Sparkles,
  Volume2, VolumeX, WandSparkles, Zap
} from 'lucide-react';
import {
  LANGUAGES, SAME_AS_PRACTICE, accentForAI, defaultReplyAccentId, getLanguage, greetingFor,
  isSameLanguage, replyAccentsFor, resolveSettings
} from './languages.js';
import { streamChat } from './transport.js';

const topics = [
  { name: 'Daily conversation', icon: '☕', description: 'Speak naturally every day' },
  { name: 'Job interview', icon: '💼', description: 'Answer with confidence' },
  { name: 'Travel English', icon: '✈️', description: 'Talk anywhere you go' },
  { name: 'Workplace English', icon: '🧑‍💻', description: 'Communicate at work' },
  { name: 'Pronunciation practice', icon: '🎙️', description: 'Build clear speaking habits' },
  { name: 'Grammar in conversation', icon: '✍️', description: 'Learn while you talk' },
  { name: 'Small talk', icon: '🌤️', description: 'Start friendly conversations' },
  { name: 'Presentation skills', icon: '🎤', description: 'Express your ideas clearly' },
  { name: 'Ordering food', icon: '🍽️', description: 'Practice real-life situations' },
  { name: 'Free conversation', icon: '💬', description: 'Talk about anything' }
];

const SETTINGS_KEY = 'fluent-language-settings';

function loadSavedSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    const practiceCode = LANGUAGES.some(l => l.code === saved.practiceCode) ? saved.practiceCode : 'en';
    const practice = getLanguage(practiceCode);
    const accentId = practice.accents.some(a => a.id === saved.accentId) ? saved.accentId : practice.accents[0].id;
    const replyCode = saved.replyCode === SAME_AS_PRACTICE || LANGUAGES.some(l => l.code === saved.replyCode) ? saved.replyCode : 'en';
    const replyAccentId = replyAccentsFor({ practiceCode, replyCode }).some(a => a.id === saved.replyAccentId)
      ? saved.replyAccentId
      : defaultReplyAccentId({ practiceCode, accentId, replyCode });
    return { practiceCode, accentId, replyCode, replyAccentId };
  } catch {
    return { practiceCode: 'en', accentId: 'en-US', replyCode: 'en', replyAccentId: 'en-US' };
  }
}

const makeStarter = settings => [{ role: 'model', text: greetingFor(settings), starter: true }];

// The model wraps practice-language phrases as [[phrase]] when its reply is in another language.
// This splits a reply into plain text pieces and highlighted phrase pieces.
function splitReply(text) {
  const parts = [];
  let rest = text;
  while (rest.length) {
    const open = rest.indexOf('[[');
    if (open === -1) { parts.push({ phrase: false, text: rest }); break; }
    if (open > 0) parts.push({ phrase: false, text: rest.slice(0, open) });
    const close = rest.indexOf(']]', open + 2);
    if (close === -1) { parts.push({ phrase: true, text: rest.slice(open + 2) }); break; } // still streaming
    parts.push({ phrase: true, text: rest.slice(open + 2, close) });
    rest = rest.slice(close + 2);
  }
  return parts.filter(part => part.text.trim() !== '' || !part.phrase);
}

const cleanForSpeech = text => text
  .replace(/\p{Extended_Pictographic}/gu, '')
  .replace(/[*_#`~]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

// Picks the installed voice that best matches an accent. Accents that share a locale
// (e.g. the Hindi regional accents) prefer different voices when the device has several.
function pickVoice(accent) {
  const voices = window.speechSynthesis?.getVoices?.() || [];
  const wanted = accent.locale.toLowerCase();
  const prefix = wanted.split('-')[0];
  const norm = v => v.lang.replace('_', '-').toLowerCase();
  const exact = voices.filter(v => norm(v) === wanted);
  const sameLanguage = voices.filter(v => norm(v).split('-')[0] === prefix);
  const pool = exact.length ? exact : sameLanguage;
  if (!pool.length) return { voice: null, poolSize: 0 };
  return { voice: pool[(accent.voiceSlot || 0) % pool.length], poolSize: pool.length };
}

function App() {
  const [topic, setTopic] = useState('Daily conversation');
  const [level, setLevel] = useState('Beginner');
  const [langSettings, setLangSettings] = useState(loadSavedSettings);
  const settings = useMemo(() => resolveSettings(langSettings), [langSettings]);
  const [messages, setMessages] = useState(() => makeStarter(resolveSettings(loadSavedSettings())));
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(true);
  const [notice, setNotice] = useState('');
  const [sessions, setSessions] = useState(0);
  const [showTopics, setShowTopics] = useState(false);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const recognitionRef = useRef(null);
  const messagesRef = useRef(messages);

  useEffect(() => { messagesRef.current = messages; }, [messages]);
  useEffect(() => {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(langSettings)); } catch {}
  }, [langSettings]);
  // Voices load asynchronously in most browsers; touching the list early lets them populate.
  useEffect(() => {
    window.speechSynthesis?.getVoices?.();
    return () => window.speechSynthesis?.cancel();
  }, []);
  // While the chat is still just the greeting, keep it in the chosen reply language.
  useEffect(() => {
    setMessages(current => current.length === 1 && current[0].starter ? makeStarter(settings) : current);
  }, [settings]);
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, busy]);

  const userTurnCount = messages.filter(m => m.role === 'user').length;

  function speak(text) {
    if (!('speechSynthesis' in window)) {
      setNotice('Speech playback is not supported in this browser.');
      return;
    }
    const synth = window.speechSynthesis;
    synth.cancel();

    // Same language: one voice. Different language: explanation in the reply language,
    // [[phrases]] in the practice language with the chosen accent.
    const pieces = settings.sameLanguage
      ? [{ phrase: false, text }]
      : splitReply(text);
    let missingVoiceFor = null;

    pieces.forEach(piece => {
      const spoken = cleanForSpeech(piece.text);
      if (!spoken) return;
      const accent = piece.phrase ? settings.accent : settings.replyAccent;
      const utterance = new SpeechSynthesisUtterance(spoken);
      const { voice } = pickVoice(accent);
      if (voice) utterance.voice = voice;
      else missingVoiceFor = missingVoiceFor || accent.locale;
      utterance.lang = voice ? voice.lang : accent.locale;
      utterance.rate = accent.rate ?? 0.96;
      utterance.pitch = accent.pitch ?? 1.03;
      synth.speak(utterance);
    });

    if (missingVoiceFor && (window.speechSynthesis.getVoices?.() || []).length) {
      setNotice(`No voice for “${missingVoiceFor}” is installed on this device, so a default voice may be used. Install the language voice in your system settings for the right accent.`);
    }
  }

  function toggleMic() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      setNotice('Voice typing is not supported here. Try Chrome or Edge, or type your message.');
      return;
    }
    if (micOn) {
      recognitionRef.current?.stop();
      setMicOn(false);
      return;
    }
    const recognition = new SpeechRecognition();
    recognition.lang = settings.accent.locale;
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => { setMicOn(true); setNotice('Listening… speak naturally.'); };
    recognition.onresult = event => {
      let finalText = '';
      let interimText = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) finalText += event.results[i][0].transcript;
        else interimText += event.results[i][0].transcript;
      }
      if (finalText) setDraft(previous => `${previous}${previous ? ' ' : ''}${finalText}`.trim());
      else if (interimText) setNotice(`Hearing: “${interimText}”`);
    };
    recognition.onerror = event => {
      setNotice(event.error === 'not-allowed'
        ? 'Microphone permission was blocked. Allow microphone access in your browser settings.'
        : `Microphone message: ${event.error}. You can still type below.`);
      setMicOn(false);
    };
    recognition.onend = () => { setMicOn(false); recognitionRef.current = null; };
    recognitionRef.current = recognition;
    try { recognition.start(); } catch { setMicOn(false); setNotice('Could not start the microphone. Please try again.'); }
  }

  async function sendMessage(event) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    setNotice('');
    setDraft('');
    const prior = messagesRef.current;
    const next = [...prior, { role: 'user', text }, { role: 'model', text: '', streaming: true }];
    setMessages(next);
    setBusy(true);
    try {
      const history = prior.filter(m => m.text && !m.starter).slice(-10).map(m => ({ role: m.role, text: m.text }));
      const answer = await streamChat({
        message: text,
        history,
        topic,
        level,
        practiceLanguage: settings.practice.name,
        accent: accentForAI(settings.practice, settings.accent),
        replyLanguage: settings.reply.name,
        replyAccent: accentForAI(settings.reply, settings.replyAccent)
      }, partial => {
        setMessages(current => current.map((m, i) =>
          i === current.length - 1 ? { role: 'model', text: partial, streaming: true } : m
        ));
      });
      setMessages(current => current.map((m, i) =>
        i === current.length - 1 ? { role: 'model', text: answer.trim() || 'Let’s try that again. Could you say a little more?', streaming: false } : m
      ));
      setSessions(s => s + 1);
      if (speakReplies && answer.trim()) speak(answer.trim());
    } catch (error) {
      setMessages(current => current.filter((m, i) => !(i === current.length - 1 && m.streaming)));
      setDraft(text);
      setNotice(error.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  const APPROX_NOTE = 'Browsers have no native voice for this regional accent. The AI adapts its wording and pronunciation tips to it, and the voice changes pace, pitch and (if your device has several) the voice itself.';

  function changePracticeLanguage(code) {
    const practice = getLanguage(code);
    window.speechSynthesis?.cancel();
    setLangSettings(prev => {
      const accentId = practice.accents[0].id;
      const next = { ...prev, practiceCode: code, accentId };
      // Keep the reply accent valid: follow the practice accent when replying in the same language.
      next.replyAccentId = defaultReplyAccentId(next);
      return next;
    });
    setNotice(`Practice language: ${practice.name}. Pick an accent below if you like.`);
  }

  function changeAccent(accentId) {
    window.speechSynthesis?.cancel();
    setLangSettings(prev => {
      const wasLinked = isSameLanguage(prev.practiceCode, prev.replyCode) && prev.replyAccentId === prev.accentId;
      return { ...prev, accentId, replyAccentId: wasLinked ? accentId : prev.replyAccentId };
    });
    const picked = settings.practice.accents.find(a => a.id === accentId);
    if (picked?.approximate) setNotice(APPROX_NOTE);
  }

  function changeReplyLanguage(replyCode) {
    window.speechSynthesis?.cancel();
    setLangSettings(prev => {
      const next = { ...prev, replyCode };
      next.replyAccentId = defaultReplyAccentId(next);
      return next;
    });
    setNotice(replyCode === SAME_AS_PRACTICE
      ? 'Replies will use your practice language.'
      : `Replies will now be written and spoken in ${getLanguage(replyCode).name}. Choose the voice accent below.`);
  }

  function changeReplyAccent(replyAccentId) {
    window.speechSynthesis?.cancel();
    setLangSettings(prev => ({ ...prev, replyAccentId }));
    const picked = replyAccentsFor(langSettings).find(a => a.id === replyAccentId);
    setNotice(picked?.approximate ? APPROX_NOTE : `AI voice accent: ${picked?.label}.`);
    // Let people hear the new accent straight away.
    if (picked) {
      const sample = settings.reply.greeting.replace('{lang}', settings.practice.name).split(/[.!?।]/)[0];
      setTimeout(() => speakSample(sample, picked), 50);
    }
  }

  // Short preview of an accent's voice (used when the reply accent dropdown changes).
  function speakSample(text, accent) {
    if (!('speechSynthesis' in window) || !speakReplies) return;
    const utterance = new SpeechSynthesisUtterance(cleanForSpeech(text));
    const { voice } = pickVoice(accent);
    if (voice) utterance.voice = voice;
    utterance.lang = voice ? voice.lang : accent.locale;
    utterance.rate = accent.rate ?? 0.96;
    utterance.pitch = accent.pitch ?? 1.03;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }

  function chooseTopic(name) {
    setTopic(name);
    setShowTopics(false);
    setNotice(`Topic set to ${name}. Start speaking or type a message!`);
  }

  function resetChat() {
    window.speechSynthesis?.cancel();
    setMessages(makeStarter(settings));
    setNotice('Fresh conversation started. Choose a topic and say hello!');
  }

  return (
    <div className="app-shell">
      <div className="ambient ambient-one" /><div className="ambient ambient-two" />


      <main className="layout">
        <aside className="sidebar">
          <div className="side-brand"><span className="side-brand-mark"><AudioLines size={28} /></span><div><strong>{settings.practice.name} Tutor</strong><small>Talk it out. Fix it fast.</small></div></div>
          <section className="side-section language-section" aria-label="Language settings">
            <label className="lang-field">
              <span className="side-label"><Languages size={14} /> I want to practice</span>
              <select value={settings.practice.code} onChange={e => changePracticeLanguage(e.target.value)} aria-label="Practice language">
                {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}{l.native !== l.name ? ` · ${l.native}` : ''}</option>)}
              </select>
            </label>
            <label className="lang-field">
              <span className="side-label"><AudioLines size={14} /> Accent</span>
              <select value={settings.accent.id} onChange={e => changeAccent(e.target.value)} aria-label={`${settings.practice.name} accent`}>
                {settings.practice.accents.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
            </label>
            <label className="lang-field">
              <span className="side-label"><Volume2 size={14} /> AI replies in (read &amp; heard)</span>
              <select value={langSettings.replyCode} onChange={e => changeReplyLanguage(e.target.value)} aria-label="Reply language">
                <option value={SAME_AS_PRACTICE}>Same as practice language</option>
                {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}{l.native !== l.name ? ` · ${l.native}` : ''}</option>)}
              </select>
            </label>
            <label className="lang-field">
              <span className="side-label"><AudioLines size={14} /> AI voice accent ({settings.reply.name})</span>
              <select value={settings.replyAccent.id} onChange={e => changeReplyAccent(e.target.value)} aria-label={`${settings.reply.name} reply accent`}>
                {settings.reply.accents.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
            </label>
          </section>
          <section className="side-section level-section">
            <div className="side-label">Level</div>
            <div className="level-pills">{['Beginner', 'Intermediate', 'Advanced'].map(item => <button key={item} className={level === item ? 'active' : ''} onClick={() => setLevel(item)}>{item}</button>)}</div>
          </section>
          <section className="side-section scenario-section">
            <div className="side-label">Scenario</div>
            <div className="scenario-pills">
              {[['Free conversation','Free conversation'],['Job interview','Job interview'],['Small talk','Small talk'],['Business meeting','Workplace English'],['Phone call','Daily conversation']].map(([label, value], i) => <button key={label} className={`scenario-pill scenario-${i} ${topic === value ? 'active' : ''}`} onClick={() => chooseTopic(value)}>{label}</button>)}
            </div>
            <button className={`speech-setting ${speakReplies ? 'checked' : ''}`} onClick={() => setSpeakReplies(v => !v)}><span className="fake-checkbox">{speakReplies ? '✓' : ''}</span> Read replies aloud</button>
          </section>
          <div className="sidebar-stats">
            <div><strong>{userTurnCount}</strong><span>turns</span></div>
            <div><strong>{messages.filter(m => m.role === 'model' && m.text && !m.streaming).length}</strong><span>fixes</span></div>
          </div>
          <button className="start-over" onClick={resetChat}><RotateCcw size={16} /> Start over</button>
          <div className="side-topics"><span>{topics.length} practice topics</span><button onClick={() => setShowTopics(v => !v)}><ChevronDown size={15} /> More topics</button></div>
          {showTopics && <div className="topic-menu side-topic-menu">{topics.map(t => <button key={t.name} onClick={() => chooseTopic(t.name)} className={topic === t.name ? 'active' : ''}><span>{t.icon}</span><span><b>{t.name}</b><small>{t.description}</small></span></button>)}</div>}
        </aside>
        <section className="chat-panel">
          <div className="chat-header">
            <div className="tutor-avatar"><Bot size={25} /><span className="avatar-status" /></div>
            <div className="tutor-title"><h2>Your {settings.practice.name} Tutor</h2><p><span className="green-dot" /> Patient, friendly & ready to help</p></div>
            <div className="chat-header-actions">
              <span className="model-chip"><span className="spark-mini">✦</span> AI TUTOR</span>
              <button className="icon-button" title="Clear conversation" onClick={resetChat}><RotateCcw size={17} /></button>
            </div>
          </div>

          <div className="conversation-meta"><span><BookOpen size={14} /> {topic}</span><span className="meta-divider" /><span><Sparkles size={14} /> {level} level</span><span className="meta-divider" /><span><Languages size={14} /> {settings.practice.name} · {settings.accent.label}</span><span className="meta-divider" /><span><Volume2 size={14} /> Replies in {settings.reply.name} · {settings.replyAccent.label}</span></div>
          <div className="message-list" ref={listRef}>
            <div className="date-divider"><span /> LET'S PRACTICE ENGLISH <span /></div>
            {messages.map((message, index) => (
              <div className={`message-row ${message.role === 'user' ? 'user-row' : 'tutor-row'}`} key={index}>
                {message.role === 'model' && <div className="message-avatar"><Bot size={16} /></div>}
                <div className={`message-content ${message.role === 'user' ? 'user-message' : 'tutor-message'}`}>
                  {message.role === 'model' && <div className="message-label">FLUENT <span>• AI TUTOR</span></div>}
                  <div className="message-text" dir="auto">{message.text ? (message.role === 'model' ? splitReply(message.text).map((part, i) => part.phrase ? <mark className="phrase" key={i}>{part.text}</mark> : <span key={i}>{part.text}</span>) : message.text) : (message.streaming ? <span className="typing-dots"><i /><i /><i /></span> : '')}</div>
                  {message.role === 'model' && message.text && !message.streaming && <button className="speak-message" onClick={() => speak(message.text)} title="Listen to this reply"><Volume2 size={13} /> Listen</button>}
                </div>
                {message.role === 'user' && <div className="user-avatar">YOU</div>}
              </div>
            ))}
            {busy && messages[messages.length - 1]?.text === '' && <div className="thinking-note"><span className="thinking-pulse" /> Fluent is thinking of a helpful reply…</div>}
          </div>

          {notice && <div className="notice" role="status"><CircleHelp size={15} /><span>{notice}</span><button onClick={() => setNotice('')} aria-label="Dismiss message">×</button></div>}
          <div className="composer-wrap">
            <div className="quick-prompts"><span>TRY SAYING</span>{['Teach me a phrase', 'Correct my English', 'Let’s role-play'].map((p, i) => <button key={p} disabled={busy} onClick={() => setDraft(p)}>{p}</button>)}</div>
            <form className="composer" onSubmit={sendMessage}>
              <button type="button" className={`mic-button ${micOn ? 'mic-active' : ''}`} onClick={toggleMic} title={micOn ? 'Stop listening' : 'Speak to type'} aria-label={micOn ? 'Stop microphone' : 'Start microphone'}>
                {micOn ? <MicOff size={20} /> : <Mic size={20} />}
              </button>
              <input ref={inputRef} value={draft} onChange={e => setDraft(e.target.value)} placeholder={micOn ? 'Listening… speak now' : `Type in ${settings.practice.name} or tap the mic to speak…`} dir="auto" lang={settings.accent.locale} disabled={busy} aria-label="Your message" />
              <button type="button" className={`voice-toggle ${speakReplies ? 'voice-enabled' : ''}`} onClick={() => setSpeakReplies(v => !v)} title={speakReplies ? 'Turn off spoken replies' : 'Toggle automatic spoken tutor replies'} aria-label="Toggle spoken replies">{speakReplies ? <Volume2 size={19} /> : <VolumeX size={19} />}</button>
              <button type="submit" className="send-button" disabled={!draft.trim() || busy} aria-label="Send message">{busy ? <span className="send-spinner" /> : <Send size={18} />}</button>
            </form>
            <div className="composer-foot"><span><Headphones size={13} /> Mic: Chrome/Edge · Tutor voice is ON by default</span><span>POWERED BY <b>GEMINI</b> <span className="footer-star">✦</span></span></div>
          </div>
        </section>
      </main>
      <footer className="page-footer"><span>© 2026 Fluent English Speaking</span><span>Practice a little. Progress a lot. <span className="footer-star">✦</span></span></footer>
    </div>
  );
}

export default App;
