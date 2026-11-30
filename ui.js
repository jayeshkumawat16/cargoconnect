// ui.js — Polished, XSS-Safe UI Components, Modals, Slide-Over Drawer & Toast System

import {
  ALL_DOC_TYPES,
  CURRENCIES,
  CUSTOMS_STATUS_LABELS,
  DELIVERY_STATUS_LABELS,
  DOCUMENT_STATUS_LABELS,
  EXPORT_REQUIRED_DOCS,
  INCOTERMS,
  LIFECYCLE_LABELS,
  LIFECYCLE_STAGES,
  POD_DOC_TYPE,
  ROLES,
  TRANSPORT_DOC_TYPES,
  TRANSPORT_MODES,
  canClearCustoms,
  canDeliver,
  canDispatch,
  canMarkReadyForDispatch,
  canStartOutForDelivery,
  canSubmitToCustoms,
  getExportDocReadiness,
  getLatestDocVersion
} from './workflow.js';
import { getAllowedUploadRole } from './documents.js';
import { WALKTHROUGH_STEPS } from './demo.js';

// ============================================================================
// Security & Formatting Helpers
// ============================================================================

const ESCAPE_MAP = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
};

/**
 * Strictly escape untrusted text before inserting into HTML templates.
 */
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ESCAPE_MAP[ch]);
}

export function formatCurrency(amount, currency = 'USD') {
  const num = Number(amount);
  if (!Number.isFinite(num)) return '-';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      maximumFractionDigits: 0
    }).format(num);
  } catch (_) {
    return `${currency} ${num.toLocaleString('en-US')}`;
  }
}

export function formatWeight(kg) {
  const num = Number(kg);
  if (!Number.isFinite(num)) return '-';
  return `${num.toLocaleString('en-US')} kg`;
}

export function formatDate(isoOrYmd) {
  if (!isoOrYmd) return '-';
  const d = new Date(isoOrYmd.length === 10 ? `${isoOrYmd}T00:00:00Z` : isoOrYmd);
  if (Number.isNaN(d.getTime())) return escapeHtml(isoOrYmd);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export function formatDateTime(iso) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return escapeHtml(iso);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

export function formatFileSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

// ============================================================================
// Duplicate-Submit Lock & Toasts
// ============================================================================

const activeLocks = new Set();

/**
 * Prevent double-clicks and concurrent duplicate mutations on forms/buttons.
 */
export async function withLock(lockKey, triggerEl, asyncFn) {
  if (activeLocks.has(lockKey)) return;
  activeLocks.add(lockKey);

  const prevDisabled = triggerEl ? triggerEl.disabled : false;
  if (triggerEl && 'disabled' in triggerEl) {
    triggerEl.disabled = true;
    triggerEl.classList.add('is-busy');
  }

  try {
    return await asyncFn();
  } finally {
    activeLocks.delete(lockKey);
    if (triggerEl && 'disabled' in triggerEl && document.contains(triggerEl)) {
      triggerEl.disabled = prevDisabled;
      triggerEl.classList.remove('is-busy');
    }
  }
}

export function showToast(message, type = 'info', durationMs = 4200) {
  const root = document.getElementById('toast-root');
  if (!root) return;

  const toast = document.createElement('div');
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', 'status');

  const dot = document.createElement('span');
  dot.className = 'toast-dot';

  const msgSpan = document.createElement('span');
  msgSpan.className = 'toast-msg';
  msgSpan.textContent = String(message ?? '');

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'toast-close';
  closeBtn.setAttribute('aria-label', 'Dismiss notification');
  closeBtn.textContent = '×';

  const remove = () => {
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 200);
  };
  closeBtn.addEventListener('click', remove);

  toast.appendChild(dot);
  toast.appendChild(msgSpan);
  toast.appendChild(closeBtn);
  root.appendChild(toast);

  if (durationMs > 0) {
    setTimeout(remove, durationMs);
  }
}

// ============================================================================
// Semantic Badge Helpers
// ============================================================================

function lifecycleBadgeClass(status) {
  switch (status) {
    case 'BOOKED': return 'badge-slate';
    case 'DOCS_PENDING': return 'badge-amber';
    case 'READY_FOR_DISPATCH': return 'badge-indigo';
    case 'IN_TRANSIT': return 'badge-blue';
    case 'CUSTOMS_PROCESSING': return 'badge-purple';
    case 'CUSTOMS_HOLD': return 'badge-red';
    case 'CUSTOMS_CLEARED': return 'badge-teal';
    case 'OUT_FOR_DELIVERY': return 'badge-cyan';
    case 'DELIVERED': return 'badge-green';
    default: return 'badge-slate';
  }
}

function docStatusBadgeClass(status) {
  switch (status) {
    case 'VERIFIED': return 'badge-green';
    case 'PENDING_REVIEW': return 'badge-amber';
    case 'ACTION_REQUIRED': return 'badge-red';
    case 'MISSING_DOCS': return 'badge-slate';
    default: return 'badge-slate';
  }
}

function customsStatusBadgeClass(status) {
  switch (status) {
    case 'CLEARED': return 'badge-green';
    case 'ON_HOLD': return 'badge-red';
    case 'UNDER_REVIEW': return 'badge-purple';
    default: return 'badge-slate';
  }
}

function deliveryStatusBadgeClass(status) {
  switch (status) {
    case 'DELIVERED': return 'badge-green';
    case 'OUT_FOR_DELIVERY': return 'badge-cyan';
    case 'IN_TRANSIT': return 'badge-blue';
    default: return 'badge-slate';
  }
}

function roleBadgeHtml(roleId) {
  const role = ROLES[roleId] || { label: roleId, shortLabel: String(roleId).toUpperCase(), color: '#475569', bg: '#e2e8f0' };
  return `<span class="role-chip" style="color:${escapeHtml(role.color)};background:${escapeHtml(role.bg)};">${escapeHtml(role.label)}</span>`;
}

// ============================================================================
// Main Shell & Workspace Renderers
// ============================================================================

export function renderApp(state) {
  renderSidebar(state);
  renderTopbar(state);
  renderWorkspaceView(state);
  renderDrawer(state);
  renderWalkthrough(state);
}

