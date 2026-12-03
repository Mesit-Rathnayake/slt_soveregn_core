import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  Mic,
  MicOff,
  Volume2,
  RotateCcw,
  Bot,
  User,
  ShieldCheck,
  Loader2,
  ArrowUpRight,
  MessageSquare,
  Plus,
  Trash2,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import MarkdownText from './MarkdownText.jsx';

const SEGMENT_PROMPTS = {
  Fibre: [
    'Show my account status',
    'Can you check my quota',
    'What Fibre packages are under Rs. 5,000?',
    'How do I restart or troubleshoot my router?',
  ],
  Broadband: [
    'Show my account status',
    'Can you check my quota',
    'What are the Unlimited LTE Flash packages?',
    'My 4G LTE broadband speed is slow, how do I fix it?',
  ],
  PEOTV: [
    'Show my account status',
    'What PEOTV channel packages are available?',
    'How do I troubleshoot PEOTV freezing or black screen?',
    'Log a fault ticket for my PEOTV Set-Top Box',
  ],
  Mobile: [
    'Show my account status',
    'Can you check my quota',
    'How do I take a Mobitel data loan (#170#)?',
    'How do I check eSIM compatibility (*#06#)?',
  ],
};

const QUICK_PROMPTS = {
  'New Customer': [
    'What Fibre packages are under Rs. 5,000?',
    'Show me unlimited packages with at least 100 Mbps speed',
    'What PEOTV channel packages are available?',
    'What documents do I need for a new connection?',
  ],
  staff: [
    'INCIDENT TICKET: INC-2026-1042 | AFFECTED NODE: SLT-CORE-PE-CMB-01 (172.16.45.128). BGP-5-ADJCHANGE link flapped 7 times. Optical Rx Power measured at -21.4 dBm.',
    'INCIDENT TICKET: INC-2026-1088 | AFFECTED NODE: SLT-METRO-AGG-KDY-02. OSPF neighbor stuck in EXSTART state. Local MTU 9198, peer MTU 1500.',
    'What Fibre packages are under Rs. 5,000?',
    'How do I restart or troubleshoot a GPON router with red LOS LED?',
  ],
};

