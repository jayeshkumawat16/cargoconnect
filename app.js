// app.js — CargoConnect Application Controller & Event Orchestration

import {
  STORES,
  addChatMessageAtomic,
  addCheckpointAtomic,
  createShipmentAtomic,
  exportFullBackup,
  generateId,
  getAllAlerts,
  getAllAuditLogs,
  getAllDocuments,
  getAllShipments,
  getDocumentById,
  getDocumentsByShipment,
  getMeta,
  getShipmentById,
  importFullBackup,
  openDB,
  promisifyRequest,
  runTransaction,
  setAlertAcknowledged,
  syncAlertsAtomic,
  updateShipmentWithAuditAtomic
} from './db.js';
import {
  ROLES,
  canClearCustoms,
  canDeliver,
  canDispatch,
  canMarkReadyForDispatch,
  canPlaceCustomsHold,
  canResolveCustomsHold,
  canStartOutForDelivery,
  canSubmitToCustoms,
  computeIndependentStatuses,
  evaluateShipmentAlerts,
  validateCarrierInput,
  validateCheckpointInput,
  validateShipmentInput
} from './workflow.js';
import {
  createPreviewUrlForVersion,
  downloadDocumentVersion,
  flagDocument,
  uploadDocument,
  verifyDocument
} from './documents.js';
import { WALKTHROUGH_STEPS, seedDemoDataset } from './demo.js';
import {
  closeModal,
  openConfirmModal,
  openCreateShipmentModal,
  openDocumentPreviewModal,
  openReasonModal,
  renderApp,
  showCreateShipmentErrors,
  showToast,
  withLock
} from './ui.js';

const state = {
  currentRole: 'exporter',
  activeView: 'dashboard',
  selectedShipmentId: null,
  drawerTab: 'overview',
  shipments: [],
  documents: [],
  checkpoints: [],
  auditLogs: [],
  messages: [],
  alerts: [],
  filters: {
    search: '',
    stage: 'ALL',
    alertSeverity: 'ALL'
  },
  walkthrough: {
    active: false,
    stepIndex: 0
  }
};

async function getAllCheckpoints() {
  return runTransaction(STORES.CHECKPOINTS, 'readonly', async (stores) => {
    const items = await promisifyRequest(stores[STORES.CHECKPOINTS].getAll());
    return items.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));
  });
}

async function getAllMessages() {
  return runTransaction(STORES.MESSAGES, 'readonly', async (stores) => {
    const items = await promisifyRequest(stores[STORES.MESSAGES].getAll());
    return items.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  });
}

/**
 * Reload all IndexedDB stores, recompute deduplicated rule-based alerts, and re-render UI.
 */
async function refreshStateAndRender(preserveSearchFocus = false) {
  let activeSearchSelection = null;
  const activeEl = document.activeElement;
  if (preserveSearchFocus && activeEl && activeEl.id === 'shipment-search') {
    activeSearchSelection = {
      start: activeEl.selectionStart,
      end: activeEl.selectionEnd
    };
  }

  const [shipments, documents, checkpoints, auditLogs, messages, existingAlerts] = await Promise.all([
    getAllShipments(),
    getAllDocuments(),
    getAllCheckpoints(),
    getAllAuditLogs(),
    getAllMessages(),
    getAllAlerts()
  ]);

  const computedAlerts = evaluateShipmentAlerts(shipments, documents, existingAlerts);
  await syncAlertsAtomic(computedAlerts);
  const syncedAlerts = await getAllAlerts();

  state.shipments = shipments;
  state.documents = documents;
  state.checkpoints = checkpoints;
  state.auditLogs = auditLogs;
  state.messages = messages;
  state.alerts = syncedAlerts;

  if (state.selectedShipmentId && !shipments.some((s) => s.id === state.selectedShipmentId)) {
    state.selectedShipmentId = null;
  }

  renderApp(state);

  if (activeSearchSelection) {
    const searchInput = document.getElementById('shipment-search');
    if (searchInput) {
      searchInput.focus();
      searchInput.setSelectionRange(activeSearchSelection.start, activeSearchSelection.end);
    }
  }
}