function renderSidebar(state) {
  const sidebar = document.getElementById('sidebar');
  if (!sidebar) return;

  const activeAlertsCount = state.alerts.filter((a) => !a.acknowledged).length;
  const criticalCount = state.alerts.filter((a) => !a.acknowledged && a.severity === 'CRITICAL').length;

  sidebar.innerHTML = `
    <div class="brand">
      <div class="brand-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/>
          <polyline points="3.27 6.96 12 12.01 20.73 6.96"/>
          <line x1="12" y1="22.08" x2="12" y2="12"/>
        </svg>
      </div>
      <div>
        <div class="brand-name">CargoConnect</div>
        <div class="brand-sub">Trade &amp; Logistics Hub</div>
      </div>
    </div>

    <div class="sim-pill" title="All 4 partners read and write the exact same local IndexedDB records">
      <span class="sim-dot"></span>
      Single-Browser Multi-Partner Sim
    </div>

    <div class="sidebar-section">
      <div class="sidebar-label">Instant Partner Role Switcher</div>
      <div class="role-switcher" role="group" aria-label="Switch partner role">
        ${Object.values(ROLES)
          .map(
            (r) => `
          <button
            type="button"
            class="role-btn ${state.currentRole === r.id ? 'is-active' : ''}"
            data-action="switch-role"
            data-role="${escapeHtml(r.id)}"
          >
            <span class="role-dot" style="background:${escapeHtml(r.color)}"></span>
            <span class="role-text">${escapeHtml(r.label)}</span>
            <span class="role-code">${escapeHtml(r.shortLabel)}</span>
          </button>
        `
          )
          .join('')}
      </div>
    </div>

    <div class="sidebar-section">
      <div class="sidebar-label">Workspace</div>
      <nav class="nav-list">
        <button type="button" class="nav-item ${state.activeView === 'dashboard' ? 'is-active' : ''}" data-action="nav" data-view="dashboard">
          <span>Overview Dashboard</span>
        </button>
        <button type="button" class="nav-item ${state.activeView === 'shipments' ? 'is-active' : ''}" data-action="nav" data-view="shipments">
          <span>All Shipments</span>
          <span class="nav-count">${state.shipments.length}</span>
        </button>
        <button type="button" class="nav-item ${state.activeView === 'alerts' ? 'is-active' : ''}" data-action="nav" data-view="alerts">
          <span>Smart Alerts</span>
          ${
            activeAlertsCount > 0
              ? `<span class="nav-count ${criticalCount > 0 ? 'is-critical' : 'is-warn'}">${activeAlertsCount}</span>`
              : `<span class="nav-count">0</span>`
          }
        </button>
        <button type="button" class="nav-item ${state.activeView === 'audit' ? 'is-active' : ''}" data-action="nav" data-view="audit">
          <span>Audit Ledger</span>
          <span class="nav-count">${state.auditLogs.length}</span>
        </button>
      </nav>
    </div>

    <div class="sidebar-footer">
      <div class="sidebar-label">Hackathon &amp; Judge Tools</div>
      <button type="button" class="tool-btn tool-btn-primary" data-action="start-walkthrough">
        Guided Demo Walkthrough
      </button>
      <div class="tool-row">
        <button type="button" class="tool-btn" data-action="export-backup">Backup JSON</button>
        <button type="button" class="tool-btn" data-action="trigger-restore">Restore JSON</button>
      </div>
      <button type="button" class="tool-btn tool-btn-danger" data-action="confirm-reset">
        Reset Demo Data
      </button>
    </div>
  `;
}

function renderTopbar(state) {
  const topbar = document.getElementById('topbar');
  if (!topbar) return;

  const role = ROLES[state.currentRole];
  const viewTitles = {
    dashboard: 'Operations Command Center',
    shipments: 'Multi-Partner Shipments Registry',
    alerts: 'Rule-Based Smart Alerts',
    audit: 'Immutable Chronological Audit Ledger'
  };

  topbar.innerHTML = `
    <div class="topbar-left">
      <button type="button" class="mobile-menu-btn" data-action="toggle-sidebar" aria-label="Toggle navigation">
        ☰
      </button>
      <div>
        <h1 class="page-title">${escapeHtml(viewTitles[state.activeView] || 'CargoConnect')}</h1>
        <p class="page-subtitle">
          Acting as ${roleBadgeHtml(role.id)} — ${escapeHtml(role.description)}
        </p>
      </div>
    </div>
    <div class="topbar-actions">
      ${
        state.currentRole === 'exporter'
          ? `<button type="button" class="btn btn-primary" data-action="open-create-modal">+ New Shipment</button>`
          : `<button type="button" class="btn btn-ghost" data-action="switch-role" data-role="exporter">Switch to Exporter to Book</button>`
      }
    </div>
  `;
}

function renderWorkspaceView(state) {
  const content = document.getElementById('workspace-content');
  if (!content) return;

  if (state.activeView === 'dashboard') {
    content.innerHTML = renderDashboardView(state);
  } else if (state.activeView === 'shipments') {
    content.innerHTML = renderShipmentsView(state);
  } else if (state.activeView === 'alerts') {
    content.innerHTML = renderAlertsView(state);
  } else if (state.activeView === 'audit') {
    content.innerHTML = renderAuditView(state);
  }
}

function renderKpiCards(state) {
  const total = state.shipments.length;
  const inTransit = state.shipments.filter((s) =>
    ['IN_TRANSIT', 'CUSTOMS_PROCESSING', 'OUT_FOR_DELIVERY'].includes(s.lifecycleStatus)
  ).length;
  const holds = state.shipments.filter((s) => s.lifecycleStatus === 'CUSTOMS_HOLD').length;
  const flaggedDocs = state.shipments.filter((s) => s.documentStatus === 'ACTION_REQUIRED').length;
  const delivered = state.shipments.filter((s) => s.lifecycleStatus === 'DELIVERED').length;

  return `
    <section class="kpi-grid" aria-label="Key logistics metrics">
      <div class="kpi-card">
        <div class="kpi-label">Total Shipments</div>
        <div class="kpi-value">${total}</div>
        <div class="kpi-meta">Shared IndexedDB Ledger</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Active Transit &amp; Customs</div>
        <div class="kpi-value text-blue">${inTransit}</div>
        <div class="kpi-meta">Live sea &amp; air corridors</div>
      </div>
      <div class="kpi-card ${holds > 0 ? 'kpi-alert' : ''}">
        <div class="kpi-label">Customs Holds</div>
        <div class="kpi-value ${holds > 0 ? 'text-red' : ''}">${holds}</div>
        <div class="kpi-meta">Requires broker resolution</div>
      </div>
      <div class="kpi-card ${flaggedDocs > 0 ? 'kpi-warn' : ''}">
        <div class="kpi-label">Flagged Doc Shipments</div>
        <div class="kpi-value ${flaggedDocs > 0 ? 'text-amber' : ''}">${flaggedDocs}</div>
        <div class="kpi-meta">Awaiting version re-upload</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Delivered with POD</div>
        <div class="kpi-value text-green">${delivered}</div>
        <div class="kpi-meta">Verified receiver sign-off</div>
      </div>
    </section>
  `;
}