export default function ChatView({
  userRole,
  accountNumber = '',
  serviceSegment = 'Fibre',
  authToken = '',
  messages,
  setMessages,
  sessionMemory,
  setSessionMemory,
}) {
  const isExistingCustomer = userRole === 'Existing Customer' && Boolean(accountNumber);

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [recording, setRecording] = useState(false);
  const [playingIdx, setPlayingIdx] = useState(null);

  // Saved Chat History (Existing Customers Only)
  const [savedSessions, setSavedSessions] = useState([]);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [historyOpen, setHistoryOpen] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const bottomRef = useRef(null);
  const recognitionRef = useRef(null);

  const authHeaders = (extra = {}) => ({
    ...extra,
    'X-User-Role': userRole,
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
  });

  const fetchSavedSessions = async () => {
    if (!isExistingCustomer) return;
    setLoadingHistory(true);
    try {
      const resp = await fetch(`/api/chats/${encodeURIComponent(accountNumber)}`, {
        headers: authHeaders(),
      });
      if (resp.ok) {
        const data = await resp.json();
        setSavedSessions(data.sessions || []);
      }
    } catch {
      // Keep UI usable even if history fetch temporarily fails
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    if (isExistingCustomer) {
      fetchSavedSessions();
    } else {
      setSavedSessions([]);
      setActiveSessionId(null);
    }
  }, [userRole, accountNumber, authToken]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  const loadSavedSession = async (sessionId) => {
    if (!isExistingCustomer || !sessionId) return;
    setLoading(true);
    try {
      const resp = await fetch(
        `/api/chats/${encodeURIComponent(accountNumber)}/${encodeURIComponent(sessionId)}`,
        { headers: authHeaders() }
      );
      if (resp.ok) {
        const data = await resp.json();
        setActiveSessionId(data.session_id);
        setMessages(data.messages || []);
        setSessionMemory(data.session_memory || {});
      }
    } finally {
      setLoading(false);
    }
  };

  const deleteSavedSession = async (e, sessionId) => {
    e.stopPropagation();
    if (!isExistingCustomer || !sessionId) return;
    try {
      const resp = await fetch(
        `/api/chats/${encodeURIComponent(accountNumber)}/${encodeURIComponent(sessionId)}`,
        { method: 'DELETE', headers: authHeaders() }
      );
      if (resp.ok) {
        setSavedSessions((prev) => prev.filter((s) => s.session_id !== sessionId));
        if (activeSessionId === sessionId) {
          setActiveSessionId(null);
          setMessages([]);
          setSessionMemory({});
        }
      }
    } catch {
      // Ignore transient error
    }
  };

  const prompts =
    userRole === 'Existing Customer'
      ? SEGMENT_PROMPTS[serviceSegment] || SEGMENT_PROMPTS.Fibre
      : QUICK_PROMPTS[userRole] || QUICK_PROMPTS.staff;

  const sendMessage = async (textOverride) => {
    const query = (textOverride ?? input).trim();
    if (!query || loading) return;

    setInput('');
    setLoading(true);

    const historyPayload = messages.map((m) => ({
      user_input: m.user_input,
      agent_response: m.agent_response,
    }));

    try {
      const headers = authHeaders({ 'Content-Type': 'application/json' });
      const resp = await fetch('/api/chat', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          user_input: query,
          user_role: userRole,
          service_segment: serviceSegment,
          account_id: isExistingCustomer ? accountNumber : null,
          session_id: isExistingCustomer ? activeSessionId : null,
          conversation_history: historyPayload,
          session_memory: sessionMemory,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.detail || `Server error (${resp.status})`);
      }
      const data = await resp.json();
      setMessages((prev) => [...prev, { user_input: query, agent_response: data }]);
      if (data.session_memory) {
        setSessionMemory(data.session_memory);
      }
      if (isExistingCustomer && data.chat_session_id) {
        setActiveSessionId(data.chat_session_id);
        fetchSavedSessions();
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          user_input: query,
          agent_response: {
            answer_markdown: `Could not reach the backend server: \`${err.message}\`. Make sure the FastAPI server is running on port 8000.`,
            key_points: [],
            redactions_applied: 0,
            mcp_tool_called: 'error',
            latency_ms: 0,
          },
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const toggleVoiceInput = () => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      alert('Your browser does not support Web Speech API voice input. Try Chrome or Edge.');
      return;
    }

    if (recording && recognitionRef.current) {
      recognitionRef.current.stop();
      setRecording(false);
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const transcript = event.results[0][0].transcript;
      setRecording(false);
      sendMessage(transcript);
    };
    recognition.onerror = () => setRecording(false);
    recognition.onend = () => setRecording(false);
    recognitionRef.current = recognition;
    setRecording(true);
    recognition.start();
  };

  const playVoice = async (text, idx) => {
    if (!text) return;
    setPlayingIdx(idx);
    try {
      const resp = await fetch('/api/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (resp.ok) {
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.onended = () => setPlayingIdx(null);
        await audio.play();
        return;
      }
    } catch {
      // Fall back to browser SpeechSynthesis
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.onend = () => setPlayingIdx(null);
      window.speechSynthesis.speak(utter);
    } else {
      setPlayingIdx(null);
    }
  };

  const resetChat = () => {
    setActiveSessionId(null);
    setMessages([]);
    setSessionMemory({});
  };

  return (
    <div className={isExistingCustomer ? 'chat-layout-with-history' : 'chat-layout-single'}>
      {isExistingCustomer && historyOpen && (
        <aside className="chat-history-sidebar" aria-label="Saved chats">
          <div className="chat-history-head">
            <span className="chat-history-label">// SAVED CHATS</span>
            <button
              type="button"
              className="btn btn-primary chat-new-btn"
              onClick={resetChat}
            >
              <Plus size={14} /> New Chat
            </button>
          </div>

          <div className="chat-history-list">
            {loadingHistory && savedSessions.length === 0 ? (
              <div className="chat-history-empty">Loading saved chats...</div>
            ) : savedSessions.length === 0 ? (
              <div className="chat-history-empty">
                Your support conversations will be saved automatically here.
              </div>
            ) : (
              savedSessions.map((sess) => (
                <div
                  key={sess.session_id}
                  role="button"
                  tabIndex={0}
                  className={`chat-history-item ${activeSessionId === sess.session_id ? 'active' : ''}`}
                  onClick={() => loadSavedSession(sess.session_id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') loadSavedSession(sess.session_id);
                  }}
                >
                  <MessageSquare size={14} className="chat-history-icon" />
                  <div className="chat-history-meta">
                    <div className="chat-history-title">{sess.title}</div>
                    <div className="chat-history-sub">
                      {sess.message_count} {sess.message_count === 1 ? 'turn' : 'turns'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="chat-delete-btn"
                    title="Delete chat"
                    onClick={(e) => deleteSavedSession(e, sess.session_id)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>
      )}

      <div className="chat-wrapper">
        <div className="chat-toolbar">
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            {isExistingCustomer && (
              <button
                type="button"
                className="btn btn-ghost"
                style={{ padding: '4px 6px' }}
                title={historyOpen ? 'Hide saved chats' : 'Show saved chats'}
                onClick={() => setHistoryOpen((v) => !v)}
              >
                {historyOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
              </button>
            )}
            <span className="live-pulse-dot" />
            <strong>SLTMobitel AI Assistant</strong>
            <span style={{ color: '#64748b', fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>
              // LIVE SUPPORT
            </span>
          </div>
          <button className="btn btn-ghost" onClick={resetChat}>
            <RotateCcw size={14} /> New Chat
          </button>
        </div>

        <div className="chat-messages">
          {messages.length === 0 ? (
            <div className="empty-state">
              <h3>How can I help you today?</h3>
              <p>
                {userRole === 'New Customer'
                  ? 'Explore Fibre, 4G LTE, and PEOTV packages, filter by budget or speed, or ask about SLTMobitel services.'
                  : 'Ask about packages, check your account overview, troubleshoot your router, or log a fault ticket. Your chats are saved automatically.'}
              </p>
              <div className="quick-grid">
                {prompts.map((p, idx) => (
                  <button key={idx} className="quick-chip" onClick={() => sendMessage(p)}>
                    <span>{p}</span>
                    <ArrowUpRight size={15} className="quick-chip-arrow" />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((turn, idx) => {
              const res = turn.agent_response;
              return (
                <React.Fragment key={idx}>
                  <div className="msg-row user">
                    <div className="avatar user">
                      <User size={16} />
                    </div>
                    <div className="bubble user">{turn.user_input}</div>
                  </div>

                  <div className="msg-row assistant">
                    <div className="avatar assistant">
                      <Bot size={16} />
                    </div>
                    <div className="bubble assistant">
                      {res.redactions_applied > 0 && (
                        <div className="privacy-pill">
                          <ShieldCheck size={13} /> Protected {res.redactions_applied} sensitive field(s)
                        </div>
                      )}

                      <MarkdownText text={res.answer_markdown} />

                      {res.key_points &&
                        res.key_points.length > 0 &&
                        res.has_enough_knowledge !== false &&
                        !(res.answer_markdown || '').includes('\n- ') && (
                          <ul className="key-points">
                            {res.key_points.map((kp, kIdx) => (
                              <li key={kIdx}>
                                <MarkdownText text={kp} />
                              </li>
                            ))}
                          </ul>
                        )}

                      {idx === messages.length - 1 &&
                        !loading &&
                        Array.isArray(res.suggested_followups) &&
                        res.suggested_followups.length > 0 && (
                          <div className="followup-chips">
                            {res.suggested_followups.map((chip, cIdx) => (
                              <button
                                key={`${chip}-${cIdx}`}
                                type="button"
                                className="followup-chip"
                                onClick={() => sendMessage(chip)}
                              >
                                {chip}
                              </button>
                            ))}
                          </div>
                        )}

                      {res.spoken_response && (
                        <div className="msg-meta" style={{ justifyContent: 'flex-end' }}>
                          <button
                            className="btn btn-ghost"
                            style={{ padding: '2px 8px', fontSize: '0.75rem' }}
                            onClick={() => playVoice(res.spoken_response, idx)}
                          >
                            <Volume2 size={13} /> {playingIdx === idx ? 'Playing...' : 'Listen'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </React.Fragment>
              );
            })
          )}

          {loading && (
            <div className="msg-row assistant">
              <div className="avatar assistant">
                <Loader2 size={16} className="spin" />
              </div>
              <div className="bubble assistant" aria-label="Assistant is typing">
                <div className="typing-dots">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        <form
          className="chat-input-bar"
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
        >
          <button
            type="button"
            className={`icon-btn ${recording ? 'recording' : ''}`}
            title="Voice Input"
            onClick={toggleVoiceInput}
          >
            {recording ? <MicOff size={18} /> : <Mic size={18} />}
          </button>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              recording
                ? 'Listening... speak now'
                : 'Ask about packages, router issues, or fault tickets...'
            }
            disabled={loading}
          />
          <button type="submit" className="icon-btn send" disabled={loading || !input.trim()}>
            <Send size={18} />
          </button>
        </form>
      </div>
    </div>
  );
}
