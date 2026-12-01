import React, { useState, useEffect } from 'react';
import {
  Activity,
  Ticket,
  Search,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  ArrowRight,
  ArrowLeft,
  ClipboardCheck,
  Wrench,
  MapPin,
  Database,
  Receipt,
  Layers,
  RefreshCw,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import MarkdownText from './MarkdownText.jsx';

function getArcColor(pct) {
  if (pct <= 15) return { stroke: '#ef4444', soft: 'rgba(239, 68, 68, 0.16)', label: 'Low' };
  if (pct <= 40) return { stroke: '#f59e0b', soft: 'rgba(245, 158, 11, 0.16)', label: 'Moderate' };
  return { stroke: '#50b848', soft: 'rgba(80, 184, 72, 0.16)', label: 'Healthy' };
}

const CATEGORY_THEME = {
  'Main Package': { from: '#50b848', to: '#22d3ee', tint: 'rgba(80, 184, 72, 0.10)', ink: '#2f8f2a', tag: 'Main' },
  'Data Add-On': { from: '#7c3aed', to: '#c084fc', tint: 'rgba(124, 58, 237, 0.09)', ink: '#6d28d9', tag: 'Add-On' },
  'Extra GB': { from: '#0056a4', to: '#06b6d4', tint: 'rgba(0, 86, 164, 0.09)', ink: '#0056a4', tag: 'Extra' },
  'Bonus Data': { from: '#f59e0b', to: '#f97316', tint: 'rgba(245, 158, 11, 0.11)', ink: '#c2410c', tag: 'Bonus' },
  'Free Data': { from: '#10b981', to: '#14b8a6', tint: 'rgba(16, 185, 129, 0.10)', ink: '#047857', tag: 'Free' },
};

function themeFor(category) {
  return CATEGORY_THEME[category] || CATEGORY_THEME['Extra GB'];
}

let gaugeIdSeq = 0;

function ArcGauge({
  pct = 0,
  size = 196,
  strokeWidth = 14,
  valueLabel = '',
  subLabel = '',
  compact = false,
  from = '#50b848',
  to = '#22d3ee',
  dark = false,
}) {
  const [gid] = useState(() => `arcg-${++gaugeIdSeq}`);
  const safePct = Math.max(0, Math.min(100, Number(pct) || 0));
  const r = (size - strokeWidth) / 2;
  const cx = size / 2;
  const cy = size / 2;
  const circumference = 2 * Math.PI * r;
  const arcLength = circumference * (240 / 360); // 240-degree open arc
  const dashOffset = arcLength * (1 - safePct / 100);
  const empty = safePct <= 0.5;
  const startColor = empty ? '#ef4444' : from;
  const endColor = empty ? '#f87171' : to;

  return (
    <div className="arc-gauge-wrap" style={{ width: size, height: size * 0.86 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="arc-gauge-svg">
        <defs>
          <linearGradient id={gid} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={startColor} />
            <stop offset="100%" stopColor={endColor} />
          </linearGradient>
        </defs>
        <g transform={`rotate(150 ${cx} ${cy})`}>
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke={empty ? 'rgba(239, 68, 68, 0.22)' : dark ? 'rgba(255, 255, 255, 0.14)' : 'rgba(14, 42, 71, 0.08)'}
            strokeWidth={strokeWidth}
            strokeDasharray={`${arcLength} ${circumference}`}
            strokeLinecap="round"
          />
          {!empty && (
            <circle
              cx={cx}
              cy={cy}
              r={r}
              fill="none"
              stroke={`url(#${gid})`}
              strokeWidth={strokeWidth}
              strokeDasharray={`${arcLength} ${circumference}`}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
              className={dark ? 'arc-glow' : ''}
              style={{ transition: 'stroke-dashoffset 0.9s cubic-bezier(0.22, 1, 0.36, 1)' }}
            />
          )}
        </g>
      </svg>
      <div className={`arc-gauge-center ${compact ? 'compact' : ''} ${dark ? 'dark' : ''}`}>
        <div className="arc-gauge-value">{valueLabel}</div>
        {subLabel && <div className="arc-gauge-sub">{subLabel}</div>}
      </div>
    </div>
  );
}

const FAULT_CATEGORIES = {
  Fibre: [
    'Red LOS / Blinking PON LED',
    'No Internet / Complete Outage',
    'Slow Speed / High Latency',
    'Frequent Disconnections',
    'Wi-Fi / Router Hardware Issue',
    'External Fibre Drop Wire Damage',
  ],
  '4G LTE': [
    'No Signal / Red Signal Light',
    'Slow Speed / High Latency',
    'Frequent Disconnections',
    'SIM / Router Hardware Issue',
  ],
  PEOTV: [
    'No Signal / Black Screen',
    'Channel Freezing / Pixelation',
    'Set-Top Box (STB) / Remote Fault',
    'Audio / Video Sync Issue',
  ],
  'Copper Voice': [
    'No Dial Tone / Dead Line',
    'Static / Noise on Line',
    'Unable to Make or Receive Calls',
    'External Drop Wire Damage',
  ],
  Mobile: [
    'No Mobile Signal / SIM Error',
    'Slow 4G Mobile Data',
    'VoLTE / Call Drop Issue',
    'eSIM / Roaming Activation Issue',
  ],
};

const SEGMENT_TO_SERVICE = {
  Fibre: 'Fibre',
  Broadband: '4G LTE',
  PEOTV: 'PEOTV',
  Mobile: 'Mobile',
  'SLT Mobitel': 'Mobile',
};

const LED_OPTIONS = [
  'LOS Red (Solid or Blinking)',
  'PON Blinking Green',
  'All Lights Green (No Internet)',
  'WLAN / Wi-Fi LED Off',
  'Power LED Off / Router Not Turning On',
  'Not Applicable (PEOTV / Voice)',
];

export default function AccountTicketsView({ userRole, accountNumber, serviceSegment = 'Fibre', authToken = '' }) {
  const authHeaders = (extra = {}) => ({
    ...extra,
    'X-User-Role': userRole,
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
  });
  const initialSvc = SEGMENT_TO_SERVICE[serviceSegment] || 'Fibre';
  const [profile, setProfile] = useState(null);
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [error, setError] = useState('');
  const [subTab, setSubTab] = useState('overview'); // 'overview' | 'report' | 'track'

  // 3-Step Fault Ticket Wizard State
  const [step, setStep] = useState(1);
  const [serviceType, setServiceType] = useState(initialSvc);
  const [faultCategory, setFaultCategory] = useState(
    (FAULT_CATEGORIES[initialSvc] || FAULT_CATEGORIES.Fibre)[0]
  );
  const [ledStatus, setLedStatus] = useState(LED_OPTIONS[0]);
  const [impactLevel, setImpactLevel] = useState('High (Household Outage)');
  const [affectedDevices, setAffectedDevices] = useState('All Devices (Wi-Fi & Ethernet)');
  const [issueStarted, setIssueStarted] = useState('Today');
  const [routerRestarted, setRouterRestarted] = useState(true);
  const [cablesChecked, setCablesChecked] = useState(true);

  const [issueDesc, setIssueDesc] = useState('');
  const [contactName, setContactName] = useState('Kasun Perera');
  const [contactNum, setContactNum] = useState('071 234 5678');
  const [serviceAddress, setServiceAddress] = useState('No. 42, Galle Road, Colombo 03');
  const [visitSlot, setVisitSlot] = useState('Morning (08:00 - 12:00)');

  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [ticketConfirmation, setTicketConfirmation] = useState(null);

  // Ticket Status Lookup
  const [lookupId, setLookupId] = useState('FLT-2026-1042');
  const [lookupResult, setLookupResult] = useState(null);
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [addonTab, setAddonTab] = useState('extra_gb'); // 'extra_gb' | 'vas'
  const [pinnedBucketIdx, setPinnedBucketIdx] = useState(null);
  const [openDrawer, setOpenDrawer] = useState(null); // 'services' | 'billing' | 'addons' | null

  const loadProfile = async (forceRefresh = false) => {
    setLoadingProfile(true);
    setError('');
    try {
      const qs = forceRefresh ? '?refresh=true' : '';
      const resp = await fetch(
        `/api/account/${encodeURIComponent(accountNumber || '0112456789')}${qs}`,
        { headers: authHeaders() }
      );
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        throw new Error(err.detail || 'Unable to fetch account profile.');
      }
      const data = await resp.json();
      setProfile(data);
      if (data.customer_name) setContactName(data.customer_name);
      if (data.telephone_number) setContactNum(data.telephone_number);
      if (data.service_address) setServiceAddress(data.service_address);
      const mapped = SEGMENT_TO_SERVICE[data.service_segment] || 'Fibre';
      setServiceType(mapped);
      setFaultCategory((FAULT_CATEGORIES[mapped] || FAULT_CATEGORIES.Fibre)[0]);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingProfile(false);
    }
  };

  useEffect(() => {
    const mapped = SEGMENT_TO_SERVICE[serviceSegment] || 'Fibre';
    setServiceType(mapped);
    setFaultCategory((FAULT_CATEGORIES[mapped] || FAULT_CATEGORIES.Fibre)[0]);
    loadProfile();
  }, [userRole, accountNumber, serviceSegment]);

  const handleServiceChange = (newService) => {
    setServiceType(newService);
    const cats = FAULT_CATEGORIES[newService] || FAULT_CATEGORIES.Fibre;
    setFaultCategory(cats[0]);
  };

  const goToStep2 = () => {
    setFormError('');
    setStep(2);
  };

  const goToStep3 = () => {
    if (issueDesc.trim().length < 15) {
      setFormError('Please provide a detailed description (at least 15 characters) so our technician can diagnose the fault accurately.');
      return;
    }
    if (!contactNum.trim() || !serviceAddress.trim()) {
      setFormError('Please provide both a contact mobile number and service premises address.');
      return;
    }
    setFormError('');
    setStep(3);
  };

  const estimatedCritical =
    `${issueDesc} ${faultCategory} ${ledStatus}`.toLowerCase().match(/(los|red|outage|down|cut|no connection|dead)/) ||
    impactLevel.toLowerCase().includes('critical');

  const handleSubmitTicket = async () => {
    setSubmitting(true);
    setTicketConfirmation(null);
    setFormError('');
    try {
      const fullDescription = cablesChecked
        ? `${issueDesc.trim()} (Pre-check: Power & line cables verified tightly connected)`
        : issueDesc.trim();

      const resp = await fetch('/api/tickets', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          account_number: accountNumber || 'SLT-ACC-0112456789',
          service_type: serviceType,
          fault_category: faultCategory,
          led_status: ledStatus,
          router_restarted: routerRestarted,
          affected_devices: affectedDevices,
          issue_started: issueStarted,
          impact_level: impactLevel,
          issue_description: fullDescription,
          contact_name: contactName.trim(),
          contact_number: contactNum.trim(),
          service_address: serviceAddress.trim(),
          preferred_visit_slot: visitSlot,
          user_role: userRole,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.detail || 'Failed to log fault ticket.');
      }
      setTicketConfirmation(data);
      setLookupId(data.ticket_id);
      setIssueDesc('');
      setStep(1);
      loadProfile();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleTrackTicket = async (e) => {
    e.preventDefault();
    if (!lookupId.trim()) return;
    try {
      const resp = await fetch(`/api/tickets/${encodeURIComponent(lookupId.trim())}`, {
        headers: { 'X-User-Role': userRole },
      });
      const data = await resp.json();
      setLookupResult(data);
    } catch (err) {
      setLookupResult({ found: false, summary_markdown: err.message });
    }
  };

  if (loadingProfile) {
    return <div className="panel-card">Loading account overview...</div>;
  }

  if (error) {
    return (
      <div className="alert-banner error">
        <AlertTriangle size={18} />
        <span>{error}</span>
      </div>
    );
  }

  const dataBuckets = Array.isArray(profile?.data_buckets) ? profile.data_buckets : [];
  const primaryBucket =
    dataBuckets.find((b) => b.is_primary) ||
    dataBuckets[0] || {
      category: 'Main Package',
      name:
        typeof profile?.subscribed_package === 'string' && !profile.subscribed_package.trim().startsWith('{')
          ? profile.subscribed_package.split('(')[0].trim()
          : 'Primary Quota',
      remaining: Number(profile?.data_remaining_gb || 0),
      limit: Number(profile?.data_total_gb || 0),
      used: Math.max(0, Number(profile?.data_total_gb || 0) - Number(profile?.data_remaining_gb || 0)),
      unit: profile?.quota_unit || 'GB',
      expiry_date: '',
    };
  const secondaryBuckets = dataBuckets.filter((b) => b !== primaryBucket);
  const dataPct =
    primaryBucket.limit > 0
      ? Math.min(100, Math.max(0, Math.round((Number(primaryBucket.remaining) / Number(primaryBucket.limit)) * 100)))
      : 0;
  const primaryTone = getArcColor(dataPct);
  const poolSegments = [primaryBucket, ...secondaryBuckets]
    .filter((b) => Number(b.remaining) > 0)
    .map((b) => {
      const t = themeFor(b === primaryBucket ? 'Main Package' : b.category);
      return { name: b === primaryBucket ? 'Main' : b.name, remaining: Number(b.remaining), from: t.from, to: t.to };
    });
  const totalAvailable = poolSegments.reduce((s, x) => s + x.remaining, 0);
  const totalPool = [primaryBucket, ...secondaryBuckets].length > 1 ? totalAvailable : 0;
  const planTitle =
    typeof profile?.subscribed_package === 'string' && !profile.subscribed_package.trim().startsWith('{')
      ? profile.subscribed_package.split('(')[0].replace(/_/g, ' ').trim()
      : 'SLTMobitel Active Plan';
  const rawBalance = Number(profile?.current_balance_rs || 0);
  const isCreditBalance = rawBalance < 0;
  const activeServices = Array.isArray(profile?.active_services) ? profile.active_services : [];
  const billCycles = Array.isArray(profile?.billing_summary?.cycles) ? profile.billing_summary.cycles : [];
  const extraGbOffers = Array.isArray(profile?.available_extra_gb) ? profile.available_extra_gb : [];
  const vasOffers = Array.isArray(profile?.available_vas_bundles) ? profile.available_vas_bundles : [];
  const toggleDrawer = (key) => setOpenDrawer((prev) => (prev === key ? null : key));

  return (
    <div>
      {/* Clean Sub-Navigation to Avoid Long Page Clutter */}
      <div className="subtabs" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
          <button
            className={`subtab ${subTab === 'overview' ? 'active' : ''}`}
            onClick={() => setSubTab('overview')}
          >
            <Activity size={15} /> Account &amp; Tickets
          </button>
          <button
            className={`subtab ${subTab === 'report' ? 'active' : ''}`}
            onClick={() => setSubTab('report')}
          >
            <Ticket size={15} /> Report a Fault
          </button>
          <button
            className={`subtab ${subTab === 'track' ? 'active' : ''}`}
            onClick={() => setSubTab('track')}
          >
            <Search size={15} /> Track Ticket ID
          </button>
        </div>
        <button
          type="button"
          className="subtab"
          onClick={() => loadProfile(true)}
          title="Refresh latest account details"
        >
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {/* TIER 1: Hero Primary Quota Glass Card + Account & Billing Summary */}
      {subTab === 'overview' && profile && (
        <section className="quota-hero-glass">
          <span className="hero-orb hero-orb-a" aria-hidden="true" />
          <span className="hero-orb hero-orb-b" aria-hidden="true" />
          <div className="quota-hero-left">
            <div className="quota-hero-eyebrow">
              <span className="live-pulse-dot" />
              <span>Primary Data Quota · {profile.service_segment || serviceSegment}</span>
              <span
                className="quota-health-pill"
                style={{ background: primaryTone.soft, color: primaryTone.stroke, borderColor: primaryTone.stroke }}
              >
                {dataPct}% left · {primaryTone.label}
              </span>
            </div>

            <div className="quota-hero-gauge-row">
              <ArcGauge
                pct={dataPct}
                size={212}
                strokeWidth={16}
                valueLabel={`${primaryBucket.remaining} ${primaryBucket.unit}`}
                subLabel={`of ${primaryBucket.limit} ${primaryBucket.unit}`}
                from="#50b848"
                to="#22d3ee"
                dark
              />

              <div className="quota-hero-breakdown">
                <div className="quota-plan-heading">{planTitle}</div>
                {primaryBucket.expiry_date && (
                  <div className="quota-expiry-line">Renews / Valid until: <strong>{primaryBucket.expiry_date}</strong></div>
                )}

                <div className="quota-metric-strip">
                  <div className="quota-metric-cell">
                    <span>Remaining</span>
                    <strong style={{ color: dataPct <= 15 ? '#fca5a5' : '#86efac' }}>
                      {primaryBucket.remaining} {primaryBucket.unit}
                    </strong>
                  </div>
                  <div className="quota-metric-cell">
                    <span>Used</span>
                    <strong>
                      {Number(primaryBucket.used || 0).toFixed(1)} {primaryBucket.unit}
                    </strong>
                  </div>
                  <div className="quota-metric-cell">
                    <span>Total Limit</span>
                    <strong>
                      {primaryBucket.limit} {primaryBucket.unit}
                    </strong>
                  </div>
                </div>

                {totalPool > 0 && (
                  <div className="pool-bar-block">
                    <div className="pool-bar-head">
                      <span>Total data available</span>
                      <strong>{totalAvailable.toFixed(1)} GB</strong>
                    </div>
                    <div className="pool-bar">
                      {poolSegments.map((s, i) => (
                        <span
                          key={`${s.name}-${i}`}
                          className="pool-seg"
                          title={`${s.name}: ${s.remaining} GB left`}
                          style={{
                            width: `${(s.remaining / totalAvailable) * 100}%`,
                            background: `linear-gradient(90deg, ${s.from}, ${s.to})`,
                          }}
                        />
                      ))}
                    </div>
                    <div className="pool-legend">
                      {poolSegments.map((s, i) => (
                        <span key={`lg-${s.name}-${i}`}>
                          <i style={{ background: s.from }} /> {s.name} · {s.remaining} GB
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="quota-hero-right">
            <div className="hero-side-block">
              <span className="hero-side-label">Account &amp; Subscriber</span>
              <div className="hero-side-id">{profile.account_id}</div>
              <div className="hero-side-sub">
                {profile.customer_name} ·{' '}
                <strong style={{ color: '#86efac' }}>{profile.connection_status}</strong>
              </div>
            </div>

            <div className="hero-side-divider" />

            <div className="hero-side-block">
              <span className="hero-side-label">Current Bill &amp; Balance</span>
              <div className="hero-side-bill" style={isCreditBalance ? { color: '#86efac' } : undefined}>
                {isCreditBalance
                  ? `Rs. ${Math.abs(rawBalance).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Credit`
                  : `Rs. ${rawBalance.toLocaleString()}`}
              </div>
              <div className="hero-side-sub">
                {isCreditBalance && (
                  <span className="hero-credit-badge">PAID IN ADVANCE</span>
                )}
                Billed: <strong>{profile.bill_due_date}</strong>
                {Number(profile.last_payment_rs) > 0
                  ? ` · Last Paid: Rs. ${Number(profile.last_payment_rs).toLocaleString()}`
                  : profile.is_mock_data
                  ? ` · Avail. Credit: Rs. ${Number(profile.available_credit_rs || 0).toLocaleString()}`
                  : ''}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TIER 2: Secondary Quotas & Individual Add-Ons (Partially Hidden -> Full Reveal on Hover or Click) */}
      {subTab === 'overview' && profile && secondaryBuckets.length > 0 && (
        <section className="quota-secondary-section">
          <div className="section-mini-header">
            <h3>
              <Database size={16} /> Add-Ons, Extra GB &amp; Bonus Quotas ({secondaryBuckets.length})
            </h3>
            <span className="section-mini-hint">Hover or click any card to inspect full breakdown</span>
          </div>

          <div className="quota-peek-grid">
            {secondaryBuckets.map((b, idx) => {
              const pct = b.limit > 0 ? Math.min(100, Math.max(0, Math.round((b.remaining / b.limit) * 100))) : 0;
              const tone = getArcColor(pct);
              const theme = themeFor(b.category);
              const isPinned = pinnedBucketIdx === idx;
              return (
                <div
                  key={`${b.category}-${b.name}-${idx}`}
                  role="button"
                  tabIndex={0}
                  className={`quota-peek-card ${isPinned ? 'expanded' : ''}`}
                  style={{
                    '--cat-from': theme.from,
                    '--cat-to': theme.to,
                    '--cat-tint': theme.tint,
                    '--cat-ink': theme.ink,
                  }}
                  onClick={() => setPinnedBucketIdx(isPinned ? null : idx)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setPinnedBucketIdx(isPinned ? null : idx);
                    }
                  }}
                >
                  <div className="quota-peek-summary">
                    <ArcGauge
                      pct={pct}
                      size={68}
                      strokeWidth={7}
                      valueLabel={`${pct}%`}
                      compact
                      from={theme.from}
                      to={theme.to}
                    />
                    <div className="quota-peek-head">
                      <span className="quota-peek-cat">{theme.tag}</span>
                      <div className="quota-peek-name" title={b.name}>{b.name}</div>
                      <div className="quota-peek-short">
                        <strong style={{ color: pct <= 0 ? '#ef4444' : theme.ink }}>{b.remaining} {b.unit}</strong>
                        <span> / {b.limit} {b.unit}</span>
                      </div>
                    </div>
                  </div>

                  <div className="quota-peek-reveal">
                    <div className="quota-peek-stats">
                      <div>
                        <span>Used</span>
                        <strong>{b.used} {b.unit}</strong>
                      </div>
                      <div>
                        <span>Remaining</span>
                        <strong style={{ color: pct <= 0 ? '#ef4444' : theme.ink }}>{b.remaining} {b.unit}</strong>
                      </div>
                      <div>
                        <span>Total</span>
                        <strong>{b.limit} {b.unit}</strong>
                      </div>
                    </div>
                    <div className="progress-track" style={{ margin: '0.5rem 0 0.35rem' }}>
                      <div
                        className="progress-fill"
                        style={{ width: `${pct}%`, background: `linear-gradient(90deg, ${theme.from}, ${theme.to})` }}
                      />
                    </div>
                    <div className="quota-peek-expiry">
                      {b.expiry_date ? <>Valid until <strong>{b.expiry_date}</strong></> : <>Status: <strong>{tone.label}</strong></>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* TIER 3: Progressive-Disclosure Glass Drawers (Billing History, Services, Available Add-Ons) */}
      {subTab === 'overview' && profile && (billCycles.length > 0 || activeServices.length > 0 || extraGbOffers.length > 0 || vasOffers.length > 0) && (
        <div className="glass-drawer-stack">
          {billCycles.length > 0 && (
            <div className={`glass-drawer-card ${openDrawer === 'billing' ? 'open' : ''}`}>
              <button type="button" className="glass-drawer-trigger" onClick={() => toggleDrawer('billing')}>
                <span className="glass-drawer-title">
                  <Receipt size={16} /> Billing History &amp; Payments
                  <span className="glass-count-pill">{billCycles.length} cycles</span>
                </span>
                {openDrawer === 'billing' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
              {openDrawer === 'billing' && (
                <div className="glass-drawer-body">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Bill Month</th>
                        <th>Bill Value (Rs.)</th>
                        <th>Payments (Rs.)</th>
                        <th>Outstanding (Rs.)</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {billCycles.map((c, idx) => (
                        <tr key={`${c.bill_month}-${idx}`}>
                          <td><strong>{c.bill_month}</strong></td>
                          <td>Rs. {Number(c.bill_value || 0).toLocaleString()}</td>
                          <td style={{ color: '#50b848', fontWeight: 600 }}>Rs. {Number(c.payments || 0).toLocaleString()}</td>
                          <td>Rs. {Number(c.outstanding || 0).toLocaleString()}</td>
                          <td><code>{c.bill_code || '—'}</code></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeServices.length > 0 && (
            <div className={`glass-drawer-card ${openDrawer === 'services' ? 'open' : ''}`}>
              <button type="button" className="glass-drawer-trigger" onClick={() => toggleDrawer('services')}>
                <span className="glass-drawer-title">
                  <Layers size={16} /> Active SLTMobitel Services
                  <span className="glass-count-pill">{activeServices.length}</span>
                </span>
                {openDrawer === 'services' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
              {openDrawer === 'services' && (
                <div className="glass-drawer-body">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Service Type</th>
                        <th>Plan / Name</th>
                        <th>Service ID</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activeServices.map((s, idx) => (
                        <tr key={`${s.service_id}-${idx}`}>
                          <td><strong>{s.type}</strong></td>
                          <td>{s.name}</td>
                          <td><code>{s.service_id || '—'}</code></td>
                          <td><strong style={{ color: '#50b848' }}>{s.status}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {(extraGbOffers.length > 0 || vasOffers.length > 0) && (
            <div className={`glass-drawer-card ${openDrawer === 'addons' ? 'open' : ''}`}>
              <button type="button" className="glass-drawer-trigger" onClick={() => toggleDrawer('addons')}>
                <span className="glass-drawer-title">
                  <Database size={16} /> Available Extra GB &amp; Data Add-On Packs
                  <span className="glass-count-pill">{extraGbOffers.length + vasOffers.length}</span>
                </span>
                {openDrawer === 'addons' ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
              {openDrawer === 'addons' && (
                <div className="glass-drawer-body">
                  <div style={{ display: 'flex', gap: '0.4rem', marginBottom: '0.75rem' }}>
                    <button
                      type="button"
                      className={`subtab ${addonTab === 'extra_gb' ? 'active' : ''}`}
                      onClick={() => setAddonTab('extra_gb')}
                    >
                      Extra GB ({extraGbOffers.length})
                    </button>
                    <button
                      type="button"
                      className={`subtab ${addonTab === 'vas' ? 'active' : ''}`}
                      onClick={() => setAddonTab('vas')}
                    >
                      VAS Data Bundles ({vasOffers.length})
                    </button>
                  </div>
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Category</th>
                        <th>Pack / Volume</th>
                        <th>Price (Rs.)</th>
                        <th>Validity</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(addonTab === 'extra_gb' ? extraGbOffers : vasOffers).map((o, idx) => (
                        <tr key={`${o.package_id}-${idx}`}>
                          <td>{o.category}</td>
                          <td>
                            <strong>{o.name}</strong>
                            {o.volume_gb ? <span style={{ color: '#64748b' }}> ({o.volume_gb})</span> : null}
                          </td>
                          <td><strong>Rs. {Number(o.price_rs || 0).toLocaleString()}</strong></td>
                          <td>{o.validity || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Current & Previous Tickets Summary */}
      {subTab === 'overview' && profile && (
        <div className="panel-card">
          <h3>
            <Activity size={18} /> Your Support Tickets (Current &amp; Previous)
          </h3>

          <div style={{ marginBottom: '1.15rem' }}>
            <h4 style={{ fontSize: '0.84rem', color: '#0056a4', textTransform: 'uppercase', marginBottom: '0.5rem' }}>
              Current Active Tickets ({profile.current_tickets?.length || 0})
            </h4>
            {profile.current_tickets?.length > 0 ? (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Ticket ID</th>
                    <th>Fault &amp; Service</th>
                    <th>Status</th>
                    <th>Assigned Officer</th>
                    <th>Priority / SLA</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.current_tickets.map((t) => (
                    <tr
                      key={t.ticket_id}
                      onClick={() => setSelectedTicket(selectedTicket?.ticket_id === t.ticket_id ? null : t)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td><code>{t.ticket_id}</code></td>
                      <td>
                        <strong>{t.fault_category || 'General'}</strong>
                        <div style={{ fontSize: '0.78rem', color: '#64748b' }}>{t.service_type}</div>
                      </td>
                      <td><strong>{t.status}</strong></td>
                      <td>{t.assigned_officer || 'Pending'}</td>
                      <td>{t.priority}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p style={{ fontSize: '0.86rem', color: '#64748b' }}>
                You have no active fault tickets at the moment.
              </p>
            )}
          </div>

          <div>
            <h4 style={{ fontSize: '0.84rem', color: '#64748b', textTransform: 'uppercase', marginBottom: '0.5rem' }}>
              Previous Resolved Tickets ({profile.previous_tickets?.length || 0})
            </h4>
            {profile.previous_tickets?.length > 0 ? (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Ticket ID</th>
                    <th>Fault &amp; Service</th>
                    <th>Status</th>
                    <th>Handled By</th>
                    <th>Summary</th>
                  </tr>
                </thead>
                <tbody>
                  {profile.previous_tickets.map((t) => (
                    <tr
                      key={t.ticket_id}
                      onClick={() => setSelectedTicket(selectedTicket?.ticket_id === t.ticket_id ? null : t)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td><code>{t.ticket_id}</code></td>
                      <td>{t.fault_category || 'General'} · {t.service_type}</td>
                      <td><strong style={{ color: '#00a859' }}>{t.status}</strong></td>
                      <td>{t.assigned_officer || 'SLT Ops'}</td>
                      <td>{t.issue_description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p style={{ fontSize: '0.86rem', color: '#64748b' }}>
                No previous resolved tickets found for this connection.
              </p>
            )}
          </div>

          {selectedTicket && (
            <div className="review-box" style={{ marginTop: '0.9rem' }}>
              <div className="review-header">
                <strong>Ticket Details: {selectedTicket.ticket_id}</strong>
                <span className="priority-pill normal">{selectedTicket.status}</span>
              </div>
              <div className="review-grid">
                <div>
                  <span className="review-label">Assigned Officer &amp; Division</span>
                  <div className="review-val">
                    <strong>{selectedTicket.assigned_officer || 'Queued'}</strong> · {selectedTicket.assigned_team}
                  </div>
                </div>
                <div>
                  <span className="review-label">SLA &amp; Visit Window</span>
                  <div className="review-val">
                    {selectedTicket.target_sla || 'Within 8 Hours'} · {selectedTicket.preferred_visit_slot || 'Anytime'}
                  </div>
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <span className="review-label">Description</span>
                  <div className="review-val">{selectedTicket.issue_description}</div>
                </div>
                {selectedTicket.officer_updates?.length > 0 && (
                  <div style={{ gridColumn: '1 / -1', marginTop: '0.4rem' }}>
                    <span className="review-label">Updates from Technical Officer</span>
                    <div className="timeline" style={{ marginTop: 6 }}>
                      {selectedTicket.officer_updates.map((upd, idx) => (
                        <div key={idx} className="timeline-item">
                          <div className="timeline-meta">
                            <strong>{upd.officer_name}</strong> · {upd.channel} · <code>{upd.status_change}</code>
                          </div>
                          {upd.message && <div className="timeline-msg">{upd.message}</div>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3-Step Descriptive Fault Ticket Wizard */}
      {subTab === 'report' && (
      <div className="panel-card">
        <h3>
          <Ticket size={18} /> Lodge a Detailed Service Fault Ticket
        </h3>

        {/* Stepper */}
        <div className="wizard-steps">
          <div className={`wizard-step ${step === 1 ? 'active' : step > 1 ? 'done' : ''}`}>
            <span className="step-num">1</span>
            <span>
              <Wrench size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              Fault &amp; Diagnostics
            </span>
          </div>
          <div className={`wizard-step ${step === 2 ? 'active' : step > 2 ? 'done' : ''}`}>
            <span className="step-num">2</span>
            <span>
              <MapPin size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              Description &amp; Visit Info
            </span>
          </div>
          <div className={`wizard-step ${step === 3 ? 'active' : ''}`}>
            <span className="step-num">3</span>
            <span>
              <ClipboardCheck size={13} style={{ verticalAlign: 'middle', marginRight: 4 }} />
              Review &amp; Confirm
            </span>
          </div>
        </div>

        {formError && (
          <div className="alert-banner error">
            <AlertTriangle size={17} /> {formError}
          </div>
        )}

        {/* STEP 1: Diagnostics */}
        {step === 1 && (
          <div>
            <div className="form-grid">
              <div className="field">
                <label>1. Affected Service</label>
                <select value={serviceType} onChange={(e) => handleServiceChange(e.target.value)}>
                  <option value="Fibre">SLT Fibre Broadband (FTTH)</option>
                  <option value="4G LTE">Home Broadband (4G LTE)</option>
                  <option value="PEOTV">PEOTV</option>
                  <option value="Mobile">SLT Mobitel</option>
                  <option value="Copper Voice">Copper Voice / Megaline</option>
                </select>
              </div>
              <div className="field">
                <label>2. Fault Category</label>
                <select value={faultCategory} onChange={(e) => setFaultCategory(e.target.value)}>
                  {(FAULT_CATEGORIES[serviceType] || FAULT_CATEGORIES.Fibre).map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="form-grid">
              <div className="field">
                <label>3. Router / ONT LED Indicator Status</label>
                <select value={ledStatus} onChange={(e) => setLedStatus(e.target.value)}>
                  {LED_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>4. Service Impact Level</label>
                <select value={impactLevel} onChange={(e) => setImpactLevel(e.target.value)}>
                  <option value="Critical (Work / Business Halted)">Critical (Work / Business Halted)</option>
                  <option value="High (Household Outage)">High (Household Outage)</option>
                  <option value="Medium (Degraded Service)">Medium (Degraded Service)</option>
                  <option value="Low (Intermittent Issue)">Low (Intermittent Issue)</option>
                </select>
              </div>
            </div>

            <div className="form-grid">
              <div className="field">
                <label>5. Affected Devices</label>
                <select value={affectedDevices} onChange={(e) => setAffectedDevices(e.target.value)}>
                  <option value="All Devices (Wi-Fi & Ethernet)">All Devices (Wi-Fi &amp; Ethernet)</option>
                  <option value="Wi-Fi Devices Only">Wi-Fi Devices Only</option>
                  <option value="Single Device Only">Single Device Only</option>
                  <option value="PEOTV / Telephone Handset Only">PEOTV / Telephone Handset Only</option>
                </select>
              </div>
              <div className="field">
                <label>6. When Did the Issue Start?</label>
                <select value={issueStarted} onChange={(e) => setIssueStarted(e.target.value)}>
                  <option value="Just now (< 1 hour)">Just now (&lt; 1 hour)</option>
                  <option value="Today">Today</option>
                  <option value="1-2 days ago">1–2 days ago</option>
                  <option value="More than 2 days ago">More than 2 days ago</option>
                </select>
              </div>
            </div>

            <div className="precheck-box">
              <div className="precheck-title">Pre-Ticket Verification Checks</div>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={routerRestarted}
                  onChange={(e) => setRouterRestarted(e.target.checked)}
                />
                <span>I have already restarted the router / ONT and waited 2 minutes.</span>
              </label>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={cablesChecked}
                  onChange={(e) => setCablesChecked(e.target.checked)}
                />
                <span>I checked that power, fibre patch cord, and Ethernet cables are securely plugged in.</span>
              </label>
            </div>

            <div className="wizard-actions">
              <div />
              <button type="button" className="btn btn-primary" style={{ width: 'auto' }} onClick={goToStep2}>
                Next: Description &amp; Visit Info <ArrowRight size={16} />
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: Description & Visit Details */}
        {step === 2 && (
          <div>
            <div className="field" style={{ marginBottom: '1rem' }}>
              <label>
                Detailed Fault Description *{' '}
                <span style={{ fontWeight: 400, color: '#64748b' }}>
                  ({issueDesc.trim().length} / 15 min chars)
                </span>
              </label>
              <textarea
                rows={4}
                value={issueDesc}
                onChange={(e) => setIssueDesc(e.target.value)}
                placeholder="Describe what happened (e.g., After heavy rain last night, the LOS LED on our Huawei Fibre router turned solid red and internet dropped completely across all rooms...)"
                required
              />
            </div>

            <div className="form-grid">
              <div className="field">
                <label>On-Site Contact Person *</label>
                <input
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Subscriber or family member name"
                />
              </div>
              <div className="field">
                <label>Contact Mobile Number *</label>
                <input
                  type="text"
                  value={contactNum}
                  onChange={(e) => setContactNum(e.target.value)}
                  placeholder="071 234 5678"
                />
              </div>
            </div>

            <div className="form-grid">
              <div className="field">
                <label>Premises Address &amp; Nearest Landmark *</label>
                <input
                  type="text"
                  value={serviceAddress}
                  onChange={(e) => setServiceAddress(e.target.value)}
                  placeholder="House No, Street, City, Landmark"
                />
              </div>
              <div className="field">
                <label>Preferred Technician Visit Window</label>
                <select value={visitSlot} onChange={(e) => setVisitSlot(e.target.value)}>
                  <option value="Morning (08:00 - 12:00)">Morning (08:00 – 12:00)</option>
                  <option value="Afternoon (12:00 - 16:00)">Afternoon (12:00 – 16:00)</option>
                  <option value="Evening (16:00 - 19:00)">Evening (16:00 – 19:00)</option>
                  <option value="Anytime (08:00 - 18:00)">Anytime (08:00 – 18:00)</option>
                </select>
              </div>
            </div>

            <div className="wizard-actions">
              <button type="button" className="btn btn-outline" onClick={() => setStep(1)}>
                <ArrowLeft size={16} /> Back
              </button>
              <button type="button" className="btn btn-primary" style={{ width: 'auto' }} onClick={goToStep3}>
                Review Ticket Summary <ArrowRight size={16} />
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: Review & Confirm */}
        {step === 3 && (
          <div>
            <div className="review-box">
              <div className="review-header">
                <strong>Please review your fault ticket before submitting</strong>
                <span className={`priority-pill ${estimatedCritical ? 'high' : 'normal'}`}>
                  Est. Priority: {estimatedCritical ? 'CRITICAL / HIGH (4h SLA)' : 'NORMAL (8h SLA)'}
                </span>
              </div>

              <div className="review-grid">
                <div>
                  <span className="review-label">Account Number</span>
                  <div className="review-val"><code>{accountNumber || 'SLT-ACC-0112456789'}</code></div>
                </div>
                <div>
                  <span className="review-label">Service &amp; Fault</span>
                  <div className="review-val">{serviceType} — {faultCategory}</div>
                </div>
                <div>
                  <span className="review-label">Router / LED Status</span>
                  <div className="review-val">{ledStatus}</div>
                </div>
                <div>
                  <span className="review-label">Pre-Checks Completed</span>
                  <div className="review-val">
                    Restarted: {routerRestarted ? 'Yes' : 'No'} · Cables Checked: {cablesChecked ? 'Yes' : 'No'}
                  </div>
                </div>
                <div>
                  <span className="review-label">Impact &amp; Scope</span>
                  <div className="review-val">{impactLevel} · {affectedDevices} (Started: {issueStarted})</div>
                </div>
                <div>
                  <span className="review-label">On-Site Contact</span>
                  <div className="review-val">{contactName} ({contactNum})</div>
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <span className="review-label">Premises Address &amp; Visit Window</span>
                  <div className="review-val">{serviceAddress} · <strong>{visitSlot}</strong></div>
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <span className="review-label">Detailed Description</span>
                  <div className="review-val">{issueDesc}</div>
                </div>
              </div>
            </div>

            <div className="wizard-actions">
              <button type="button" className="btn btn-outline" onClick={() => setStep(2)}>
                <ArrowLeft size={16} /> Edit Details
              </button>
              <button
                type="button"
                className="btn btn-green"
                style={{ width: 'auto' }}
                onClick={handleSubmitTicket}
                disabled={submitting}
              >
                <CheckCircle2 size={16} /> {submitting ? 'Logging Ticket...' : 'Confirm & Lodge Fault Ticket'}
              </button>
            </div>
          </div>
        )}

        {ticketConfirmation && !ticketConfirmation.error && (
          <div className="alert-banner success" style={{ marginTop: '1.25rem', display: 'block' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <CheckCircle2 size={18} />
              <strong>Ticket Logged: {ticketConfirmation.ticket_id}</strong>
            </div>
            <MarkdownText text={ticketConfirmation.summary_markdown} />
          </div>
        )}
      </div>
      )}

      {/* Track Ticket Status */}
      {subTab === 'track' && (
      <div className="panel-card">
        <h3>
          <Search size={18} /> Track Existing Ticket Status
        </h3>
        <form onSubmit={handleTrackTicket} style={{ display: 'flex', gap: 10, marginBottom: '1rem' }}>
          <input
            type="text"
            value={lookupId}
            onChange={(e) => setLookupId(e.target.value)}
            placeholder="FLT-2026-1042"
            style={{
              flex: 1,
              padding: '9px 12px',
              border: '1px solid #e2e8f0',
              borderRadius: 9,
              fontSize: '0.9rem',
            }}
          />
          <button type="submit" className="btn btn-outline">
            Check Status
          </button>
        </form>

        {lookupResult && (
          <div className={`alert-banner ${lookupResult.found ? 'success' : 'error'}`} style={{ display: 'block' }}>
            <MarkdownText text={lookupResult.summary_markdown} />
          </div>
        )}
      </div>
      )}
    </div>
  );
}