function renderDashboardView(state) {
  const unackedAlerts = state.alerts.filter((a) => !a.acknowledged).slice(0, 4);
  const roleQueue = getRoleActionQueue(state);

  return `
    ${renderKpiCards(state)}

    <div class="dashboard-split">
      <section class="panel">
        <div class="panel-header">
          <div>
            <h2>${escapeHtml(ROLES[state.currentRole].label)} Action Queue</h2>
            <p class="panel-sub">Shipments waiting on your role right now</p>
          </div>
          <button type="button" class="btn btn-sm btn-ghost" data-action="nav" data-view="shipments">View All →</button>
        </div>
        ${
          roleQueue.length === 0
            ? `<div class="empty-state">No immediate actions pending for ${escapeHtml(ROLES[state.currentRole].label)}. Switch roles or inspect all shipments.</div>`
            : `<div class="queue-list">
                ${roleQueue
                  .map(
                    (item) => `
                  <div class="queue-item" data-action="open-shipment" data-id="${escapeHtml(item.shipment.id)}">
                    <div>
                      <div class="queue-title">
                        <strong>${escapeHtml(item.shipment.id)}</strong>
                        <span>${escapeHtml(item.shipment.originPort)} → ${escapeHtml(item.shipment.destinationPort)}</span>
                      </div>
                      <div class="queue-reason">${escapeHtml(item.reason)}</div>
                    </div>
                    <div class="queue-right">
                      <span class="badge ${lifecycleBadgeClass(item.shipment.lifecycleStatus)}">${escapeHtml(LIFECYCLE_LABELS[item.shipment.lifecycleStatus])}</span>
                      <span class="link-arrow">Open →</span>
                    </div>
                  </div>
                `
                  )
                  .join('')}
              </div>`
        }
      </section>

      <section class="panel">
        <div class="panel-header">
          <div>
            <h2>Priority Smart Alerts</h2>
            <p class="panel-sub">Auto-generated &amp; deduplicated across partners</p>
          </div>
          <button type="button" class="btn btn-sm btn-ghost" data-action="nav" data-view="alerts">All Alerts →</button>
        </div>
        ${
          unackedAlerts.length === 0
            ? `<div class="empty-state">All alerts are acknowledged or resolved.</div>`
            : `<div class="alert-stack">
                ${unackedAlerts.map((a) => renderAlertRowHtml(a, true)).join('')}
              </div>`
        }
      </section>
    </div>

    <section class="panel">
      <div class="panel-header">
        <div>
          <h2>Recent Shipments</h2>
          <p class="panel-sub">4 independent statuses tracked per shipment without conflict</p>
        </div>
      </div>
      ${renderShipmentsTableHtml(state, state.shipments.slice(0, 6))}
    </section>
  `;
}

function getRoleActionQueue(state) {
  const docsByShip = groupDocsByShipment(state.documents);
  const items = [];

  for (const s of state.shipments) {
    const docs = docsByShip.get(s.id) || [];
    const readiness = getExportDocReadiness(docs);

    if (state.currentRole === 'exporter') {
      if (readiness.flaggedExport.length > 0) {
        items.push({ shipment: s, reason: `Re-upload flagged: ${readiness.flaggedExport.join(', ')}` });
      } else if (['BOOKED', 'DOCS_PENDING'].includes(s.lifecycleStatus) && readiness.missingExport.length > 0) {
        items.push({ shipment: s, reason: `Upload missing: ${readiness.missingExport.join(', ')}` });
      }
    } else if (state.currentRole === 'forwarder') {
      if (['DOCS_PENDING', 'READY_FOR_DISPATCH'].includes(s.lifecycleStatus)) {
        if (!s.carrierName || !s.trackingRef) {
          items.push({ shipment: s, reason: 'Assign carrier & tracking reference' });
        } else if (!readiness.hasTransportDoc) {
          items.push({ shipment: s, reason: 'Upload Bill of Lading or Air Waybill' });
        } else if (canDispatch(s, docs).allowed) {
          items.push({ shipment: s, reason: 'Ready to dispatch shipment' });
        }
      }
    } else if (state.currentRole === 'broker') {
      const pendingDocs = docs.filter((d) => getLatestDocVersion(d)?.status === 'PENDING_REVIEW');
      if (s.lifecycleStatus === 'CUSTOMS_HOLD') {
        items.push({ shipment: s, reason: 'Active Customs Hold — review & resolve' });
      } else if (pendingDocs.length > 0) {
        items.push({ shipment: s, reason: `${pendingDocs.length} document(s) pending broker verification` });
      } else if (s.lifecycleStatus === 'CUSTOMS_PROCESSING') {
        items.push({ shipment: s, reason: 'Review & grant Customs Clearance' });
      }
    } else if (state.currentRole === 'transporter') {
      if (s.lifecycleStatus === 'CUSTOMS_CLEARED') {
        items.push({ shipment: s, reason: 'Customs cleared — start Out for Delivery' });
      } else if (s.lifecycleStatus === 'OUT_FOR_DELIVERY') {
        items.push({ shipment: s, reason: 'Upload POD with receiver name & mark Delivered' });
      } else if (s.lifecycleStatus === 'IN_TRANSIT') {
        items.push({ shipment: s, reason: 'Log transit checkpoint or arrival at destination customs' });
      }
    }
  }
  return items;
}

function renderShipmentsView(state) {
  const filtered = filterShipments(state);

  return `
    ${renderKpiCards(state)}
    <section class="panel">
      <div class="toolbar">
        <div class="search-box">
          <input
            type="search"
            id="shipment-search"
            placeholder="Search by ID, port, cargo, HS code, carrier..."
            value="${escapeHtml(state.filters.search)}"
          />
        </div>
        <div class="toolbar-controls">
          <select id="shipment-stage-filter" aria-label="Filter by lifecycle stage">
            <option value="ALL" ${state.filters.stage === 'ALL' ? 'selected' : ''}>All Lifecycle Stages</option>
            ${LIFECYCLE_STAGES.map(
              (st) => `<option value="${escapeHtml(st)}" ${state.filters.stage === st ? 'selected' : ''}>${escapeHtml(LIFECYCLE_LABELS[st])}</option>`
            ).join('')}
          </select>
        </div>
      </div>

      ${
        filtered.length === 0
          ? `<div class="empty-state">No shipments match your filter criteria.</div>`
          : renderShipmentsTableHtml(state, filtered)
      }
    </section>
  `;
}

