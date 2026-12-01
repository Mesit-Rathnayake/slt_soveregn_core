import React, { useState, useEffect } from 'react';
import {
  UserCheck,
  UserPlus,
  Wrench,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Mail,
  Smartphone,
  KeyRound,
  AlertTriangle,
  ShieldCheck,
  RefreshCw,
  Clock,
} from 'lucide-react';

function formatMMSS(totalSeconds) {
  const s = Math.max(0, Number(totalSeconds) || 0);
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export default function RoleGate({ onSelectRole }) {
  // 'landing' | 'existing-verify'
  const [pageView, setPageView] = useState('landing');

  // Existing Customer OTP Sign-In State
  const [connectionNumber, setConnectionNumber] = useState('');
  const [otpChannel, setOtpChannel] = useState('SMS');
  const [otpStep, setOtpStep] = useState('channel'); // 'channel' | 'otp'
  const [otpCode, setOtpCode] = useState('');
  const [otpMeta, setOtpMeta] = useState(null);
  const [contactPreview, setContactPreview] = useState(null);
  const [otpSecondsLeft, setOtpSecondsLeft] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [attemptsLeft, setAttemptsLeft] = useState(3);
  const [maxAttempts, setMaxAttempts] = useState(3);
  const [isLockedOut, setIsLockedOut] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState('');

  // Live 1-second tick for OTP submit timer & resend cooldown
  useEffect(() => {
    if (otpSecondsLeft <= 0 && resendCooldown <= 0) return;
    const id = setInterval(() => {
      setOtpSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(id);
  }, [otpSecondsLeft > 0, resendCooldown > 0]);

  // Technical Officer OTP Sign-In State
  const [officerStaffId, setOfficerStaffId] = useState('');
  const [officerChannel, setOfficerChannel] = useState('SMS');
  const [officerOtpStep, setOfficerOtpStep] = useState('request'); // 'request' | 'verify'
  const [officerOtpCode, setOfficerOtpCode] = useState('');
  const [officerOtpMeta, setOfficerOtpMeta] = useState(null);
  const [officerLoading, setOfficerLoading] = useState(false);
  const [officerError, setOfficerError] = useState('');

  const handleProceedToVerify = async (e) => {
    e.preventDefault();
    const cleaned = connectionNumber.replace(/\D/g, '');
    if (cleaned.length < 9 || cleaned.length > 11) {
      setAuthError('Please enter a valid 9 to 11 digit registered connection number (e.g. 0112456789).');
      return;
    }
    setAuthError('');
    setOtpStep('channel');
    setOtpCode('');
    setOtpMeta(null);
    setOtpSecondsLeft(0);
    setResendCooldown(0);
    setAttemptsLeft(3);
    setMaxAttempts(3);
    setIsLockedOut(false);
    setContactPreview(null);
    setPageView('existing-verify');
    try {
      const resp = await fetch(`/api/auth/contact-preview/${encodeURIComponent(cleaned)}`);
      if (resp.ok) {
        const preview = await resp.json();
        setContactPreview(preview);
      }
    } catch {
      // Non-blocking preview fetch
    }
  };

  const handleRequestOtp = async (e) => {
    if (e) e.preventDefault();
    setAuthError('');
    setAuthLoading(true);
    try {
      const resp = await fetch('/api/auth/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connection_number: connectionNumber.trim(),
          channel: otpChannel,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || 'Could not send OTP.');
      setOtpMeta(data);
      setOtpCode(data.demo_otp_code || '');
      setOtpSecondsLeft(Number(data.expires_in_seconds || 300));
      setResendCooldown(Number(data.resend_cooldown_seconds || 45));
      setAttemptsLeft(Number(data.attempts_remaining ?? data.max_attempts ?? 3));
      setMaxAttempts(Number(data.max_attempts || 3));
      setIsLockedOut(false);
      setContactPreview((prev) => ({
        ...(prev || {}),
        masked_mobile:
          data.masked_mobile ||
          (data.channel === 'SMS' ? data.masked_destination : prev?.masked_mobile),
        masked_email:
          data.masked_email ||
          (data.channel === 'EMAIL' ? data.masked_destination : prev?.masked_email),
      }));
      setOtpStep('otp');
    } catch (err) {
      setAuthError(err.message);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (otpSecondsLeft <= 0) {
      setAuthError('This OTP has expired. Please click Resend OTP to receive a new code.');
      return;
    }
    if (isLockedOut) {
      setAuthError('Too many failed attempts. Please wait before requesting a new OTP.');
      return;
    }
    setAuthError('');
    setAuthLoading(true);
    try {
      const resp = await fetch('/api/auth/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          connection_number: connectionNumber.trim(),
          otp_code: otpCode.trim(),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        const remHdr = resp.headers.get('X-OTP-Attempts-Remaining');
        const maxHdr = resp.headers.get('X-OTP-Max-Attempts');
        const lockedHdr = resp.headers.get('X-OTP-Locked-Out');
        const expHdr = resp.headers.get('X-OTP-Expired');
        if (remHdr !== null) setAttemptsLeft(Math.max(0, Number(remHdr)));
        if (maxHdr !== null) setMaxAttempts(Number(maxHdr) || 3);
        if (lockedHdr === 'true') setIsLockedOut(true);
        if (expHdr === 'true') setOtpSecondsLeft(0);
        throw new Error(data.detail || 'OTP verification failed.');
      }
      onSelectRole(
        'Existing Customer',
        data.connection_number,
        data.service_segment,
        data.profile?.customer_name,
        data.access_token || ''
      );
    } catch (err) {
      setAuthError(err.message);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleOfficerRequestOtp = async (e) => {
    e.preventDefault();
    setOfficerError('');
    setOfficerLoading(true);
    try {
      const resp = await fetch('/api/auth/officer/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          staff_id: officerStaffId.trim(),
          channel: officerChannel,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || 'Could not send officer OTP.');
      setOfficerOtpMeta(data);
      setOfficerOtpCode(data.demo_otp_code || '');
      setOfficerOtpStep('verify');
    } catch (err) {
      setOfficerError(err.message);
    } finally {
      setOfficerLoading(false);
    }
  };

  const handleOfficerVerifyOtp = async (e) => {
    e.preventDefault();
    setOfficerError('');
    setOfficerLoading(true);
    try {
      const resp = await fetch('/api/auth/officer/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          staff_id: officerStaffId.trim(),
          otp_code: officerOtpCode.trim(),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || 'Officer OTP verification failed.');
      onSelectRole(
        'Technical Officer',
        data.staff_id,
        'All',
        data.display_name,
        data.access_token || ''
      );
    } catch (err) {
      setOfficerError(err.message);
    } finally {
      setOfficerLoading(false);
    }
  };

  const renderHeader = () => (
    <>
      <div className="page-shapes" aria-hidden="true">
        <span className="shape shape-1" />
        <span className="shape shape-2" />
        <span className="shape shape-3" />
        <span className="shape shape-4" />
        <span className="shape shape-5" />
        <span className="shape shape-6" />
        <span className="shape shape-7" />
      </div>

      <div className="slt-utility-bar">
        <div className="slt-utility-links">
          <span>Personal</span>
          <span>Business</span>
          <span>MySLT Self-Care</span>
        </div>
        <span>24/7 Support Hotline: 1212 · Mobile: 1717</span>
      </div>

      <header className="gate-nav">
        <div className="slt-wordmark">
          <span className="slt-logo-icon">SLT</span>
          <span>
            SLT<span className="mobitel-text">MOBITEL</span>
          </span>
        </div>
        <span style={{ fontSize: '0.82rem', color: '#64748b', fontWeight: 500 }}>
          Digital Support &amp; Self-Care Portal
        </span>
      </header>
    </>
  );

  /* Dedicated Existing Customer Verification Page */
  if (pageView === 'existing-verify') {
    return (
      <div className="gate-page">
        {renderHeader()}

        <div className="verify-page-shell">
          <div className="verify-page-card">
            <div className="verify-card-top">
              <button
                type="button"
                className="verify-back-link"
                onClick={() => {
                  setPageView('landing');
                  setAuthError('');
                }}
              >
                <ArrowLeft size={15} /> Back to Portal
              </button>

              <div className="verify-stepper" aria-label="Verification progress">
                <span className={`verify-step-dot ${otpStep === 'channel' ? 'active' : 'done'}`}>
                  1. Method
                </span>
                <span className="verify-step-sep" />
                <span className={`verify-step-dot ${otpStep === 'otp' ? 'active' : ''}`}>
                  2. OTP Code
                </span>
              </div>
            </div>

            <div className="verify-card-header">
              <div className="role-icon-box green">
                <ShieldCheck size={20} />
              </div>
              <div>
                <h2>Verify Your Connection</h2>
                <p>
                  {otpStep === 'channel'
                    ? 'Choose where to receive your 6-digit verification code.'
                    : 'Enter the 6-digit verification code sent to your registered contact.'}
                </p>
              </div>
            </div>

            <div className="verify-number-chip">
              <span>
                Connection Number: <strong>{connectionNumber.trim()}</strong>
              </span>
              <button
                type="button"
                className="verify-change-btn"
                onClick={() => {
                  setPageView('landing');
                  setOtpStep('channel');
                  setAuthError('');
                }}
              >
                Change
              </button>
            </div>

            {authError && (
              <div className="alert-banner error" style={{ padding: '0.6rem 0.8rem', fontSize: '0.82rem' }}>
                <AlertTriangle size={15} /> {authError}
              </div>
            )}

            {otpStep === 'channel' ? (
              <form onSubmit={handleRequestOtp} className="verify-step-body">
                <div className="verify-channel-list">
                  <button
                    type="button"
                    className={`verify-channel-card ${otpChannel === 'SMS' ? 'selected' : ''}`}
                    onClick={() => setOtpChannel('SMS')}
                  >
                    <div className="verify-channel-icon">
                      <Smartphone size={20} />
                    </div>
                    <div className="verify-channel-info">
                      <strong>Verify via Phone Number (SMS)</strong>
                      <span>
                        {contactPreview?.masked_mobile
                          ? <>Send 6-digit OTP to <code>{contactPreview.masked_mobile}</code></>
                          : 'Send a 6-digit OTP to your registered mobile number'}
                      </span>
                    </div>
                    {otpChannel === 'SMS' && <CheckCircle2 size={18} className="verify-check-icon" />}
                  </button>

                  <button
                    type="button"
                    className={`verify-channel-card ${otpChannel === 'EMAIL' ? 'selected' : ''}`}
                    onClick={() => setOtpChannel('EMAIL')}
                  >
                    <div className="verify-channel-icon">
                      <Mail size={20} />
                    </div>
                    <div className="verify-channel-info">
                      <strong>Verify via Email Address</strong>
                      <span>
                        {contactPreview?.masked_email
                          ? <>Send 6-digit OTP to <code>{contactPreview.masked_email}</code></>
                          : 'Send a 6-digit OTP to your registered email address'}
                      </span>
                    </div>
                    {otpChannel === 'EMAIL' && <CheckCircle2 size={18} className="verify-check-icon" />}
                  </button>
                </div>

                <button type="submit" className="btn btn-green verify-submit-btn" disabled={authLoading}>
                  {authLoading ? 'Sending Verification Code...' : 'Send 6-Digit OTP'} <ArrowRight size={15} />
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="verify-step-body">
                <div className="alert-banner success" style={{ display: 'block', fontSize: '0.83rem' }}>
                  OTP sent via <strong>{otpMeta?.channel}</strong> to{' '}
                  <strong><code>{otpMeta?.masked_destination}</code></strong>.
                  {otpMeta?.demo_otp_code && (
                    <div style={{ marginTop: 4 }}>
                      Demo Verification Code: <strong><code>{otpMeta.demo_otp_code}</code></strong>
                    </div>
                  )}
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '0.5rem',
                    flexWrap: 'wrap',
                    padding: '0.55rem 0.8rem',
                    borderRadius: '9px',
                    background: 'rgba(6, 33, 71, 0.58)',
                    border: '1px solid rgba(77, 166, 255, 0.28)',
                    fontSize: '0.78rem',
                    fontFamily: 'var(--font-mono, monospace)',
                  }}
                >
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '0.35rem',
                      color: otpSecondsLeft <= 30 ? '#fca5a5' : '#e0f2fe',
                      fontWeight: 700,
                    }}
                  >
                    <Clock size={13} />
                    {otpSecondsLeft > 0
                      ? `Expires in ${formatMMSS(otpSecondsLeft)}`
                      : 'OTP Expired'}
                  </span>
                  <span
                    style={{
                      color: attemptsLeft <= 1 ? '#fca5a5' : '#93c5fd',
                      fontWeight: 700,
                    }}
                  >
                    Attempts left: {attemptsLeft} / {maxAttempts}
                  </span>
                </div>

                <div className="account-input-group" style={{ marginBottom: 0 }}>
                  <label htmlFor="otp-input">
                    <KeyRound size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                    Enter 6-Digit Verification Code
                  </label>
                  <input
                    id="otp-input"
                    className="otp-code-input"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="• • • • • •"
                    disabled={otpSecondsLeft <= 0 || isLockedOut}
                    autoFocus
                    required
                  />
                </div>

                <button
                  type="submit"
                  className="btn btn-green verify-submit-btn"
                  disabled={authLoading || otpSecondsLeft <= 0 || isLockedOut}
                >
                  {authLoading
                    ? 'Verifying...'
                    : isLockedOut
                    ? 'Temporarily Locked'
                    : otpSecondsLeft <= 0
                    ? 'OTP Expired'
                    : 'Verify & Sign In'}{' '}
                  <ArrowRight size={15} />
                </button>

                <div className="verify-otp-footer">
                  <button
                    type="button"
                    className="verify-text-action"
                    onClick={() => {
                      setOtpStep('channel');
                      setAuthError('');
                    }}
                  >
                    <ArrowLeft size={13} /> Switch SMS / Email
                  </button>
                  <button
                    type="button"
                    className="verify-text-action"
                    disabled={authLoading || resendCooldown > 0 || isLockedOut}
                    onClick={() => handleRequestOtp()}
                  >
                    <RefreshCw size={13} />{' '}
                    {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>

        <footer className="slt-footer">
          © SLTMobitel · Sri Lanka Telecom PLC · Fixed / Fibre / PEOTV: 1212 · Mobile: 1717
        </footer>
      </div>
    );
  }

  /* Main Landing Page */
  return (
    <div className="gate-page">
      {renderHeader()}

      <section className="gate-hero">
        <div className="gate-hero-content">
          <div className="gate-hero-tag">
            <span className="live-pulse-dot" /> SLTMobitel AI Core · Online
          </div>
          <h1>How can we help you today?</h1>
          <p>
            Enter your registered connection number to verify and access your account, billing, and
            fault tickets, or continue as a new customer to explore plans.
          </p>
        </div>
      </section>

      <div className="gate-body">
        <div className="gate-cards">
          {/* Existing Customer Card (Clean Entry -> Redirects to Verification Page) */}
          <div className="role-card subscriber">
            <div>
              <span className="role-card-eyebrow green">Subscriber Access</span>
              <div className="role-card-head">
                <div className="role-icon-box green">
                  <UserCheck size={18} />
                </div>
                <h2>Existing Customer</h2>
              </div>
              <p className="role-desc">
                Sign in with your registered connection number via SMS or Email OTP. Your service
                type is detected automatically.
              </p>

              <ul className="feature-list" style={{ marginBottom: '1.15rem' }}>
                <li>
                  <CheckCircle2 size={15} className="ok" /> View data quota, bill balance &amp; credit limit
                </li>
                <li>
                  <CheckCircle2 size={15} className="ok" /> Log &amp; track fault tickets with live updates
                </li>
                <li>
                  <CheckCircle2 size={15} className="ok" /> AI support tailored to your connection
                </li>
              </ul>

              {authError && (
                <div className="alert-banner error" style={{ padding: '0.55rem 0.75rem', fontSize: '0.8rem' }}>
                  <AlertTriangle size={15} /> {authError}
                </div>
              )}
            </div>

            <form onSubmit={handleProceedToVerify}>
              <div className="account-input-group">
                <label htmlFor="conn-input">Registered Connection Number</label>
                <input
                  id="conn-input"
                  type="text"
                  value={connectionNumber}
                  onChange={(e) => {
                    setConnectionNumber(e.target.value);
                    if (authError) setAuthError('');
                  }}
                  placeholder="e.g. 0112456789"
                  required
                />
              </div>

              <button type="submit" className="btn btn-green">
                Verify <ArrowRight size={15} />
              </button>
            </form>
          </div>

          {/* New Customer Card (Unchanged flow, Hallmark typography) */}
          <div className="role-card visitor">
            <div>
              <span className="role-card-eyebrow blue">Explore Plans</span>
              <div className="role-card-head">
                <div className="role-icon-box blue">
                  <UserPlus size={18} />
                </div>
                <h2>New Customer</h2>
              </div>
              <p className="role-desc">
                Looking for a new Fibre, 4G LTE Broadband, PEOTV, or SLT Mobitel plan?
              </p>
              <ul className="feature-list">
                <li>
                  <CheckCircle2 size={15} className="ok" /> Compare Fibre, 4G LTE &amp; PEOTV packages
                </li>
                <li>
                  <CheckCircle2 size={15} className="ok" /> Filter plans by monthly budget &amp; speed
                </li>
                <li>
                  <CheckCircle2 size={15} className="ok" /> Instant answers on USSD codes &amp; setup
                </li>
              </ul>
            </div>
            <button
              className="btn btn-primary"
              onClick={() => onSelectRole('New Customer', '', 'Fibre', '', '')}
            >
              Continue to Assistant <ArrowRight size={15} />
            </button>
          </div>
        </div>

        {/* Technical Officer OTP Verification Panel */}
        <div className="staff-panel" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
            <div className="staff-panel-left">
              <div className="role-icon-box amber">
                <Wrench size={17} />
              </div>
              <div>
                <strong style={{ fontSize: '0.92rem' }}>Technical Officer Portal</strong>
                <div style={{ fontSize: '0.77rem', color: '#64748b' }}>
                  Verify your registered SLT Staff ID via SMS or Email OTP to review &amp; manage fault tickets
                </div>
              </div>
            </div>
          </div>

          {officerError && (
            <div className="alert-banner error" style={{ marginBottom: 0, padding: '0.55rem 0.75rem', fontSize: '0.8rem' }}>
              <AlertTriangle size={15} /> {officerError}
            </div>
          )}

          {officerOtpStep === 'request' ? (
            <form onSubmit={handleOfficerRequestOtp} className="staff-panel-controls" style={{ width: '100%' }}>
              <input
                type="text"
                className="staff-input"
                value={officerStaffId}
                onChange={(e) => setOfficerStaffId(e.target.value)}
                placeholder="Enter SLT Staff ID (e.g. TO-101)"
                required
              />
              <div style={{ display: 'inline-flex', gap: 6 }}>
                <button
                  type="button"
                  className={`segment-pill ${officerChannel === 'SMS' ? 'active' : ''}`}
                  onClick={() => setOfficerChannel('SMS')}
                >
                  <Smartphone size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  SMS
                </button>
                <button
                  type="button"
                  className={`segment-pill ${officerChannel === 'EMAIL' ? 'active' : ''}`}
                  onClick={() => setOfficerChannel('EMAIL')}
                >
                  <Mail size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
                  Email
                </button>
              </div>
              <button type="submit" className="btn btn-amber" disabled={officerLoading}>
                {officerLoading ? 'Sending OTP...' : 'Send Officer OTP'} <ArrowRight size={14} />
              </button>
            </form>
          ) : (
            <form onSubmit={handleOfficerVerifyOtp} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="alert-banner success" style={{ marginBottom: 0, display: 'block', fontSize: '0.8rem' }}>
                Officer OTP sent via <strong>{officerOtpMeta?.channel}</strong> to{' '}
                <code>{officerOtpMeta?.masked_destination}</code>.
                {officerOtpMeta?.demo_otp_code && (
                  <span style={{ marginLeft: 8 }}>
                    Code: <strong><code>{officerOtpMeta.demo_otp_code}</code></strong>
                  </span>
                )}
              </div>
              <div className="staff-panel-controls" style={{ width: '100%' }}>
                <input
                  type="text"
                  maxLength={6}
                  value={officerOtpCode}
                  onChange={(e) => setOfficerOtpCode(e.target.value)}
                  placeholder="Enter 6-digit Officer OTP"
                  required
                  style={{
                    flex: '1 1 180px',
                    padding: '9px 12px',
                    border: '1px solid #cbd5e1',
                    borderRadius: 9,
                    fontSize: '0.88rem',
                  }}
                />
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => {
                    setOfficerOtpStep('request');
                    setOfficerError('');
                  }}
                >
                  Back
                </button>
                <button type="submit" className="btn btn-amber" disabled={officerLoading}>
                  {officerLoading ? 'Verifying...' : 'Verify & Sign In'} <ArrowRight size={14} />
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      <footer className="slt-footer">
        © SLTMobitel · Sri Lanka Telecom PLC · Fixed / Fibre / PEOTV: 1212 · Mobile: 1717
      </footer>
    </div>
  );
}
