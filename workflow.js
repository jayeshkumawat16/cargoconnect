// workflow.js — Central Workflow Engine, Validation & Rule-Based Smart Alerts

export const ROLES = {
  exporter: {
    id: 'exporter',
    label: 'Exporter',
    shortLabel: 'EXP',
    color: '#2563eb',
    bg: '#dbeafe',
    description: 'Create bookings and upload/re-upload export compliance documents.'
  },
  forwarder: {
    id: 'forwarder',
    label: 'Freight Forwarder',
    shortLabel: 'FWD',
    color: '#7c3aed',
    bg: '#ede9fe',
    description: 'Assign carrier & tracking reference, upload BoL/AWB, and dispatch cargo.'
  },
  broker: {
    id: 'broker',
    label: 'Customs Broker',
    shortLabel: 'BRK',
    color: '#d97706',
    bg: '#fef3c7',
    description: 'Verify or flag documents, manage customs holds, and grant customs clearance.'
  },
  transporter: {
    id: 'transporter',
    label: 'Transporter',
    shortLabel: 'TRN',
    color: '#059669',
    bg: '#d1fae5',
    description: 'Log transit checkpoints, start last-mile delivery, upload POD, and mark delivered.'
  }
};

export const LIFECYCLE_STAGES = [
  'BOOKED',
  'DOCS_PENDING',
  'READY_FOR_DISPATCH',
  'IN_TRANSIT',
  'CUSTOMS_PROCESSING',
  'CUSTOMS_HOLD',
  'CUSTOMS_CLEARED',
  'OUT_FOR_DELIVERY',
  'DELIVERED'
];

export const LIFECYCLE_LABELS = {
  BOOKED: 'Booked',
  DOCS_PENDING: 'Docs Pending',
  READY_FOR_DISPATCH: 'Ready for Dispatch',
  IN_TRANSIT: 'In Transit',
  CUSTOMS_PROCESSING: 'Customs Processing',
  CUSTOMS_HOLD: 'Customs Hold',
  CUSTOMS_CLEARED: 'Customs Cleared',
  OUT_FOR_DELIVERY: 'Out for Delivery',
  DELIVERED: 'Delivered'
};

export const DOCUMENT_STATUS_LABELS = {
  MISSING_DOCS: 'Missing Docs',
  PENDING_REVIEW: 'Pending Review',
  ACTION_REQUIRED: 'Action Required',
  VERIFIED: 'All Verified'
};

export const CUSTOMS_STATUS_LABELS = {
  NOT_STARTED: 'Not Started',
  UNDER_REVIEW: 'Under Review',
  ON_HOLD: 'On Hold',
  CLEARED: 'Cleared'
};

export const DELIVERY_STATUS_LABELS = {
  NOT_DISPATCHED: 'Not Dispatched',
  IN_TRANSIT: 'In Transit',
  OUT_FOR_DELIVERY: 'Out for Delivery',
  DELIVERED: 'Delivered'
};

export const EXPORT_REQUIRED_DOCS = [
  'Commercial Invoice',
  'Packing List',
  'Certificate of Origin'
];

export const TRANSPORT_DOC_TYPES = [
  'Bill of Lading',
  'Air Waybill'
];

export const POD_DOC_TYPE = 'Proof of Delivery (POD)';

export const ALL_DOC_TYPES = [
  ...EXPORT_REQUIRED_DOCS,
  ...TRANSPORT_DOC_TYPES,
  POD_DOC_TYPE
];

export const INCOTERMS = ['EXW', 'FCA', 'FOB', 'CFR', 'CIF', 'DAP', 'DDP'];
export const TRANSPORT_MODES = ['Sea Freight', 'Air Freight', 'Multimodal'];
export const CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'SGD', 'JPY'];

/**
 * Return the latest version object for a document record.
 */
export function getLatestDocVersion(doc) {
  if (!doc || !Array.isArray(doc.versions) || doc.versions.length === 0) return null;
  return doc.versions[doc.versions.length - 1];
}

/**
 * Validate new shipment creation form inputs strictly.
 * @param {object} input
 * @returns {{ valid: boolean, errors: Record<string, string>, sanitized: object }}
 */