/**
 * Generate sequential friendly shipment IDs like CC-2026-108.
 */
function nextShipmentId() {
  let maxNum = 100;
  for (const s of state.shipments) {
    const match = /^CC-2026-(\d+)$/.exec(s.id);
    if (match) {
      const n = Number(match[1]);
      if (n > maxNum) maxNum = n;
    }
  }
  return `CC-2026-${maxNum + 1}`;
}

// ============================================================================
// Domain Action Handlers
// ============================================================================

async function handleCreateShipment(form) {
  if (state.currentRole !== 'exporter') {
    throw new Error('Only the Exporter role can create new shipments.');
  }

  const fd = new FormData(form);
  const raw = Object.fromEntries(fd.entries());
  const validation = validateShipmentInput(raw);

  if (!validation.valid) {
    showCreateShipmentErrors(validation.errors);
    showToast('Please correct the highlighted validation errors.', 'error');
    return;
  }

  const nowIso = new Date().toISOString();
  const id = nextShipmentId();
  const draft = {
    id,
    ...validation.sanitized,
    carrierName: '',
    trackingRef: '',
    lifecycleStatus: 'BOOKED',
    customsHoldReason: null,
    customsClearedAt: null,
    deliveredAt: null,
    createdAt: nowIso,
    updatedAt: nowIso
  };
  const statuses = computeIndependentStatuses(draft, []);
  const shipment = { ...draft, ...statuses };

  const auditEntry = {
    id: generateId('audit'),
    shipmentId: id,
    timestamp: nowIso,
    actorRole: state.currentRole,
    action: 'SHIPMENT_CREATED',
    summary: `Created booking ${id} (${shipment.originPort} -> ${shipment.destinationPort}, ${shipment.weightKg} kg, ${shipment.currency} ${shipment.cargoValue}).`
  };

  await createShipmentAtomic(shipment, auditEntry);
  closeModal();
  state.selectedShipmentId = id;
  state.drawerTab = 'documents';
  await refreshStateAndRender();
  showToast(`Booking ${id} created. Upload export documents next.`, 'success');
}

async function handleSaveCarrier(form) {
  if (state.currentRole !== 'forwarder') {
    throw new Error('Only the Freight Forwarder role can assign carrier & tracking.');
  }

  const shipmentId = form.getAttribute('data-id');
  const fd = new FormData(form);
  const check = validateCarrierInput({
    carrierName: fd.get('carrierName'),
    trackingRef: fd.get('trackingRef')
  });

  if (!check.valid) {
    const firstErr = Object.values(check.errors)[0];
    throw new Error(firstErr);
  }

  const [shipment, docs] = await Promise.all([
    getShipmentById(shipmentId),
    getDocumentsByShipment(shipmentId)
  ]);
  if (!shipment) throw new Error('Shipment not found.');

  const nowIso = new Date().toISOString();
  const draft = {
    ...shipment,
    carrierName: check.sanitized.carrierName,
    trackingRef: check.sanitized.trackingRef,
    updatedAt: nowIso
  };
  const updated = { ...draft, ...computeIndependentStatuses(draft, docs) };

  await updateShipmentWithAuditAtomic(updated, {
    id: generateId('audit'),
    shipmentId,
    timestamp: nowIso,
    actorRole: state.currentRole,
    action: 'CARRIER_ASSIGNED',
    summary: `Assigned carrier ${updated.carrierName} (Ref: ${updated.trackingRef}).`
  });

  await refreshStateAndRender();
  showToast('Carrier and tracking reference saved.', 'success');
}

