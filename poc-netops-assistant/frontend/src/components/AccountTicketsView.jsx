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

function DonutRing({ pct = 0, size = 224, strokeWidth = 18, from = '#0099ff', to = '#22d3ee' }) {
  const [gid] = useState(() => `myslt-ring-${++gaugeIdSeq}`);
  const safePct = Math.max(0, Math.min(100, Number(pct) || 0));
  const r = (size - strokeWidth) / 2;
  const cx = size / 2;
  const cy = size / 2;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - safePct / 100);
  const empty = safePct <= 0.4;

  return (
    <div className="myslt-donut-wrap" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="arc-gauge-svg">
        <defs>
          <linearGradient id={gid} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={from} />
            <stop offset="100%" stopColor={to} />
          </linearGradient>
        </defs>
        <g transform={`rotate(-90 ${cx} ${cy})`}>
          <circle
            cx={cx}
            cy={cy}
            r={r}
            fill="rgba(6, 33, 71, 0.55)"
            stroke="rgba(56, 152, 236, 0.34)"
            strokeWidth={strokeWidth}
          />
          {!empty && (
            <circle
              cx={cx}
              cy={cy}
              r={r}
              fill="none"
              stroke={`url(#${gid})`}
              strokeWidth={strokeWidth}
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              strokeLinecap="round"
              className="arc-glow"
              style={{ transition: 'stroke-dashoffset 0.8s cubic-bezier(0.22, 1, 0.36, 1)' }}
            />
          )}
        </g>
      </svg>
      <div className="myslt-donut-center">
        <div className="myslt-donut-pct">{Math.round(safePct)}%</div>
        <div className="myslt-donut-lbl">REMAINING</div>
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
  const [pinnedBucketIdx, setPinnedBucketIdx] = useState(null);
  const [openDrawer, setOpenDrawer] = useState(null); // 'services' | 'billing' | null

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

  // Build the 5 canonical MySLT usage categories (My Package, Extra GB, Bonus Data, Add-Ons Data, Free Data)
  // while preserving per-bundle breakdowns whenever multiple add-ons exist (e.g. 30 GB + 20 GB).
  const buildCategorySlot = (catKey, displayLabel) => {
    const items = secondaryBuckets.filter((b) => b.category === catKey);
    if (items.length === 0) {
      return {
        category: catKey,
        tabLabel: displayLabel,
        name: displayLabel,
        used: 0,
        remaining: 0,
        limit: 0,
        unit: 'GB',
        expiry_date: '',
        is_na: true,
        subPacks: [],
      };
    }
    if (items.length === 1) {
      const only = items[0];
      return {
        ...only,
        tabLabel: displayLabel,
        name: only.name || displayLabel,
        is_na: false,
        subPacks: [],
      };
    }
    const sumLimit = items.reduce((s, x) => s + Number(x.limit || 0), 0);
    const sumUsed = items.reduce((s, x) => s + Number(x.used || 0), 0);
    const sumRem = items.reduce((s, x) => s + Number(x.remaining || 0), 0);
    return {
      category: catKey,
      tabLabel: displayLabel,
      name: `${displayLabel} (${items.length} Active Packs)`,
      used: sumUsed,
      remaining: sumRem,
      limit: sumLimit,
      unit: items[0].unit || 'GB',
      expiry_date: items.find((x) => x.expiry_date)?.expiry_date || '',
      is_na: false,
      subPacks: items,
    };
  };

  const allBuckets = [
    {
      ...primaryBucket,
      category: 'Main Package',
      tabLabel: 'My Package',
      is_na: false,
      subPacks: [],
    },
    buildCategorySlot('Extra GB', 'Extra GB'),
    buildCategorySlot('Bonus Data', 'Bonus Data'),
    buildCategorySlot('Data Add-On', 'Add-Ons Data'),
    buildCategorySlot('Free Data', 'Free Data'),
  ];

  const addonSlotIdx = 3;
  const addonBucket = allBuckets[addonSlotIdx];
  const safeSelectedIdx =
    pinnedBucketIdx !== null && pinnedBucketIdx >= 0 && pinnedBucketIdx < allBuckets.length
      ? pinnedBucketIdx
      : 0;
  const activeBucket = allBuckets[safeSelectedIdx] || allBuckets[0];
  const activePct =
    activeBucket.limit > 0
      ? Math.min(100, Math.max(0, (Number(activeBucket.remaining) / Number(activeBucket.limit)) * 100))
      : 0;
  const activeTheme = themeFor(activeBucket.category);
  const extraGbRemaining = Number(allBuckets[1]?.remaining || 0);
  const anytimeRemaining = Number(primaryBucket.remaining || 0) + extraGbRemaining;
  const anytimeLimit = Number(primaryBucket.limit || 0) + Number(allBuckets[1]?.limit || 0);
  const isThrottled = Number(primaryBucket.remaining || 0) <= 0 && extraGbRemaining <= 0;
  const planTitle =
    typeof profile?.subscribed_package === 'string' && !profile.subscribed_package.trim().startsWith('{')
      ? profile.subscribed_package.split('(')[0].replace(/_/g, ' ').trim()
      : 'SLTMobitel Active Plan';
  const rawBalance = Number(profile?.current_balance_rs || 0);
  const isCreditBalance = rawBalance < 0;
  const activeServices = Array.isArray(profile?.active_services) ? profile.active_services : [];
  const billCycles = Array.isArray(profile?.billing_summary?.cycles) ? profile.billing_summary.cycles : [];
  const toggleDrawer = (key) => setOpenDrawer((prev) => (prev === key ? null : key));

  return (
    <div>
      {/* Clean Sub-Navigation */}
      <div className="subtabs" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
          <button
            className={`subtab ${subTab === 'overview' ? 'active' : ''}`}
            onClick={() => setSubTab('overview')}
          >
            <Activity size={15} /> Summary &amp; Usage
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

      {/* MySLT Reference Dashboard Shell */}
      {subTab === 'overview' && profile && (
        <div className="myslt-shell">
          {/* Top Package Status + Read-Only Usage KPI Strip (No Upsell Buttons) */}
          <div className="myslt-top-strip">
            <div className="myslt-pkg-box">
              <div><strong>Package :</strong> {planTitle}</div>
              <div>
                <strong>Status :</strong>{' '}
                <span className="myslt-active-tag">{profile.connection_status}</span>
              </div>
              <div>
                <strong>Account :</strong> <code>{profile.account_id}</code> · {profile.customer_name}
              </div>
            </div>

            <button
              type="button"
              className={`myslt-usage-kpi ${safeSelectedIdx === 0 ? 'selected' : ''}`}
              onClick={() => setPinnedBucketIdx(0)}
            >
              <span className="myslt-kpi-eyebrow">Base + Extra GB Remaining</span>
              <strong className="myslt-kpi-val">
                {anytimeRemaining.toFixed(1)} <span>GB</span>
              </strong>
              <span className="myslt-kpi-sub">
                of {anytimeLimit.toFixed(1)} GB allocated
              </span>
            </button>

            <button
              type="button"
              className={`myslt-usage-kpi addon ${safeSelectedIdx === addonSlotIdx ? 'selected' : ''}`}
              onClick={() => setPinnedBucketIdx(addonSlotIdx)}
            >
              <span className="myslt-kpi-eyebrow">Add-Ons Data Remaining</span>
              <strong className="myslt-kpi-val">
                {addonBucket.is_na ? 'N/A' : <>{Number(addonBucket.remaining || 0).toFixed(1)} <span>{addonBucket.unit}</span></>}
              </strong>
              <span className="myslt-kpi-sub">
                {addonBucket.is_na
                  ? 'No active add-on packs'
                  : `${Number(addonBucket.used || 0).toFixed(1)} used of ${Number(addonBucket.limit || 0).toFixed(1)} ${addonBucket.unit}`}
              </span>
            </button>
          </div>

          {/* 3-Column MySLT Usage + Billing Grid */}
          <div className="myslt-main-grid">
            {/* Left Vertical Quota Selector Stack (All 5 Canonical MySLT Categories) */}
            <div className="myslt-quota-tabs" role="tablist" aria-label="Data quota categories">
              {allBuckets.map((b, idx) => {
                const selected = safeSelectedIdx === idx;
                const label = b.tabLabel || b.name;
                return (
                  <button
                    key={`${b.category}-${label}-${idx}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={`myslt-qtab ${selected ? 'active' : ''} ${b.is_na ? 'na' : ''}`}
                    onClick={() => setPinnedBucketIdx(idx)}
                    onMouseEnter={() => setPinnedBucketIdx(idx)}
                  >
                    <span className="myslt-qtab-title">{label}</span>
                    <span className="myslt-qtab-sub">
                      {b.is_na
                        ? 'N/A'
                        : `${Number(b.used || 0).toFixed(1)} used from ${Number(b.limit || 0).toFixed(1)}${b.unit}`}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Center 360° Usage Donut Stage */}
            <div className="myslt-ring-stage">
              <div className="myslt-speed-banner">
                Your speed is{' '}
                <span className={`myslt-speed-pill ${isThrottled ? 'throttled' : 'normal'}`}>
                  {isThrottled ? 'THROTTLED' : 'NORMAL'}
                </span>{' '}
                right now
              </div>

              <div className="myslt-stage-subtitle">
                {safeSelectedIdx === 0 ? 'Any Time Usage.' : activeBucket.name}
              </div>

              <DonutRing
                pct={activePct}
                size={218}
                strokeWidth={18}
                from={safeSelectedIdx === 0 ? '#0099ff' : activeTheme.from}
                to={safeSelectedIdx === 0 ? '#22d3ee' : activeTheme.to}
              />

              {activeBucket.is_na ? (
                <>
                  <div className="myslt-used-headline">NO ACTIVE {(activeBucket.tabLabel || 'QUOTA').toUpperCase()}</div>
                  <div className="myslt-rem-sub">No allocation recorded for the current billing cycle</div>
                </>
              ) : (
                <>
                  <div className="myslt-used-headline">
                    {Number(activeBucket.used || 0).toFixed(1)} {activeBucket.unit} USED OF{' '}
                    {Number(activeBucket.limit || 0).toFixed(1)} {activeBucket.unit}
                  </div>
                  <div className="myslt-rem-sub">
                    Remaining: <strong>{Number(activeBucket.remaining || 0).toFixed(1)} {activeBucket.unit}</strong>
                    {activeBucket.expiry_date ? ` · (Valid Till : ${activeBucket.expiry_date})` : ''}
                  </div>
                </>
              )}

              {/* Per-Bundle Breakdown when 2+ individual add-on packs exist */}
              {Array.isArray(activeBucket.subPacks) && activeBucket.subPacks.length > 1 && (
                <div className="myslt-subpacks-list">
                  {activeBucket.subPacks.map((sp, sIdx) => {
                    const spPct = sp.limit > 0 ? Math.min(100, Math.max(0, (sp.remaining / sp.limit) * 100)) : 0;
                    return (
                      <div key={`${sp.name}-${sIdx}`} className="myslt-subpack-item">
                        <div className="myslt-subpack-top">
                          <strong>{sp.name}</strong>
                          <span>
                            {Number(sp.remaining || 0).toFixed(1)} / {Number(sp.limit || 0).toFixed(1)} {sp.unit} left
                          </span>
                        </div>
                        <div className="myslt-subpack-bar">
                          <span style={{ width: `${spPct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Sidebar: Signature MySLT Green Billing Card + Quick Tiles */}
            <div className="myslt-side-col">
              <div className="myslt-bill-card">
                <div className="myslt-bill-row">
                  <span className="myslt-bill-label">
                    {isCreditBalance ? 'Credit Balance :' : 'Total Payable :'}
                  </span>
                  <span className="myslt-bill-pill">
                    Rs {rawBalance.toFixed(2)}
                  </span>
                </div>
                {Number(profile.last_payment_rs) > 0 && (
                  <div className="myslt-bill-meta">
                    Last Paid: Rs. {Number(profile.last_payment_rs).toLocaleString()} · {profile.bill_due_date}
                  </div>
                )}
                <div className="myslt-bill-actions">
                  <button
                    type="button"
                    className="myslt-bill-btn"
                    onClick={() => toggleDrawer('billing')}
                  >
                    Bill History
                  </button>
                  <button
                    type="button"
                    className="myslt-bill-btn"
                    onClick={() => toggleDrawer('services')}
                  >
                    Services ({activeServices.length || 1})
                  </button>
                </div>
              </div>

              <div className="myslt-quick-tiles">
                <button type="button" className="myslt-qtile" onClick={() => toggleDrawer('billing')}>
                  <Receipt size={20} />
                  <span>Bills</span>
                </button>
                <button type="button" className="myslt-qtile" onClick={() => setSubTab('report')}>
                  <Wrench size={20} />
                  <span>Complaints</span>
                </button>
                <button type="button" className="myslt-qtile" onClick={() => setPinnedBucketIdx(addonSlotIdx)}>
                  <Database size={20} />
                  <span>Add-Ons Usage</span>
                </button>
                <button type="button" className="myslt-qtile" onClick={() => setSubTab('track')}>
                  <Search size={20} />
                  <span>Track Ticket</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TIER 3: Progressive-Disclosure Glass Drawers (Billing History & Active Services Only) */}
      {subTab === 'overview' && profile && (billCycles.length > 0 || activeServices.length > 0) && (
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
        </div>
      )}

      {/* Current & Previous Tickets Summary */}
      {subTab === 'overview' && profile && (
        <div className="panel-card">
          <h3>
            <Activity size={18} /> Your Support Tickets (Current &amp; Previous)
          </h3>

          <div style={{ marginBottom: '1.15rem' }}>
            <h4 style={{ fontSize: '0.84rem', color: '#38bdf8', textTransform: 'uppercase', marginBottom: '0.5rem' }}>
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