export function validateShipmentInput(input) {
  const errors = {};
  const clean = (val) => String(val ?? '').trim();

  const originPort = clean(input.originPort);
  const destinationPort = clean(input.destinationPort);
  const cargoDescription = clean(input.cargoDescription);
  const hsCode = clean(input.hsCode);
  const weightKg = Number(input.weightKg);
  const cargoValue = Number(input.cargoValue);
  const currency = clean(input.currency) || 'USD';
  const incoterms = clean(input.incoterms) || 'FOB';
  const transportMode = clean(input.transportMode) || 'Sea Freight';
  const etaDate = clean(input.etaDate);

  if (originPort.length < 2) {
    errors.originPort = 'Origin port/city is required (at least 2 characters).';
  }
  if (destinationPort.length < 2) {
    errors.destinationPort = 'Destination port/city is required (at least 2 characters).';
  }
  if (originPort && destinationPort && originPort.toLowerCase() === destinationPort.toLowerCase()) {
    errors.destinationPort = 'Destination port must differ from origin port.';
  }
  if (cargoDescription.length < 3) {
    errors.cargoDescription = 'Cargo description is required (at least 3 characters).';
  }
  if (!/^[0-9]{4,10}(\.[0-9]{1,4})?$/.test(hsCode)) {
    errors.hsCode = 'HS Code must be 4–10 digits (optional decimal, e.g. 8471.30).';
  }
  if (!Number.isFinite(weightKg) || weightKg <= 0) {
    errors.weightKg = 'Weight must be a positive number greater than 0 kg.';
  } else if (weightKg > 10000000) {
    errors.weightKg = 'Weight cannot exceed 10,000,000 kg.';
  }
  if (!Number.isFinite(cargoValue) || cargoValue <= 0) {
    errors.cargoValue = 'Cargo value must be a positive amount greater than 0.';
  }
  if (!CURRENCIES.includes(currency)) {
    errors.currency = 'Select a supported currency.';
  }
  if (!INCOTERMS.includes(incoterms)) {
    errors.incoterms = 'Select valid Incoterms.';
  }
  if (!TRANSPORT_MODES.includes(transportMode)) {
    errors.transportMode = 'Select a valid transport mode.';
  }

  if (!etaDate) {
    errors.etaDate = 'Estimated arrival date (ETA) is required.';
  } else {
    const parsed = new Date(`${etaDate}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime())) {
      errors.etaDate = 'Enter a valid ETA date (YYYY-MM-DD).';
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    sanitized: {
      originPort,
      destinationPort,
      cargoDescription,
      hsCode,
      weightKg,
      cargoValue,
      currency,
      incoterms,
      transportMode,
      etaDate
    }
  };
}

/**
 * Validate carrier & tracking assignment input.
 */
export function validateCarrierInput({ carrierName, trackingRef }) {
  const errors = {};
  const carrier = String(carrierName ?? '').trim();
  const tracking = String(trackingRef ?? '').trim();

  if (carrier.length < 2) {
    errors.carrierName = 'Carrier name is required (at least 2 characters).';
  }
  if (tracking.length < 4) {
    errors.trackingRef = 'Tracking / booking reference must be at least 4 characters.';
  }
  return {
    valid: Object.keys(errors).length === 0,
    errors,
    sanitized: { carrierName: carrier, trackingRef: tracking }
  };
}

/**
 * Validate mandatory reason string for holds / flagged docs.
 */
export function validateReason(reason, fieldLabel = 'Reason') {
  const trimmed = String(reason ?? '').trim();
  if (trimmed.length < 5) {
    return {
      valid: false,
      error: `${fieldLabel} is mandatory and must be at least 5 characters.`,
      value: trimmed
    };
  }
  return { valid: true, error: null, value: trimmed };
}

/**
 * Validate checkpoint creation input.
 */
export function validateCheckpointInput({ location, notes, statusTag }) {
  const errors = {};
  const loc = String(location ?? '').trim();
  const note = String(notes ?? '').trim();
  const tag = String(statusTag ?? 'TRANSIT_UPDATE').trim();

  if (loc.length < 2) {
    errors.location = 'Checkpoint location is required.';
  }
  if (note.length < 3) {
    errors.notes = 'Checkpoint observation/notes are required.';
  }
  return {
    valid: Object.keys(errors).length === 0,
    errors,
    sanitized: { location: loc, notes: note, statusTag: tag }
  };
}

/**
 * Compute independent Document, Customs, and Delivery statuses from shipment & docs.
 * Keeps all 4 status dimensions decoupled so they never conflict.
 */
export function computeIndependentStatuses(shipment, docs = []) {
  const docMap = new Map();
  for (const doc of docs) {
    docMap.set(doc.docType, getLatestDocVersion(doc));
  }

  // 1. Document Verification Status
  const latestVersions = docs.map((d) => getLatestDocVersion(d)).filter(Boolean);
  const hasFlagged = latestVersions.some((v) => v.status === 'FLAGGED');
  const missingExportDocs = EXPORT_REQUIRED_DOCS.filter((t) => !docMap.has(t));
  const hasTransportDoc = TRANSPORT_DOC_TYPES.some((t) => docMap.has(t));

  let documentStatus = 'PENDING_REVIEW';
  if (hasFlagged) {
    documentStatus = 'ACTION_REQUIRED';
  } else if (missingExportDocs.length > 0) {
    documentStatus = 'MISSING_DOCS';
  } else {
    const requiredToVerify = [...EXPORT_REQUIRED_DOCS];
    if (hasTransportDoc) {
      const presentTransport = TRANSPORT_DOC_TYPES.filter((t) => docMap.has(t));
      requiredToVerify.push(...presentTransport);
    }
    const allPresentVerified = requiredToVerify.every((t) => docMap.get(t)?.status === 'VERIFIED');
    // For full customs readiness, at least one transport doc should also be present & verified
    if (allPresentVerified && hasTransportDoc) {
      documentStatus = 'VERIFIED';
    } else {
      documentStatus = 'PENDING_REVIEW';
    }
  }

  // 2. Customs Status (mapped strictly from customs lifecycle stages or preserved customsCleared flag)
  let customsStatus = 'NOT_STARTED';
  if (shipment.lifecycleStatus === 'CUSTOMS_PROCESSING') {
    customsStatus = 'UNDER_REVIEW';
  } else if (shipment.lifecycleStatus === 'CUSTOMS_HOLD') {
    customsStatus = 'ON_HOLD';
  } else if (
    shipment.lifecycleStatus === 'CUSTOMS_CLEARED' ||
    shipment.lifecycleStatus === 'OUT_FOR_DELIVERY' ||
    shipment.lifecycleStatus === 'DELIVERED' ||
    shipment.customsClearedAt
  ) {
    customsStatus = 'CLEARED';
  }

  // 3. Delivery Status
  let deliveryStatus = 'NOT_DISPATCHED';
  if (shipment.lifecycleStatus === 'DELIVERED') {
    deliveryStatus = 'DELIVERED';
  } else if (shipment.lifecycleStatus === 'OUT_FOR_DELIVERY') {
    deliveryStatus = 'OUT_FOR_DELIVERY';
  } else if (
    ['IN_TRANSIT', 'CUSTOMS_PROCESSING', 'CUSTOMS_HOLD', 'CUSTOMS_CLEARED'].includes(
      shipment.lifecycleStatus
    )
  ) {
    deliveryStatus = 'IN_TRANSIT';
  }

  return {
    documentStatus,
    customsStatus,
    deliveryStatus
  };
}

/**
 * Evaluate which required export docs are missing or flagged.
 */
export function getExportDocReadiness(docs = []) {
  const byType = new Map(docs.map((d) => [d.docType, getLatestDocVersion(d)]));
  const missing = [];
  const flagged = [];
  const unverified = [];

  for (const type of EXPORT_REQUIRED_DOCS) {
    const latest = byType.get(type);
    if (!latest) {
      missing.push(type);
    } else {
      if (latest.status === 'FLAGGED') flagged.push(type);
      if (latest.status !== 'VERIFIED') unverified.push(type);
    }
  }

  const transportVersions = TRANSPORT_DOC_TYPES.map((t) => ({
    type: t,
    latest: byType.get(t)
  })).filter((item) => Boolean(item.latest));

  const hasTransportDoc = transportVersions.length > 0;
  const flaggedTransport = transportVersions
    .filter((i) => i.latest.status === 'FLAGGED')
    .map((i) => i.type);
  const verifiedTransport = transportVersions.some((i) => i.latest.status === 'VERIFIED');

  const podLatest = byType.get(POD_DOC_TYPE) || null;

  return {
    missingExport: missing,
    flaggedExport: flagged,
    unverifiedExport: unverified,
    hasTransportDoc,
    flaggedTransport,
    verifiedTransport,
    podLatest
  };
}

// ============================================================================
// Strict Transition Gate Checks
// ============================================================================

export function canMarkReadyForDispatch(shipment, docs = []) {
  const reasons = [];
  if (!['BOOKED', 'DOCS_PENDING'].includes(shipment.lifecycleStatus)) {
    reasons.push(`Shipment must be Booked or Docs Pending (currently ${LIFECYCLE_LABELS[shipment.lifecycleStatus]}).`);
  }
  const readiness = getExportDocReadiness(docs);
  if (readiness.missingExport.length > 0) {
    reasons.push(`Missing required export documents: ${readiness.missingExport.join(', ')}.`);
  }
  if (readiness.flaggedExport.length > 0) {
    reasons.push(`Flagged export documents must be re-uploaded: ${readiness.flaggedExport.join(', ')}.`);
  }
  return { allowed: reasons.length === 0, reasons };
}

export function canDispatch(shipment, docs = []) {
  const reasons = [];
  if (!['DOCS_PENDING', 'READY_FOR_DISPATCH'].includes(shipment.lifecycleStatus)) {
    reasons.push(
      `Shipment can only be dispatched from Docs Pending or Ready for Dispatch (currently ${LIFECYCLE_LABELS[shipment.lifecycleStatus]}).`
    );
  }
  const readiness = getExportDocReadiness(docs);
  if (readiness.missingExport.length > 0) {
    reasons.push(`Missing export documents: ${readiness.missingExport.join(', ')}.`);
  }
  if (readiness.flaggedExport.length > 0) {
    reasons.push(`Blocked by flagged export documents: ${readiness.flaggedExport.join(', ')}.`);
  }
  if (!shipment.carrierName || !shipment.trackingRef) {
    reasons.push('Carrier name and tracking reference must be assigned by the Freight Forwarder.');
  }
  if (!readiness.hasTransportDoc) {
    reasons.push('Upload either a Bill of Lading or Air Waybill before dispatch.');
  }
  if (readiness.flaggedTransport.length > 0) {
    reasons.push(`Transport document is flagged: ${readiness.flaggedTransport.join(', ')}.`);
  }
  return { allowed: reasons.length === 0, reasons };
}

export function canSubmitToCustoms(shipment) {
  const reasons = [];
  if (shipment.lifecycleStatus !== 'IN_TRANSIT') {
    reasons.push(`Shipment must be In Transit to enter Customs Processing (currently ${LIFECYCLE_LABELS[shipment.lifecycleStatus]}).`);
  }
  return { allowed: reasons.length === 0, reasons };
}

export function canPlaceCustomsHold(shipment, reason) {
  const reasons = [];
  if (shipment.lifecycleStatus !== 'CUSTOMS_PROCESSING') {
    reasons.push(`Customs hold can only be placed during Customs Processing (currently ${LIFECYCLE_LABELS[shipment.lifecycleStatus]}).`);
  }
  const reasonCheck = validateReason(reason, 'Customs hold reason');
  if (!reasonCheck.valid) {
    reasons.push(reasonCheck.error);
  }
  return { allowed: reasons.length === 0, reasons };
}

export function canResolveCustomsHold(shipment, reason) {
  const reasons = [];
  if (shipment.lifecycleStatus !== 'CUSTOMS_HOLD') {
    reasons.push(`Shipment is not currently on Customs Hold.`);
  }
  const reasonCheck = validateReason(reason, 'Hold resolution note');
  if (!reasonCheck.valid) {
    reasons.push(reasonCheck.error);
  }
  return { allowed: reasons.length === 0, reasons };
}

export function canClearCustoms(shipment, docs = []) {
  const reasons = [];
  if (shipment.lifecycleStatus !== 'CUSTOMS_PROCESSING') {
    reasons.push(
      shipment.lifecycleStatus === 'CUSTOMS_HOLD'
        ? 'Resolve the active Customs Hold before granting clearance.'
        : `Shipment must be in Customs Processing (currently ${LIFECYCLE_LABELS[shipment.lifecycleStatus]}).`
    );
  }
  const readiness = getExportDocReadiness(docs);
  if (readiness.missingExport.length > 0) {
    reasons.push(`Missing export documents: ${readiness.missingExport.join(', ')}.`);
  }
  if (readiness.flaggedExport.length > 0 || readiness.flaggedTransport.length > 0) {
    const flaggedAll = [...readiness.flaggedExport, ...readiness.flaggedTransport];
    reasons.push(`Flagged documents cannot be cleared: ${flaggedAll.join(', ')}.`);
  }
  if (readiness.unverifiedExport.length > 0) {
    reasons.push(`Unverified export documents: ${readiness.unverifiedExport.join(', ')}.`);
  }
  if (!readiness.hasTransportDoc) {
    reasons.push('Bill of Lading or Air Waybill is missing.');
  } else if (!readiness.verifiedTransport) {
    reasons.push('Transport document (Bill of Lading / Air Waybill) must be verified by Customs Broker.');
  }
  return { allowed: reasons.length === 0, reasons };
}

export function canStartOutForDelivery(shipment) {
  const reasons = [];
  if (shipment.lifecycleStatus !== 'CUSTOMS_CLEARED') {
    reasons.push(`Shipment must be Customs Cleared before going Out for Delivery (currently ${LIFECYCLE_LABELS[shipment.lifecycleStatus]}).`);
  }
  if (shipment.customsStatus !== 'CLEARED') {
    reasons.push('Customs status must be CLEARED.');
  }
  return { allowed: reasons.length === 0, reasons };
}

export function canDeliver(shipment, docs = []) {
  const reasons = [];
  if (shipment.lifecycleStatus !== 'OUT_FOR_DELIVERY') {
    reasons.push(`Shipment must be Out for Delivery before marking Delivered (currently ${LIFECYCLE_LABELS[shipment.lifecycleStatus]}).`);
  }
  if (shipment.customsStatus !== 'CLEARED') {
    reasons.push('Customs clearance is required before delivery.');
  }
  const readiness = getExportDocReadiness(docs);
  if (!readiness.podLatest) {
    reasons.push('Upload a valid Proof of Delivery (POD) file first.');
  } else {
    if (readiness.podLatest.status === 'FLAGGED') {
      reasons.push('The uploaded Proof of Delivery (POD) is flagged and must be re-uploaded.');
    }
    if (!String(readiness.podLatest.receiverName || '').trim()) {
      reasons.push('Proof of Delivery (POD) must include a receiver name.');
    }
  }
  return { allowed: reasons.length === 0, reasons };
}

// ============================================================================
// Rule-Based Smart Alert Generator (Deduplicated)
// ============================================================================

/**
 * Evaluate deterministic, deduplicated alerts across all shipments and documents.
 * Preserves acknowledged status for matching `dedupeKey` alerts.
 */
export function evaluateShipmentAlerts(shipments = [], allDocs = [], existingAlerts = []) {
  const existingByKey = new Map(existingAlerts.map((a) => [a.dedupeKey, a]));
  const docsByShipment = new Map();
  for (const doc of allDocs) {
    if (!docsByShipment.has(doc.shipmentId)) {
      docsByShipment.set(doc.shipmentId, []);
    }
    docsByShipment.get(doc.shipmentId).push(doc);
  }

  const nextAlerts = [];
  const seenKeys = new Set();
  const now = Date.now();

  const pushAlert = ({
    dedupeKey,
    shipmentId,
    severity,
    category,
    title,
    message,
    targetRole
  }) => {
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    const prev = existingByKey.get(dedupeKey);
    nextAlerts.push({
      id: prev ? prev.id : `alert_${dedupeKey}`,
      dedupeKey,
      shipmentId,
      severity,
      category,
      title,
      message,
      targetRole,
      createdAt: prev ? prev.createdAt : new Date().toISOString(),
      acknowledged: prev ? Boolean(prev.acknowledged) : false,
      acknowledgedBy: prev ? prev.acknowledgedBy || null : null,
      acknowledgedAt: prev ? prev.acknowledgedAt || null : null
    });
  };

  for (const ship of shipments) {
    const docs = docsByShipment.get(ship.id) || [];
    const readiness = getExportDocReadiness(docs);

    // 1. Flagged Documents (CRITICAL)
    for (const doc of docs) {
      const latest = getLatestDocVersion(doc);
      if (latest && latest.status === 'FLAGGED') {
        const ownerRole = TRANSPORT_DOC_TYPES.includes(doc.docType)
          ? 'forwarder'
          : doc.docType === POD_DOC_TYPE
            ? 'transporter'
            : 'exporter';
        pushAlert({
          dedupeKey: `flagged_${ship.id}_${doc.docType.replace(/\s+/g, '_')}`,
          shipmentId: ship.id,
          severity: 'CRITICAL',
          category: 'FLAGGED_DOC',
          title: `Flagged ${doc.docType} (${ship.id})`,
          message: `Broker flagged v${latest.version}: "${latest.flagReason || 'Verification failed'}". Re-upload required.`,
          targetRole: ownerRole
        });
      }
    }

    // 2. Active Customs Hold (CRITICAL)
    if (ship.lifecycleStatus === 'CUSTOMS_HOLD') {
      pushAlert({
        dedupeKey: `hold_${ship.id}`,
        shipmentId: ship.id,
        severity: 'CRITICAL',
        category: 'CUSTOMS_HOLD',
        title: `Customs Hold Active (${ship.id})`,
        message: ship.customsHoldReason
          ? `Hold reason: ${ship.customsHoldReason}`
          : 'Shipment is held by Customs Broker. Resolution required before clearance.',
        targetRole: 'broker'
      });
    }

    // 3. Missing Export Docs before dispatch (WARNING)
    if (
      ['BOOKED', 'DOCS_PENDING'].includes(ship.lifecycleStatus) &&
      readiness.missingExport.length > 0
    ) {
      pushAlert({
        dedupeKey: `missing_export_${ship.id}`,
        shipmentId: ship.id,
        severity: 'WARNING',
        category: 'MISSING_DOCS',
        title: `Missing Export Docs (${ship.id})`,
        message: `Exporter must upload: ${readiness.missingExport.join(', ')}.`,
        targetRole: 'exporter'
      });
    }

    // 4. Ready for Dispatch (INFO)
    if (ship.lifecycleStatus === 'READY_FOR_DISPATCH') {
      const missingDispatchBits = [];
      if (!ship.carrierName || !ship.trackingRef) missingDispatchBits.push('carrier & tracking');
      if (!readiness.hasTransportDoc) missingDispatchBits.push('BoL/AWB');
      pushAlert({
        dedupeKey: `ready_dispatch_${ship.id}`,
        shipmentId: ship.id,
        severity: 'INFO',
        category: 'DISPATCH_READY',
        title: `Ready for Dispatch (${ship.id})`,
        message:
          missingDispatchBits.length > 0
            ? `Export docs complete. Freight Forwarder needs to add ${missingDispatchBits.join(' and ')} to dispatch.`
            : `All pre-dispatch requirements satisfied. Freight Forwarder can dispatch ${ship.originPort} → ${ship.destinationPort}.`,
        targetRole: 'forwarder'
      });
    }

    // 5. Upcoming Delivery / Out for Delivery (WARNING / INFO)
    if (ship.lifecycleStatus !== 'DELIVERED') {
      if (ship.lifecycleStatus === 'OUT_FOR_DELIVERY') {
        pushAlert({
          dedupeKey: `out_for_delivery_${ship.id}`,
          shipmentId: ship.id,
          severity: 'INFO',
          category: 'UPCOMING_DELIVERY',
          title: `Out for Final Delivery (${ship.id})`,
          message: `Transporter is delivering to ${ship.destinationPort}. Upload POD with receiver name upon handoff.`,
          targetRole: 'transporter'
        });
      } else if (ship.etaDate) {
        const etaMs = new Date(`${ship.etaDate}T23:59:59Z`).getTime();
        const hoursLeft = (etaMs - now) / (1000 * 60 * 60);
        if (hoursLeft <= 72) {
          pushAlert({
            dedupeKey: `eta_soon_${ship.id}`,
            shipmentId: ship.id,
            severity: hoursLeft < 0 ? 'WARNING' : 'INFO',
            category: 'UPCOMING_DELIVERY',
            title:
              hoursLeft < 0
                ? `ETA Overdue (${ship.id})`
                : `Upcoming ETA (${ship.id})`,
            message:
              hoursLeft < 0
                ? `Scheduled ETA (${ship.etaDate}) has passed while shipment is ${LIFECYCLE_LABELS[ship.lifecycleStatus]}.`
                : `Shipment is scheduled to arrive on ${ship.etaDate} (${ship.destinationPort}).`,
            targetRole: 'transporter'
          });
        }
      }
    }
  }

  return nextAlerts;
}