async function transitionLifecycle({ shipmentId, allowedRole, gateCheck, nextLifecycle, actionCode, summaryBuilder, extraFields = {} }) {
  if (allowedRole && state.currentRole !== allowedRole) {
    const allowedLabel = Array.isArray(allowedRole)
      ? allowedRole.map((r) => ROLES[r]?.label || r).join(' or ')
      : ROLES[allowedRole]?.label || allowedRole;
    throw new Error(`Action restricted to ${allowedLabel}.`);
  }

  const [shipment, docs] = await Promise.all([
    getShipmentById(shipmentId),
    getDocumentsByShipment(shipmentId)
  ]);
  if (!shipment) throw new Error('Shipment not found.');

  const gate = gateCheck(shipment, docs);
  if (!gate.allowed) {
    throw new Error(gate.reasons[0]);
  }

  const nowIso = new Date().toISOString();
  const draft = {
    ...shipment,
    ...extraFields,
    lifecycleStatus: nextLifecycle,
    updatedAt: nowIso
  };
  const updated = { ...draft, ...computeIndependentStatuses(draft, docs) };

  await updateShipmentWithAuditAtomic(updated, {
    id: generateId('audit'),
    shipmentId,
    timestamp: nowIso,
    actorRole: state.currentRole,
    action: actionCode,
    summary: summaryBuilder(updated)
  });

  await refreshStateAndRender();
}

async function handleDocumentUpload(form) {
  const shipmentId = form.getAttribute('data-shipment-id');
  const docType = form.getAttribute('data-doc-type');
  const fileInput = form.querySelector('input[type="file"]');
  const receiverInput = form.querySelector('input[name="receiverName"]');

  const file = fileInput?.files?.[0];
  if (!file) {
    throw new Error('Please choose a PDF, JPG, or PNG file first.');
  }

  const receiverName = receiverInput ? receiverInput.value : '';
  await uploadDocument({
    shipmentId,
    docType,
    file,
    role: state.currentRole,
    receiverName
  });

  await refreshStateAndRender();
  showToast(`${docType} uploaded and saved to IndexedDB.`, 'success');
}

async function handlePreviewDocument(docId, requestedVersion = null) {
  const docRecord = await getDocumentById(docId);
  if (!docRecord || !docRecord.versions.length) {
    throw new Error('Document record not found.');
  }
  const version = requestedVersion
    ? docRecord.versions.find((v) => v.version === Number(requestedVersion))
    : docRecord.versions[docRecord.versions.length - 1];

  if (!version) throw new Error('Requested version not found.');
  const { url } = await createPreviewUrlForVersion(version);
  openDocumentPreviewModal({ docRecord, version, previewUrl: url });
}

async function handleDownloadDocument(docId, requestedVersion = null) {
  const docRecord = await getDocumentById(docId);
  if (!docRecord || !docRecord.versions.length) {
    throw new Error('Document record not found.');
  }
  const version = requestedVersion
    ? docRecord.versions.find((v) => v.version === Number(requestedVersion))
    : docRecord.versions[docRecord.versions.length - 1];

  if (!version) throw new Error('Requested version not found.');
  await downloadDocumentVersion(version);
  showToast(`Downloading ${version.fileName}`, 'info');
}

async function handleReasonModalSubmit(form) {
  const submitAction = form.getAttribute('data-submit-action');
  const targetId = form.getAttribute('data-target-id');
  const reason = new FormData(form).get('reason');

  if (submitAction === 'flag-doc') {
    await flagDocument({ docId: targetId, role: state.currentRole, reason });
    closeModal();
    await refreshStateAndRender();
    showToast('Document flagged. Alert dispatched to uploader.', 'warning');
  } else if (submitAction === 'place-hold') {
    await transitionLifecycle({
      shipmentId: targetId,
      allowedRole: 'broker',
      gateCheck: (s) => canPlaceCustomsHold(s, reason),
      nextLifecycle: 'CUSTOMS_HOLD',
      actionCode: 'CUSTOMS_HOLD_PLACED',
      extraFields: { customsHoldReason: String(reason).trim() },
      summaryBuilder: () => `Placed Customs Hold: ${String(reason).trim()}`
    });
    closeModal();
    showToast('Customs Hold placed and recorded in audit trail.', 'warning');
  } else if (submitAction === 'resolve-hold') {
    await transitionLifecycle({
      shipmentId: targetId,
      allowedRole: 'broker',
      gateCheck: (s) => canResolveCustomsHold(s, reason),
      nextLifecycle: 'CUSTOMS_PROCESSING',
      actionCode: 'CUSTOMS_HOLD_RESOLVED',
      extraFields: { customsHoldReason: null },
      summaryBuilder: () => `Resolved Customs Hold: ${String(reason).trim()}`
    });
    closeModal();
    showToast('Customs Hold resolved. Shipment returned to Customs Processing.', 'success');
  }
}