function filterShipments(state) {
  const q = state.filters.search.trim().toLowerCase();
  const stage = state.filters.stage;
  return state.shipments.filter((s) => {
    if (stage !== 'ALL' && s.lifecycleStatus !== stage) return false;
    if (!q) return true;
    const hay = [
      s.id,
      s.originPort,
      s.destinationPort,
      s.cargoDescription,
      s.hsCode,
      s.carrierName,
      s.trackingRef
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  });
}

function renderShipmentsTableHtml(state, list) {
  return `
    <div class="table-wrap">
      <table class="data-table">
        <thead>
          <tr>
            <th>Shipment</th>
            <th>Route &amp; Mode</th>
            <th>Cargo &amp; Value</th>
            <th>Lifecycle</th>
            <th>Docs</th>
            <th>Customs</th>
            <th>Delivery</th>
            <th>ETA</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          ${list
            .map(
              (s) => `
            <tr class="clickable-row ${state.selectedShipmentId === s.id ? 'is-selected' : ''}" data-action="open-shipment" data-id="${escapeHtml(s.id)}">
              <td>
                <div class="cell-primary">${escapeHtml(s.id)}</div>
                <div class="cell-sub">${escapeHtml(s.carrierName || 'Carrier unassigned')}</div>
              </td>
              <td>
                <div class="cell-primary">${escapeHtml(s.originPort)} → ${escapeHtml(s.destinationPort)}</div>
                <div class="cell-sub">${escapeHtml(s.transportMode)} · ${escapeHtml(s.incoterms)}</div>
              </td>
              <td>
                <div class="cell-primary truncate-col" title="${escapeHtml(s.cargoDescription)}">${escapeHtml(s.cargoDescription)}</div>
                <div class="cell-sub">HS ${escapeHtml(s.hsCode)} · ${formatWeight(s.weightKg)} · ${formatCurrency(s.cargoValue, s.currency)}</div>
              </td>
              <td><span class="badge ${lifecycleBadgeClass(s.lifecycleStatus)}">${escapeHtml(LIFECYCLE_LABELS[s.lifecycleStatus])}</span></td>
              <td><span class="badge ${docStatusBadgeClass(s.documentStatus)}">${escapeHtml(DOCUMENT_STATUS_LABELS[s.documentStatus] || s.documentStatus)}</span></td>
              <td><span class="badge ${customsStatusBadgeClass(s.customsStatus)}">${escapeHtml(CUSTOMS_STATUS_LABELS[s.customsStatus] || s.customsStatus)}</span></td>
              <td><span class="badge ${deliveryStatusBadgeClass(s.deliveryStatus)}">${escapeHtml(DELIVERY_STATUS_LABELS[s.deliveryStatus] || s.deliveryStatus)}</span></td>
              <td class="cell-nowrap">${formatDate(s.etaDate)}</td>
              <td class="cell-actions">
                <button type="button" class="btn btn-sm btn-secondary" data-action="open-shipment" data-id="${escapeHtml(s.id)}">Inspect</button>
              </td>
            </tr>
          `
            )
            .join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderAlertsView(state) {
  const sev = state.filters.alertSeverity;
  const filtered = state.alerts.filter((a) => (sev === 'ALL' ? true : a.severity === sev));

  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <h2>Smart Operational Alerts (${filtered.length})</h2>
          <p class="panel-sub">Automatically deduplicated across missing/flagged docs, customs holds, dispatch readiness, and upcoming deliveries.</p>
        </div>
        <div class="filter-pills">
          ${['ALL', 'CRITICAL', 'WARNING', 'INFO']
            .map(
              (f) => `
            <button
              type="button"
              class="pill-btn ${sev === f ? 'is-active' : ''}"
              data-action="filter-alerts"
              data-severity="${f}"
            >${f}</button>
          `
            )
            .join('')}
        </div>
      </div>
      ${
        filtered.length === 0
          ? `<div class="empty-state">No alerts match this severity filter.</div>`
          : `<div class="alert-stack">${filtered.map((a) => renderAlertRowHtml(a, false)).join('')}</div>`
      }
    </section>
  `;
}

function renderAlertRowHtml(alert, compact = false) {
  const sevClass =
    alert.severity === 'CRITICAL'
      ? 'alert-critical'
      : alert.severity === 'WARNING'
        ? 'alert-warning'
        : 'alert-info';

  return `
    <div class="alert-card ${sevClass} ${alert.acknowledged ? 'is-acked' : ''}">
      <div class="alert-body">
        <div class="alert-head">
          <span class="sev-tag">${escapeHtml(alert.severity)}</span>
          <strong>${escapeHtml(alert.title)}</strong>
          ${alert.targetRole ? roleBadgeHtml(alert.targetRole) : ''}
          ${alert.acknowledged ? `<span class="acked-tag">Acknowledged</span>` : ''}
        </div>
        <p class="alert-msg">${escapeHtml(alert.message)}</p>
      </div>
      <div class="alert-actions">
        <button type="button" class="btn btn-sm btn-ghost" data-action="open-shipment" data-id="${escapeHtml(alert.shipmentId)}">Open</button>
        ${
          !compact || !alert.acknowledged
            ? `<button
                type="button"
                class="btn btn-sm ${alert.acknowledged ? 'btn-ghost' : 'btn-secondary'}"
                data-action="toggle-alert-ack"
                data-id="${escapeHtml(alert.id)}"
                data-ack="${alert.acknowledged ? 'false' : 'true'}"
              >${alert.acknowledged ? 'Reopen' : 'Acknowledge'}</button>`
            : ''
        }
      </div>
    </div>
  `;
}

function renderAuditView(state) {
  return `
    <section class="panel">
      <div class="panel-header">
        <div>
          <h2>Immutable Chronological Audit Ledger</h2>
          <p class="panel-sub">Every shipment creation, state transition, document upload/review, and transit checkpoint recorded atomically.</p>
        </div>
      </div>
      ${
        state.auditLogs.length === 0
          ? `<div class="empty-state">No audit records yet.</div>`
          : `<div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Shipment</th>
                    <th>Partner Role</th>
                    <th>Event</th>
                    <th>Summary</th>
                  </tr>
                </thead>
                <tbody>
                  ${state.auditLogs
                    .map(
                      (log) => `
                    <tr>
                      <td class="cell-nowrap">${formatDateTime(log.timestamp)}</td>
                      <td>
                        <button type="button" class="link-btn" data-action="open-shipment" data-id="${escapeHtml(log.shipmentId)}">
                          ${escapeHtml(log.shipmentId)}
                        </button>
                      </td>
                      <td>${roleBadgeHtml(log.actorRole)}</td>
                      <td><code class="event-code">${escapeHtml(log.action)}</code></td>
                      <td>${escapeHtml(log.summary)}</td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    </section>
  `;
}

// ============================================================================
// Slide-Over Shipment Detail Drawer
// ============================================================================

function groupDocsByShipment(documents) {
  const map = new Map();
  for (const doc of documents) {
    if (!map.has(doc.shipmentId)) map.set(doc.shipmentId, []);
    map.get(doc.shipmentId).push(doc);
  }
  return map;
}

export function renderDrawer(state) {
  const root = document.getElementById('drawer-root');
  if (!root) return;

  const shipment = state.shipments.find((s) => s.id === state.selectedShipmentId);
  if (!shipment) {
    root.innerHTML = '';
    root.classList.remove('is-open');
    return;
  }

  const docs = state.documents.filter((d) => d.shipmentId === shipment.id);
  const checkpoints = state.checkpoints.filter((c) => c.shipmentId === shipment.id);
  const auditLogs = state.auditLogs.filter((a) => a.shipmentId === shipment.id);
  const messages = state.messages.filter((m) => m.shipmentId === shipment.id);
  const tab = state.drawerTab || 'overview';

  root.classList.add('is-open');
  root.innerHTML = `
    <div class="drawer-backdrop" data-action="close-drawer"></div>
    <aside class="drawer-panel" role="dialog" aria-modal="true" aria-label="Shipment ${escapeHtml(shipment.id)} details">
      <div class="drawer-header">
        <div>
          <div class="drawer-id-row">
            <h2>${escapeHtml(shipment.id)}</h2>
            <span class="badge ${lifecycleBadgeClass(shipment.lifecycleStatus)}">${escapeHtml(LIFECYCLE_LABELS[shipment.lifecycleStatus])}</span>
          </div>
          <div class="drawer-route">${escapeHtml(shipment.originPort)} → ${escapeHtml(shipment.destinationPort)} · ${escapeHtml(shipment.transportMode)}</div>
        </div>
        <button type="button" class="icon-close-btn" data-action="close-drawer" aria-label="Close drawer">×</button>
      </div>

      <div class="status-strip">
        <div class="status-box">
          <span>Shipment Lifecycle</span>
          <strong class="badge ${lifecycleBadgeClass(shipment.lifecycleStatus)}">${escapeHtml(LIFECYCLE_LABELS[shipment.lifecycleStatus])}</strong>
        </div>
        <div class="status-box">
          <span>Documents</span>
          <strong class="badge ${docStatusBadgeClass(shipment.documentStatus)}">${escapeHtml(DOCUMENT_STATUS_LABELS[shipment.documentStatus])}</strong>
        </div>
        <div class="status-box">
          <span>Customs</span>
          <strong class="badge ${customsStatusBadgeClass(shipment.customsStatus)}">${escapeHtml(CUSTOMS_STATUS_LABELS[shipment.customsStatus])}</strong>
        </div>
        <div class="status-box">
          <span>Delivery</span>
          <strong class="badge ${deliveryStatusBadgeClass(shipment.deliveryStatus)}">${escapeHtml(DELIVERY_STATUS_LABELS[shipment.deliveryStatus])}</strong>
        </div>
      </div>

      <div class="drawer-tabs" role="tablist">
        <button type="button" class="drawer-tab ${tab === 'overview' ? 'is-active' : ''}" data-action="switch-drawer-tab" data-tab="overview">Overview &amp; Actions</button>
        <button type="button" class="drawer-tab ${tab === 'documents' ? 'is-active' : ''}" data-action="switch-drawer-tab" data-tab="documents">Documents (${docs.length})</button>
        <button type="button" class="drawer-tab ${tab === 'timeline' ? 'is-active' : ''}" data-action="switch-drawer-tab" data-tab="timeline">Timeline (${auditLogs.length})</button>
        <button type="button" class="drawer-tab ${tab === 'chat' ? 'is-active' : ''}" data-action="switch-drawer-tab" data-tab="chat">Partner Chat (${messages.length})</button>
      </div>

      <div class="drawer-body">
        ${
          tab === 'overview'
            ? renderDrawerOverviewTab(state, shipment, docs)
            : tab === 'documents'
              ? renderDrawerDocumentsTab(state, shipment, docs)
              : tab === 'timeline'
                ? renderDrawerTimelineTab(state, shipment, checkpoints, auditLogs)
                : renderDrawerChatTab(state, shipment, messages)
        }
      </div>
    </aside>
  `;
}

function renderLifecycleStepper(currentStage) {
  const ordered = [
    'BOOKED',
    'DOCS_PENDING',
    'READY_FOR_DISPATCH',
    'IN_TRANSIT',
    'CUSTOMS_PROCESSING',
    'CUSTOMS_CLEARED',
    'OUT_FOR_DELIVERY',
    'DELIVERED'
  ];
  const effectiveIndex =
    currentStage === 'CUSTOMS_HOLD' ? ordered.indexOf('CUSTOMS_PROCESSING') : ordered.indexOf(currentStage);

  return `
    <div class="stepper">
      ${ordered
        .map((st, idx) => {
          const isHold = currentStage === 'CUSTOMS_HOLD' && st === 'CUSTOMS_PROCESSING';
          const cls = isHold
            ? 'is-hold'
            : idx < effectiveIndex
              ? 'is-done'
              : idx === effectiveIndex
                ? 'is-current'
                : '';
          return `
            <div class="step-item ${cls}">
              <div class="step-dot">${idx < effectiveIndex ? '✓' : idx + 1}</div>
              <div class="step-label">${escapeHtml(isHold ? 'Customs Hold' : LIFECYCLE_LABELS[st])}</div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderGateBlockerList(gateResult) {
  if (gateResult.allowed) return '';
  return `
    <ul class="blocker-list">
      ${gateResult.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
    </ul>
  `;
}

function renderDrawerOverviewTab(state, shipment, docs) {
  const role = state.currentRole;
  const readyGate = canMarkReadyForDispatch(shipment, docs);
  const dispatchGate = canDispatch(shipment, docs);
  const customsEntryGate = canSubmitToCustoms(shipment);
  const clearGate = canClearCustoms(shipment, docs);
  const outGate = canStartOutForDelivery(shipment);
  const deliverGate = canDeliver(shipment, docs);

  return `
    <div class="drawer-section">
      <h3>Workflow State Machine</h3>
      ${renderLifecycleStepper(shipment.lifecycleStatus)}
      ${
        shipment.lifecycleStatus === 'CUSTOMS_HOLD'
          ? `<div class="hold-banner">
              <strong>Customs Hold Active:</strong> ${escapeHtml(shipment.customsHoldReason || 'Hold reason recorded in audit log.')}
            </div>`
          : ''
      }
    </div>

    <div class="drawer-section">
      <h3>Cargo &amp; Trade Metadata</h3>
      <div class="meta-grid">
        <div><span>Cargo</span><strong>${escapeHtml(shipment.cargoDescription)}</strong></div>
        <div><span>HS Code</span><strong>${escapeHtml(shipment.hsCode)}</strong></div>
        <div><span>Gross Weight</span><strong>${formatWeight(shipment.weightKg)}</strong></div>
        <div><span>Declared Value</span><strong>${formatCurrency(shipment.cargoValue, shipment.currency)}</strong></div>
        <div><span>Incoterms</span><strong>${escapeHtml(shipment.incoterms)}</strong></div>
        <div><span>ETA</span><strong>${formatDate(shipment.etaDate)}</strong></div>
        <div><span>Carrier</span><strong>${escapeHtml(shipment.carrierName || 'Unassigned')}</strong></div>
        <div><span>Tracking Ref</span><strong>${escapeHtml(shipment.trackingRef || 'Unassigned')}</strong></div>
      </div>
    </div>

    <div class="drawer-section">
      <div class="section-head-inline">
        <h3>Partner Actions</h3>
        ${roleBadgeHtml(role)}
      </div>

      ${
        role === 'exporter'
          ? `<div class="action-card">
              <h4>Exporter Controls</h4>
              <p class="muted">Upload or re-upload Commercial Invoice, Packing List, and Certificate of Origin in the Documents tab.</p>
              <div class="btn-row">
                <button type="button" class="btn btn-secondary" data-action="switch-drawer-tab" data-tab="documents">Manage Export Docs</button>
                <button
                  type="button"
                  class="btn btn-primary"
                  data-action="mark-ready-dispatch"
                  data-id="${escapeHtml(shipment.id)}"
                  ${readyGate.allowed ? '' : 'disabled'}
                >Mark Ready for Dispatch</button>
              </div>
              ${renderGateBlockerList(readyGate)}
            </div>`
          : ''
      }

      ${
        role === 'forwarder'
          ? `<div class="action-card">
              <h4>Carrier &amp; Dispatch Controls</h4>
              <form id="carrier-form" class="inline-form" data-id="${escapeHtml(shipment.id)}">
                <div class="form-row-2">
                  <label>
                    Carrier Name
                    <input type="text" name="carrierName" required value="${escapeHtml(shipment.carrierName || '')}" placeholder="e.g. Maersk Line / DHL Global" />
                  </label>
                  <label>
                    Tracking / Booking Ref
                    <input type="text" name="trackingRef" required value="${escapeHtml(shipment.trackingRef || '')}" placeholder="e.g. MAEU-9843120" />
                  </label>
                </div>
                <div class="btn-row">
                  <button type="submit" class="btn btn-secondary">Save Carrier &amp; Tracking</button>
                  <button type="button" class="btn btn-ghost" data-action="switch-drawer-tab" data-tab="documents">Upload BoL / AWB</button>
                  <button
                    type="button"
                    class="btn btn-primary"
                    data-action="dispatch-shipment"
                    data-id="${escapeHtml(shipment.id)}"
                    ${dispatchGate.allowed ? '' : 'disabled'}
                  >Dispatch Shipment</button>
                </div>
              </form>
              ${renderGateBlockerList(dispatchGate)}
            </div>`
          : ''
      }

      ${
        role === 'broker'
          ? `<div class="action-card">
              <h4>Customs Broker Controls</h4>
              <div class="btn-row">
                <button
                  type="button"
                  class="btn btn-secondary"
                  data-action="submit-customs"
                  data-id="${escapeHtml(shipment.id)}"
                  ${customsEntryGate.allowed ? '' : 'disabled'}
                >Start Customs Processing</button>

                ${
                  shipment.lifecycleStatus === 'CUSTOMS_HOLD'
                    ? `<button
                        type="button"
                        class="btn btn-warning"
                        data-action="open-resolve-hold"
                        data-id="${escapeHtml(shipment.id)}"
                      >Resolve Customs Hold</button>`
                    : `<button
                        type="button"
                        class="btn btn-danger"
                        data-action="open-place-hold"
                        data-id="${escapeHtml(shipment.id)}"
                        ${shipment.lifecycleStatus === 'CUSTOMS_PROCESSING' ? '' : 'disabled'}
                      >Place Customs Hold</button>`
                }

                <button
                  type="button"
                  class="btn btn-success"
                  data-action="clear-customs"
                  data-id="${escapeHtml(shipment.id)}"
                  ${clearGate.allowed ? '' : 'disabled'}
                >Grant Customs Clearance</button>
              </div>
              ${
                shipment.lifecycleStatus === 'IN_TRANSIT'
                  ? `<p class="muted mt-sm">Shipment is In Transit. Move it into Customs Processing once arrival filing begins.</p>`
                  : renderGateBlockerList(clearGate)
              }
            </div>`
          : ''
      }

      ${
        role === 'transporter'
          ? `<div class="action-card">
              <h4>Transporter Delivery Controls</h4>
              <div class="btn-row">
                ${
                  shipment.lifecycleStatus === 'IN_TRANSIT'
                    ? `<button
                        type="button"
                        class="btn btn-secondary"
                        data-action="submit-customs"
                        data-id="${escapeHtml(shipment.id)}"
                      >Arrived at Destination Customs</button>`
                    : ''
                }
                <button
                  type="button"
                  class="btn btn-secondary"
                  data-action="start-out-for-delivery"
                  data-id="${escapeHtml(shipment.id)}"
                  ${outGate.allowed ? '' : 'disabled'}
                >Start Out for Delivery</button>
                <button type="button" class="btn btn-ghost" data-action="switch-drawer-tab" data-tab="timeline">Log Checkpoint</button>
                <button type="button" class="btn btn-ghost" data-action="switch-drawer-tab" data-tab="documents">Upload POD</button>
                <button
                  type="button"
                  class="btn btn-success"
                  data-action="mark-delivered"
                  data-id="${escapeHtml(shipment.id)}"
                  ${deliverGate.allowed ? '' : 'disabled'}
                >Mark Delivered</button>
              </div>
              ${
                shipment.lifecycleStatus === 'CUSTOMS_CLEARED'
                  ? ''
                  : renderGateBlockerList(deliverGate)
              }
            </div>`
          : ''
      }
    </div>
  `;
}

function renderDrawerDocumentsTab(state, shipment, docs) {
  const role = state.currentRole;
  const docByType = new Map(docs.map((d) => [d.docType, d]));

  return `
    <div class="drawer-section">
      <h3>Compliance &amp; Transport Documents</h3>
      <p class="muted">Accepted formats: PDF, JPG, PNG (max 10 MB). Stored as binary Blobs with full version history in IndexedDB.</p>

      <div class="doc-list">
        ${ALL_DOC_TYPES.map((docType) => {
          const doc = docByType.get(docType) || null;
          const latest = getLatestDocVersion(doc);
          const allowedRole = getAllowedUploadRole(docType);
          const canUpload = role === allowedRole;
          const isRequired = EXPORT_REQUIRED_DOCS.includes(docType);

          let statusPill = `<span class="badge badge-slate">Not Uploaded</span>`;
          if (latest) {
            if (latest.status === 'VERIFIED') statusPill = `<span class="badge badge-green">Verified · v${latest.version}</span>`;
            else if (latest.status === 'FLAGGED') statusPill = `<span class="badge badge-red">Flagged · v${latest.version}</span>`;
            else statusPill = `<span class="badge badge-amber">Pending Review · v${latest.version}</span>`;
          }

          return `
            <div class="doc-card ${latest?.status === 'FLAGGED' ? 'is-flagged' : ''}">
              <div class="doc-card-head">
                <div>
                  <div class="doc-title">
                    <strong>${escapeHtml(docType)}</strong>
                    ${isRequired ? `<span class="req-tag">Required</span>` : ''}
                    ${TRANSPORT_DOC_TYPES.includes(docType) ? `<span class="opt-tag">Either BoL or AWB</span>` : ''}
                  </div>
                  <div class="doc-owner">Owner: ${roleBadgeHtml(allowedRole)}</div>
                </div>
                <div>${statusPill}</div>
              </div>

              ${
                latest
                  ? `<div class="doc-meta">
                      <span><strong>${escapeHtml(latest.fileName)}</strong> (${formatFileSize(latest.size)})</span>
                      <span>Uploaded ${formatDateTime(latest.uploadedAt)}</span>
                      ${latest.receiverName ? `<span>Receiver: <strong>${escapeHtml(latest.receiverName)}</strong></span>` : ''}
                    </div>
                    ${
                      latest.status === 'FLAGGED'
                        ? `<div class="flag-reason"><strong>Broker Flag Reason:</strong> ${escapeHtml(latest.flagReason)}</div>`
                        : ''
                    }
                    <div class="doc-actions">
                      <button type="button" class="btn btn-sm btn-secondary" data-action="preview-doc" data-doc-id="${escapeHtml(doc.id)}">Preview</button>
                      <button type="button" class="btn btn-sm btn-ghost" data-action="download-doc" data-doc-id="${escapeHtml(doc.id)}">Download</button>
                      ${
                        role === 'broker' && docType !== POD_DOC_TYPE
                          ? `
                            <button
                              type="button"
                              class="btn btn-sm btn-success"
                              data-action="verify-doc"
                              data-doc-id="${escapeHtml(doc.id)}"
                              ${latest.status === 'VERIFIED' ? 'disabled' : ''}
                            >Verify</button>
                            <button
                              type="button"
                              class="btn btn-sm btn-danger"
                              data-action="open-flag-doc"
                              data-doc-id="${escapeHtml(doc.id)}"
                            >Flag</button>
                          `
                          : ''
                      }
                    </div>`
                  : `<div class="doc-empty">No file uploaded yet.</div>`
              }

              ${
                canUpload
                  ? `<form class="upload-form" data-shipment-id="${escapeHtml(shipment.id)}" data-doc-type="${escapeHtml(docType)}">
                      ${
                        docType === POD_DOC_TYPE
                          ? `<input type="text" name="receiverName" class="pod-receiver-input" required placeholder="Receiver full name (required)" value="${escapeHtml(latest?.receiverName || '')}" />`
                          : ''
                      }
                      <label class="file-picker-label">
                        <span>${latest ? `Re-upload v${latest.version + 1} (PDF/JPG/PNG)` : 'Select PDF/JPG/PNG file'}</span>
                        <input type="file" name="docFile" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" required />
                      </label>
                      <button type="submit" class="btn btn-sm btn-primary">${latest ? 'Upload New Version' : 'Upload File'}</button>
                    </form>`
                  : ''
              }
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function renderDrawerTimelineTab(state, shipment, checkpoints, auditLogs) {
  const canLogCheckpoint = state.currentRole === 'transporter';

  return `
    <div class="drawer-section">
      <h3>Transit Checkpoints</h3>
      ${
        canLogCheckpoint
          ? `<form id="checkpoint-form" class="checkpoint-form" data-id="${escapeHtml(shipment.id)}">
              <div class="form-row-2">
                <label>
                  Location / Hub
                  <input type="text" name="location" required placeholder="e.g. Singapore Bonded Terminal" />
                </label>
                <label>
                  Milestone Tag
                  <select name="statusTag">
                    <option value="TRANSIT_UPDATE">Transit Update</option>
                    <option value="DEPARTED_ORIGIN">Departed Origin</option>
                    <option value="ARRIVED_GATEWAY">Arrived Destination Gateway</option>
                    <option value="CUSTOMS_HANDOFF">Submitted to Customs</option>
                    <option value="OUT_FOR_DELIVERY">Out for Last-Mile Delivery</option>
                  </select>
                </label>
              </div>
              <label>
                Checkpoint Notes
                <input type="text" name="notes" required placeholder="Container seal intact, temperature nominal..." />
              </label>
              <button type="submit" class="btn btn-sm btn-primary">Log Transit Checkpoint</button>
            </form>`
          : ''
      }

      ${
        checkpoints.length === 0
          ? `<div class="empty-state">No transit checkpoints logged yet.</div>`
          : `<ul class="timeline-list">
              ${checkpoints
                .map(
                  (c) => `
                <li class="timeline-item">
                  <div class="timeline-dot"></div>
                  <div class="timeline-content">
                    <div class="timeline-head">
                      <strong>${escapeHtml(c.location)}</strong>
                      <span class="badge badge-blue">${escapeHtml(c.statusTag)}</span>
                      <span class="timeline-time">${formatDateTime(c.timestamp)}</span>
                    </div>
                    <p>${escapeHtml(c.notes)}</p>
                  </div>
                </li>
              `
                )
                .join('')}
            </ul>`
      }
    </div>

    <div class="drawer-section">
      <h3>Immutable Audit Trail</h3>
      ${
        auditLogs.length === 0
          ? `<div class="empty-state">No audit events recorded.</div>`
          : `<ul class="timeline-list">
              ${auditLogs
                .map(
                  (a) => `
                <li class="timeline-item">
                  <div class="timeline-dot is-audit"></div>
                  <div class="timeline-content">
                    <div class="timeline-head">
                      ${roleBadgeHtml(a.actorRole)}
                      <code class="event-code">${escapeHtml(a.action)}</code>
                      <span class="timeline-time">${formatDateTime(a.timestamp)}</span>
                    </div>
                    <p>${escapeHtml(a.summary)}</p>
                  </div>
                </li>
              `
                )
                .join('')}
            </ul>`
      }
    </div>
  `;
}

function renderDrawerChatTab(state, shipment, messages) {
  return `
    <div class="chat-container">
      <div class="chat-thread" id="chat-thread">
        ${
          messages.length === 0
            ? `<div class="empty-state">No partner messages on ${escapeHtml(shipment.id)} yet. Start a thread below as ${escapeHtml(ROLES[state.currentRole].label)}.</div>`
            : messages
                .map(
                  (m) => `
                <div class="chat-bubble ${m.senderRole === state.currentRole ? 'is-own' : ''}">
                  <div class="chat-meta">
                    ${roleBadgeHtml(m.senderRole)}
                    <span>${formatDateTime(m.timestamp)}</span>
                  </div>
                  <div class="chat-text">${escapeHtml(m.text)}</div>
                </div>
              `
                )
                .join('')
        }
      </div>
      <form id="chat-form" class="chat-composer" data-id="${escapeHtml(shipment.id)}">
        <input
          type="text"
          name="message"
          required
          maxlength="600"
          placeholder="Message partners as ${escapeHtml(ROLES[state.currentRole].label)}..."
        />
        <button type="submit" class="btn btn-primary">Send</button>
      </form>
    </div>
  `;
}

// ============================================================================
// Modals (Create Shipment, Document Preview, Reason Input, Confirmation)
// ============================================================================

let activePreviewObjectUrl = null;

export function closeModal() {
  if (activePreviewObjectUrl) {
    URL.revokeObjectURL(activePreviewObjectUrl);
    activePreviewObjectUrl = null;
  }
  const root = document.getElementById('modal-root');
  if (root) root.innerHTML = '';
}

export function openCreateShipmentModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;

  const defaultEta = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);

  root.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="Create new shipment">
        <div class="modal-header">
          <h2>Create New Export Shipment</h2>
          <button type="button" class="icon-close-btn" data-action="close-modal" aria-label="Close modal">×</button>
        </div>
        <form id="create-shipment-form" class="modal-form" novalidate>
          <div class="form-row-2">
            <label>
              Origin Port / City *
              <input type="text" name="originPort" required placeholder="e.g. Mumbai (INBOM)" />
              <span class="field-err" data-err="originPort"></span>
            </label>
            <label>
              Destination Port / City *
              <input type="text" name="destinationPort" required placeholder="e.g. Rotterdam (NLRTM)" />
              <span class="field-err" data-err="destinationPort"></span>
            </label>
          </div>
          <label>
            Cargo Description *
            <input type="text" name="cargoDescription" required placeholder="e.g. Industrial Precision Valves (20 Pallets)" />
            <span class="field-err" data-err="cargoDescription"></span>
          </label>
          <div class="form-row-3">
            <label>
              HS Code *
              <input type="text" name="hsCode" required placeholder="e.g. 8481.80" />
              <span class="field-err" data-err="hsCode"></span>
            </label>
            <label>
              Weight (kg) *
              <input type="number" name="weightKg" min="0.01" step="any" required placeholder="2500" />
              <span class="field-err" data-err="weightKg"></span>
            </label>
            <label>
              Cargo Value *
              <input type="number" name="cargoValue" min="0.01" step="any" required placeholder="75000" />
              <span class="field-err" data-err="cargoValue"></span>
            </label>
          </div>
          <div class="form-row-4">
            <label>
              Currency
              <select name="currency">
                ${CURRENCIES.map((c) => `<option value="${c}">${c}</option>`).join('')}
              </select>
            </label>
            <label>
              Incoterms
              <select name="incoterms">
                ${INCOTERMS.map((i) => `<option value="${i}" ${i === 'FOB' ? 'selected' : ''}>${i}</option>`).join('')}
              </select>
            </label>
            <label>
              Transport Mode
              <select name="transportMode">
                ${TRANSPORT_MODES.map((m) => `<option value="${m}">${m}</option>`).join('')}
              </select>
            </label>
            <label>
              ETA Date *
              <input type="date" name="etaDate" required value="${defaultEta}" />
              <span class="field-err" data-err="etaDate"></span>
            </label>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>
            <button type="submit" class="btn btn-primary">Create Booking</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

export function showCreateShipmentErrors(errors) {
  const form = document.getElementById('create-shipment-form');
  if (!form) return;
  form.querySelectorAll('.field-err').forEach((el) => {
    const key = el.getAttribute('data-err');
    el.textContent = errors[key] || '';
  });
}

export function openReasonModal({ title, subtitle, submitLabel, submitClass = 'btn-danger', actionName, targetId }) {
  const root = document.getElementById('modal-root');
  if (!root) return;

  root.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <div class="modal-card modal-sm" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h2>${escapeHtml(title)}</h2>
          <button type="button" class="icon-close-btn" data-action="close-modal" aria-label="Close modal">×</button>
        </div>
        <form id="reason-modal-form" class="modal-form" data-submit-action="${escapeHtml(actionName)}" data-target-id="${escapeHtml(targetId)}">
          <p class="muted">${escapeHtml(subtitle)}</p>
          <label>
            Mandatory Reason (min 5 characters) *
            <textarea name="reason" rows="3" required minlength="5" placeholder="Provide clear audit reason..."></textarea>
          </label>
          <div class="modal-footer">
            <button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>
            <button type="submit" class="btn ${escapeHtml(submitClass)}">${escapeHtml(submitLabel)}</button>
          </div>
        </form>
      </div>
    </div>
  `;
}

export function openConfirmModal({ title, message, confirmLabel, confirmClass = 'btn-danger', actionName }) {
  const root = document.getElementById('modal-root');
  if (!root) return;

  root.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <div class="modal-card modal-sm" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h2>${escapeHtml(title)}</h2>
          <button type="button" class="icon-close-btn" data-action="close-modal" aria-label="Close modal">×</button>
        </div>
        <div class="modal-form">
          <p>${escapeHtml(message)}</p>
          <div class="modal-footer">
            <button type="button" class="btn btn-ghost" data-action="close-modal">Cancel</button>
            <button type="button" class="btn ${escapeHtml(confirmClass)}" data-action="${escapeHtml(actionName)}">${escapeHtml(confirmLabel)}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

export function openDocumentPreviewModal({ docRecord, version, previewUrl }) {
  if (activePreviewObjectUrl) {
    URL.revokeObjectURL(activePreviewObjectUrl);
  }
  activePreviewObjectUrl = previewUrl;

  const root = document.getElementById('modal-root');
  if (!root) return;

  const isPdf = version.mimeType === 'application/pdf';
  const versionsDesc = [...docRecord.versions].reverse();

  root.innerHTML = `
    <div class="modal-backdrop" data-action="close-modal">
      <div class="modal-card modal-lg" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div>
            <h2>${escapeHtml(docRecord.docType)} — v${version.version}</h2>
            <div class="muted">${escapeHtml(version.fileName)} · ${formatFileSize(version.size)} · Uploaded by ${escapeHtml(ROLES[version.uploadedByRole]?.label || version.uploadedByRole)}</div>
          </div>
          <div class="modal-head-actions">
            <select id="preview-version-select" data-doc-id="${escapeHtml(docRecord.id)}" aria-label="Select document version">
              ${versionsDesc
                .map(
                  (v) => `
                <option value="${v.version}" ${v.version === version.version ? 'selected' : ''}>
                  v${v.version} (${v.status}) — ${escapeHtml(v.fileName)}
                </option>
              `
                )
                .join('')}
            </select>
            <button type="button" class="btn btn-sm btn-secondary" data-action="download-doc-version" data-doc-id="${escapeHtml(docRecord.id)}" data-version="${version.version}">Download</button>
            <button type="button" class="icon-close-btn" data-action="close-modal" aria-label="Close preview">×</button>
          </div>
        </div>

        ${
          version.status === 'FLAGGED'
            ? `<div class="hold-banner"><strong>Flagged Reason:</strong> ${escapeHtml(version.flagReason)}</div>`
            : ''
        }

        <div class="preview-frame-wrap">
          ${
            isPdf
              ? `<iframe class="preview-pdf" src="${escapeHtml(previewUrl)}" title="${escapeHtml(version.fileName)}"></iframe>`
              : `<img class="preview-img" src="${escapeHtml(previewUrl)}" alt="${escapeHtml(version.fileName)}" />`
          }
        </div>
      </div>
    </div>
  `;
}

// ============================================================================
// Guided Demo Walkthrough Widget
// ============================================================================

function renderWalkthrough(state) {
  const root = document.getElementById('walkthrough-root');
  if (!root) return;

  if (!state.walkthrough.active) {
    root.innerHTML = '';
    return;
  }

  const idx = state.walkthrough.stepIndex;
  const step = WALKTHROUGH_STEPS[idx];
  if (!step) {
    root.innerHTML = '';
    return;
  }

  root.innerHTML = `
    <div class="walkthrough-card" role="region" aria-label="Guided Demo Walkthrough">
      <div class="wt-header">
        <span class="wt-badge">Guided Demo · Step ${idx + 1} / ${WALKTHROUGH_STEPS.length}</span>
        <button type="button" class="icon-close-btn" data-action="close-walkthrough" aria-label="Close walkthrough">×</button>
      </div>
      <h3>${escapeHtml(step.title)}</h3>
      <p class="wt-summary">${escapeHtml(step.summary)}</p>
      <ul class="wt-tasks">
        ${step.tasks.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}
      </ul>
      <div class="wt-footer">
        <button type="button" class="btn btn-sm btn-ghost" data-action="wt-prev" ${idx === 0 ? 'disabled' : ''}>← Prev</button>
        <button type="button" class="btn btn-sm btn-secondary" data-action="wt-apply-step">Jump to Role &amp; Shipment</button>
        ${
          idx < WALKTHROUGH_STEPS.length - 1
            ? `<button type="button" class="btn btn-sm btn-primary" data-action="wt-next">Next →</button>`
            : `<button type="button" class="btn btn-sm btn-success" data-action="close-walkthrough">Finish</button>`
        }
      </div>
    </div>
  `;
}