async function handleLogCheckpoint(form) {
  if (state.currentRole !== 'transporter') {
    throw new Error('Only the Transporter role can log transit checkpoints.');
  }

  const shipmentId = form.getAttribute('data-id');
  const fd = new FormData(form);
  const check = validateCheckpointInput({
    location: fd.get('location'),
    notes: fd.get('notes'),
    statusTag: fd.get('statusTag')
  });

  if (!check.valid) {
    throw new Error(Object.values(check.errors)[0]);
  }

  const shipment = await getShipmentById(shipmentId);
  if (!shipment) throw new Error('Shipment not found.');

  const nowIso = new Date().toISOString();
  const checkpoint = {
    id: generateId('chk'),
    shipmentId,
    ...check.sanitized,
    loggedByRole: state.currentRole,
    timestamp: nowIso
  };

  await addCheckpointAtomic({
    checkpoint,
    shipment: { ...shipment, updatedAt: nowIso },
    auditEntry: {
      id: generateId('audit'),
      shipmentId,
      timestamp: nowIso,
      actorRole: state.currentRole,
      action: 'CHECKPOINT_LOGGED',
      summary: `Checkpoint at ${checkpoint.location} [${checkpoint.statusTag}]: ${checkpoint.notes}`
    }
  });

  await refreshStateAndRender();
  showToast('Transit checkpoint recorded.', 'success');
}

async function handlePostMessage(form) {
  const shipmentId = form.getAttribute('data-id');
  const input = form.querySelector('input[name="message"]');
  const text = String(input?.value || '').trim();
  if (!text) return;

  await addChatMessageAtomic({
    id: generateId('msg'),
    shipmentId,
    senderRole: state.currentRole,
    text,
    timestamp: new Date().toISOString()
  });

  await refreshStateAndRender();
  const thread = document.getElementById('chat-thread');
  if (thread) thread.scrollTop = thread.scrollHeight;
}

async function handleExportBackup() {
  const backup = await exportFullBackup();
  const jsonStr = JSON.stringify(backup, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = `cargoconnect-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  showToast('Full JSON backup (including document blobs) downloaded.', 'success');
}

async function handleRestoreBackupFile(file) {
  if (!file) return;
  const text = await file.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (_) {
    throw new Error('Selected file is not valid JSON.');
  }
  await importFullBackup(parsed);
  state.selectedShipmentId = null;
  await refreshStateAndRender();
  showToast('Database restored cleanly from JSON backup.', 'success');
}

async function handleResetDemo() {
  await seedDemoDataset();
  closeModal();
  state.selectedShipmentId = null;
  state.walkthrough.active = false;
  await refreshStateAndRender();
  showToast('Demo dataset reset to clean initial state.', 'success');
}

function applyWalkthroughStep(index) {
  const step = WALKTHROUGH_STEPS[index];
  if (!step) return;
  state.currentRole = step.role;
  state.activeView = step.view;
  state.selectedShipmentId = step.shipmentId || null;
  if (step.shipmentId) {
    state.drawerTab = step.id === 'step-1' || step.id === 'step-3' ? 'documents' : 'overview';
  }
  renderApp(state);
}

// ============================================================================
// Global Event Delegation
// ============================================================================

function bindEvents() {
  document.addEventListener('click', async (event) => {
    const actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;

    const action = actionEl.getAttribute('data-action');
    const id = actionEl.getAttribute('data-id');

    // Prevent clicking row action when clicking nested button inside row
    if (actionEl.tagName === 'TR' && event.target.closest('button')) {
      return;
    }

    try {
      switch (action) {
        case 'toggle-sidebar':
          document.body.classList.toggle('sidebar-open');
          break;

        case 'switch-role': {
          const nextRole = actionEl.getAttribute('data-role');
          if (ROLES[nextRole]) {
            state.currentRole = nextRole;
            document.body.classList.remove('sidebar-open');
            renderApp(state);
            showToast(`Switched partner role to ${ROLES[nextRole].label}.`, 'info', 2500);
          }
          break;
        }

        case 'nav': {
          const view = actionEl.getAttribute('data-view');
          if (view) {
            state.activeView = view;
            document.body.classList.remove('sidebar-open');
            renderApp(state);
          }
          break;
        }

        case 'open-shipment':
          state.selectedShipmentId = id;
          state.drawerTab = 'overview';
          renderApp(state);
          break;

        case 'close-drawer':
          state.selectedShipmentId = null;
          renderApp(state);
          break;

        case 'switch-drawer-tab':
          state.drawerTab = actionEl.getAttribute('data-tab') || 'overview';
          renderApp(state);
          break;

        case 'open-create-modal':
          openCreateShipmentModal();
          break;

        case 'close-modal':
          if (actionEl.classList.contains('modal-backdrop') && event.target !== actionEl) {
            break;
          }
          closeModal();
          break;

        case 'filter-alerts':
          state.filters.alertSeverity = actionEl.getAttribute('data-severity') || 'ALL';
          renderApp(state);
          break;

        case 'toggle-alert-ack':
          await withLock(`ack_${id}`, actionEl, async () => {
            const ack = actionEl.getAttribute('data-ack') === 'true';
            await setAlertAcknowledged(id, ack, state.currentRole);
            await refreshStateAndRender();
            showToast(ack ? 'Alert acknowledged.' : 'Alert reopened.', 'info', 2200);
          });
          break;

        case 'mark-ready-dispatch':
          await withLock(`ready_${id}`, actionEl, async () => {
            await transitionLifecycle({
              shipmentId: id,
              allowedRole: 'exporter',
              gateCheck: canMarkReadyForDispatch,
              nextLifecycle: 'READY_FOR_DISPATCH',
              actionCode: 'READY_FOR_DISPATCH',
              summaryBuilder: () => 'Export documents complete. Marked Ready for Dispatch.'
            });
            showToast('Shipment marked Ready for Dispatch.', 'success');
          });
          break;

        case 'dispatch-shipment':
          await withLock(`dispatch_${id}`, actionEl, async () => {
            await transitionLifecycle({
              shipmentId: id,
              allowedRole: 'forwarder',
              gateCheck: canDispatch,
              nextLifecycle: 'IN_TRANSIT',
              actionCode: 'SHIPMENT_DISPATCHED',
              summaryBuilder: (s) => `Dispatched via ${s.carrierName} (${s.trackingRef}).`
            });
            showToast('Shipment dispatched and now In Transit.', 'success');
          });
          break;

        case 'submit-customs':
          await withLock(`customs_in_${id}`, actionEl, async () => {
            if (!['broker', 'transporter'].includes(state.currentRole)) {
              throw new Error('Only Customs Broker or Transporter can submit arrival to Customs Processing.');
            }
            await transitionLifecycle({
              shipmentId: id,
              allowedRole: null,
              gateCheck: canSubmitToCustoms,
              nextLifecycle: 'CUSTOMS_PROCESSING',
              actionCode: 'CUSTOMS_PROCESSING_STARTED',
              summaryBuilder: () => 'Arrived at destination port. Entered Customs Processing.'
            });
            showToast('Shipment moved to Customs Processing.', 'success');
          });
          break;

        case 'open-place-hold':
          openReasonModal({
            title: `Place Customs Hold — ${id}`,
            subtitle: 'Every customs hold requires a mandatory documented reason for partners and audit trail.',
            submitLabel: 'Place Hold',
            submitClass: 'btn-danger',
            actionName: 'place-hold',
            targetId: id
          });
          break;

        case 'open-resolve-hold':
          openReasonModal({
            title: `Resolve Customs Hold — ${id}`,
            subtitle: 'Document how the customs issue was resolved before resuming clearance.',
            submitLabel: 'Resolve Hold',
            submitClass: 'btn-warning',
            actionName: 'resolve-hold',
            targetId: id
          });
          break;

        case 'clear-customs':
          await withLock(`clear_${id}`, actionEl, async () => {
            const nowIso = new Date().toISOString();
            await transitionLifecycle({
              shipmentId: id,
              allowedRole: 'broker',
              gateCheck: canClearCustoms,
              nextLifecycle: 'CUSTOMS_CLEARED',
              actionCode: 'CUSTOMS_CLEARED',
              extraFields: { customsClearedAt: nowIso },
              summaryBuilder: () => 'All mandatory documents verified. Customs clearance granted.'
            });
            showToast('Customs clearance granted.', 'success');
          });
          break;

        case 'start-out-for-delivery':
          await withLock(`ofd_${id}`, actionEl, async () => {
            await transitionLifecycle({
              shipmentId: id,
              allowedRole: 'transporter',
              gateCheck: canStartOutForDelivery,
              nextLifecycle: 'OUT_FOR_DELIVERY',
              actionCode: 'OUT_FOR_DELIVERY',
              summaryBuilder: (s) => `Picked up from customs; Out for Delivery to ${s.destinationPort}.`
            });
            showToast('Shipment is now Out for Delivery.', 'success');
          });
          break;

        case 'mark-delivered':
          await withLock(`deliver_${id}`, actionEl, async () => {
            const nowIso = new Date().toISOString();
            await transitionLifecycle({
              shipmentId: id,
              allowedRole: 'transporter',
              gateCheck: canDeliver,
              nextLifecycle: 'DELIVERED',
              actionCode: 'SHIPMENT_DELIVERED',
              extraFields: { deliveredAt: nowIso },
              summaryBuilder: () => 'Shipment delivered with verified Proof of Delivery (POD).'
            });
            showToast('Shipment marked Delivered!', 'success');
          });
          break;

        case 'preview-doc': {
          const docId = actionEl.getAttribute('data-doc-id');
          await withLock(`preview_${docId}`, actionEl, () => handlePreviewDocument(docId));
          break;
        }

        case 'download-doc': {
          const docId = actionEl.getAttribute('data-doc-id');
          await withLock(`dl_${docId}`, actionEl, () => handleDownloadDocument(docId));
          break;
        }

        case 'download-doc-version': {
          const docId = actionEl.getAttribute('data-doc-id');
          const version = actionEl.getAttribute('data-version');
          await withLock(`dlv_${docId}`, actionEl, () => handleDownloadDocument(docId, version));
          break;
        }

        case 'verify-doc': {
          const docId = actionEl.getAttribute('data-doc-id');
          await withLock(`verify_${docId}`, actionEl, async () => {
            await verifyDocument({ docId, role: state.currentRole });
            await refreshStateAndRender();
            showToast('Document verified.', 'success');
          });
          break;
        }

        case 'open-flag-doc': {
          const docId = actionEl.getAttribute('data-doc-id');
          openReasonModal({
            title: 'Flag Document for Re-Upload',
            subtitle: 'Specify why this document fails compliance verification. The uploader will receive a critical alert.',
            submitLabel: 'Flag Document',
            submitClass: 'btn-danger',
            actionName: 'flag-doc',
            targetId: docId
          });
          break;
        }

        case 'export-backup':
          await withLock('export_backup', actionEl, handleExportBackup);
          break;

        case 'trigger-restore': {
          const input = document.getElementById('restore-json-input');
          if (input) {
            input.value = '';
            input.click();
          }
          break;
        }

        case 'confirm-reset':
          openConfirmModal({
            title: 'Reset Demo Data?',
            message:
              'This will clear all shipments, uploaded document blobs, chat threads, and audit logs in IndexedDB and restore the fresh hackathon demo dataset.',
            confirmLabel: 'Reset Demo Data',
            confirmClass: 'btn-danger',
            actionName: 'execute-reset'
          });
          break;

        case 'execute-reset':
          await withLock('reset_demo', actionEl, handleResetDemo);
          break;

        case 'start-walkthrough':
          state.walkthrough.active = true;
          state.walkthrough.stepIndex = 0;
          applyWalkthroughStep(0);
          break;

        case 'close-walkthrough':
          state.walkthrough.active = false;
          renderApp(state);
          break;

        case 'wt-prev':
          if (state.walkthrough.stepIndex > 0) {
            state.walkthrough.stepIndex -= 1;
            applyWalkthroughStep(state.walkthrough.stepIndex);
          }
          break;

        case 'wt-next':
          if (state.walkthrough.stepIndex < WALKTHROUGH_STEPS.length - 1) {
            state.walkthrough.stepIndex += 1;
            applyWalkthroughStep(state.walkthrough.stepIndex);
          }
          break;

        case 'wt-apply-step':
          applyWalkthroughStep(state.walkthrough.stepIndex);
          break;

        default:
          break;
      }
    } catch (err) {
      showToast(err?.message || 'Action failed.', 'error', 5200);
    }
  });

  document.addEventListener('submit', async (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    event.preventDefault();

    const submitBtn = form.querySelector('button[type="submit"]');

    try {
      if (form.id === 'create-shipment-form') {
        await withLock('create_shipment', submitBtn, () => handleCreateShipment(form));
      } else if (form.id === 'carrier-form') {
        await withLock('save_carrier', submitBtn, () => handleSaveCarrier(form));
      } else if (form.classList.contains('upload-form')) {
        const key = `upload_${form.getAttribute('data-shipment-id')}_${form.getAttribute('data-doc-type')}`;
        await withLock(key, submitBtn, () => handleDocumentUpload(form));
      } else if (form.id === 'reason-modal-form') {
        await withLock('reason_modal', submitBtn, () => handleReasonModalSubmit(form));
      } else if (form.id === 'checkpoint-form') {
        await withLock('checkpoint_submit', submitBtn, () => handleLogCheckpoint(form));
      } else if (form.id === 'chat-form') {
        await withLock('chat_submit', submitBtn, () => handlePostMessage(form));
      }
    } catch (err) {
      showToast(err?.message || 'Unable to complete request.', 'error', 5200);
    }
  });

  document.addEventListener('input', (event) => {
    const target = event.target;
    if (target.id === 'shipment-search') {
      state.filters.search = target.value;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      renderApp(state);
      const nextEl = document.getElementById('shipment-search');
      if (nextEl) {
        nextEl.focus();
        nextEl.setSelectionRange(start, end);
      }
    }
  });

  document.addEventListener('change', async (event) => {
    const target = event.target;
    try {
      if (target.id === 'shipment-stage-filter') {
        state.filters.stage = target.value;
        renderApp(state);
      } else if (target.id === 'preview-version-select') {
        const docId = target.getAttribute('data-doc-id');
        await handlePreviewDocument(docId, target.value);
      } else if (target.id === 'restore-json-input') {
        const file = target.files?.[0];
        if (file) {
          await withLock('restore_backup', null, () => handleRestoreBackupFile(file));
        }
      }
    } catch (err) {
      showToast(err?.message || 'Failed to apply selection.', 'error', 5200);
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      const modalRoot = document.getElementById('modal-root');
      if (modalRoot && modalRoot.innerHTML.trim() !== '') {
        closeModal();
        return;
      }
      if (state.selectedShipmentId) {
        state.selectedShipmentId = null;
        renderApp(state);
      }
    }
  });
}

// ============================================================================
// Bootstrap
// ============================================================================

async function bootstrap() {
  try {
    await openDB();
    const isSeeded = await getMeta('seeded');
    if (!isSeeded) {
      await seedDemoDataset();
    }
    bindEvents();
    await refreshStateAndRender();
  } catch (err) {
    console.error('CargoConnect initialization error:', err);
    const content = document.getElementById('workspace-content');
    if (content) {
      content.textContent = `CargoConnect failed to initialize IndexedDB: ${err?.message || err}`;
    }
  }
}

bootstrap();
