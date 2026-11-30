// demo.js — Preloaded Realistic Shipments, Real Generated PDF/PNG Blobs & Guided Walkthrough

import { bulkSeedAtomic, generateId } from './db.js';
import { computeIndependentStatuses, evaluateShipmentAlerts } from './workflow.js';

/**
 * Build a valid, self-contained binary PDF 1.4 Blob with accurate byte xref offsets
 * so Chrome, Firefox, and Safari render it natively inside an iframe/modal.
 */
export function createSamplePdfBlob(title, lines = []) {
  const escPdf = (str) =>
    String(str)
      .replace(/[^\x20-\x7E]/g, '?')
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');

  const streamOps = [
    'BT',
    '/F1 16 Tf',
    '50 755 Td',
    `(${escPdf('CARGOCONNECT TRADE DOCUMENT')}) Tj`,
    '/F1 13 Tf',
    '0 -26 Td',
    `(${escPdf(title)}) Tj`,
    '/F1 10 Tf',
    '0 -18 Td',
    '(----------------------------------------------------------------------) Tj'
  ];

  for (const line of lines) {
    streamOps.push('0 -16 Td');
    streamOps.push(`(${escPdf(line)}) Tj`);
  }
  streamOps.push('0 -28 Td');
  streamOps.push('(Verified Binary PDF Blob stored in Browser IndexedDB - CargoConnect) Tj');
  streamOps.push('ET');

  const contentStream = streamOps.join('\n');
  const encoder = new TextEncoder();
  const contentByteLength = encoder.encode(contentStream).length;

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${contentByteLength} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
  ];

  const header = '%PDF-1.4\n';
  const chunks = [header];
  const offsets = [0];
  let byteCursor = encoder.encode(header).length;

  for (const obj of objects) {
    offsets.push(byteCursor);
    chunks.push(obj);
    byteCursor += encoder.encode(obj).length;
  }

  const xrefStart = byteCursor;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  const fullPdfString = chunks.join('') + xrefLines.join('') + trailer;
  return new Blob([encoder.encode(fullPdfString)], { type: 'application/pdf' });
}

/**
 * Generate a real PNG Blob for Proof of Delivery (POD) using offscreen Canvas
 * (falls back to a minimal valid 1x1 PNG if Canvas is unavailable).
 */
export async function createSamplePngBlob(title, subtitle, receiverName) {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 760;
    canvas.height = 440;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = '#0e1a2f';
      ctx.fillRect(0, 0, canvas.width, 76);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText('CargoConnect — Signed Proof of Delivery', 28, 46);

      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.strokeRect(24, 98, canvas.width - 48, 316);

      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(title, 44, 142);

      ctx.fillStyle = '#475569';
      ctx.font = '16px sans-serif';
      ctx.fillText(subtitle, 44, 176);
      ctx.fillText(`Received & Inspected By: ${receiverName}`, 44, 214);
      ctx.fillText('Condition: Intact — Seal Verified — Zero Shortage', 44, 248);

      // Draw crisp signature squiggle
      ctx.strokeStyle = '#1d4ed8';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(46, 332);
      ctx.bezierCurveTo(95, 285, 130, 360, 185, 310);
      ctx.bezierCurveTo(225, 280, 260, 345, 320, 318);
      ctx.stroke();

      ctx.fillStyle = '#059669';
      ctx.fillRect(520, 286, 188, 52);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText('DELIVERED & SIGNED', 534, 318);

      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (blob) return blob;
    }
  }

  // Fallback minimal 1x1 PNG bytes
  const minimalPng = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00,
    0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
    0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00,
    0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82
  ]);
  return new Blob([minimalPng], { type: 'image/png' });
}

function isoOffsetDays(daysFromNow, hour = 10) {
  const date = new Date(Date.now() + daysFromNow * 24 * 60 * 60 * 1000);
  date.setUTCHours(hour, 15, 0, 0);
  return date.toISOString();
}

function dateOffsetDays(daysFromNow) {
  return isoOffsetDays(daysFromNow).slice(0, 10);
}

/**
 * Seed realistic preloaded shipments across all lifecycle stages into IndexedDB.
 */
export async function seedDemoDataset() {
  const shipments = [];
  const documents = [];
  const documentBlobs = [];
  const auditLogs = [];
  const checkpoints = [];
  const messages = [];

  const addBlobDoc = ({
    shipmentId,
    docType,
    fileName,
    mimeType,
    blob,
    uploadedByRole,
    uploadedAt,
    status,
    flagReason = null,
    reviewedByRole = null,
    reviewedAt = null,
    receiverName = null,
    existingDoc = null
  }) => {
    const blobId = generateId('blob');
    documentBlobs.push({ id: blobId, blob, mimeType, fileName });

    const versionNum = existingDoc ? existingDoc.versions.length + 1 : 1;
    const versionEntry = {
      version: versionNum,
      blobId,
      fileName,
      mimeType,
      size: blob.size,
      uploadedByRole,
      uploadedAt,
      status,
      flagReason,
      reviewedByRole,
      reviewedAt,
      receiverName
    };

    if (existingDoc) {
      existingDoc.versions.push(versionEntry);
      existingDoc.updatedAt = uploadedAt;
      return existingDoc;
    }

    const docRecord = {
      id: generateId('doc'),
      shipmentId,
      docType,
      createdAt: uploadedAt,
      updatedAt: uploadedAt,
      versions: [versionEntry]
    };
    documents.push(docRecord);
    return docRecord;
  };

  // -------------------------------------------------------------------------
  // 1. CC-2026-101: BOOKED (Brand new exporter booking, no docs yet)
  // -------------------------------------------------------------------------
  shipments.push({
    id: 'CC-2026-101',
    originPort: 'Mumbai (INBOM)',
    destinationPort: 'Rotterdam (NLRTM)',
    cargoDescription: 'Precision CNC Servo Controllers (42 Pallets)',
    hsCode: '8537.10',
    weightKg: 4850,
    cargoValue: 182000,
    currency: 'USD',
    incoterms: 'FOB',
    transportMode: 'Sea Freight',
    etaDate: dateOffsetDays(14),
    carrierName: '',
    trackingRef: '',
    lifecycleStatus: 'BOOKED',
    customsHoldReason: null,
    customsClearedAt: null,
    deliveredAt: null,
    createdAt: isoOffsetDays(-1, 9),
    updatedAt: isoOffsetDays(-1, 9)
  });
  auditLogs.push({
    id: generateId('audit'),
    shipmentId: 'CC-2026-101',
    timestamp: isoOffsetDays(-1, 9),
    actorRole: 'exporter',
    action: 'SHIPMENT_CREATED',
    summary: 'Created booking CC-2026-101 (Mumbai -> Rotterdam, 4,850 kg, USD 182,000).'
  });
  messages.push({
    id: generateId('msg'),
    shipmentId: 'CC-2026-101',
    senderRole: 'exporter',
    text: 'Booking raised for CNC Servo Controllers. Uploading Commercial Invoice and Packing List shortly.',
    timestamp: isoOffsetDays(-1, 9)
  });

  // -------------------------------------------------------------------------
  // 2. CC-2026-102: DOCS_PENDING (1 flagged doc + 1 missing export doc)
  // -------------------------------------------------------------------------
  shipments.push({
    id: 'CC-2026-102',
    originPort: 'Shenzhen (CNSZX)',
    destinationPort: 'Los Angeles (USLAX)',
    cargoDescription: 'Lithium-Ion Battery Modules (UN3480 Certified)',
    hsCode: '8507.60',
    weightKg: 6200,
    cargoValue: 245000,
    currency: 'USD',
    incoterms: 'CIF',
    transportMode: 'Sea Freight',
    etaDate: dateOffsetDays(11),
    carrierName: 'Maersk Line',
    trackingRef: 'MAEU-9843120',
    lifecycleStatus: 'DOCS_PENDING',
    customsHoldReason: null,
    customsClearedAt: null,
    deliveredAt: null,
    createdAt: isoOffsetDays(-3, 8),
    updatedAt: isoOffsetDays(-1, 14)
  });
  addBlobDoc({
    shipmentId: 'CC-2026-102',
    docType: 'Commercial Invoice',
    fileName: 'CI_CC-2026-102_v1.pdf',
    mimeType: 'application/pdf',
    blob: createSamplePdfBlob('Commercial Invoice — CC-2026-102', [
      'Exporter: Shenzhen PowerGrid Tech Ltd.',
      'Consignee: Pacific Grid Storage Inc., Los Angeles',
      'HS Code: 8507.60 | Value: USD 245,000 | Incoterms: CIF',
      'Note: Missing UN3480 dangerous goods declaration reference.'
    ]),
    uploadedByRole: 'exporter',
    uploadedAt: isoOffsetDays(-2, 11),
    status: 'FLAGGED',
    flagReason: 'HS subheading 8507.60 requires UN3480 packaging class note on Commercial Invoice.',
    reviewedByRole: 'broker',
    reviewedAt: isoOffsetDays(-1, 14)
  });
  addBlobDoc({
    shipmentId: 'CC-2026-102',
    docType: 'Packing List',
    fileName: 'PL_CC-2026-102_v1.pdf',
    mimeType: 'application/pdf',
    blob: createSamplePdfBlob('Packing List — CC-2026-102', [
      'Gross Weight: 6,200 kg | Net Weight: 5,840 kg',
      'Packages: 24 Heat-Treated Wooden Crates',
      'Marks: PG-LAX-2026-01 through 24'
    ]),
    uploadedByRole: 'exporter',
    uploadedAt: isoOffsetDays(-2, 11),
    status: 'VERIFIED',
    reviewedByRole: 'broker',
    reviewedAt: isoOffsetDays(-1, 14)
  });
  auditLogs.push(
    {
      id: generateId('audit'),
      shipmentId: 'CC-2026-102',
      timestamp: isoOffsetDays(-3, 8),
      actorRole: 'exporter',
      action: 'SHIPMENT_CREATED',
      summary: 'Created booking CC-2026-102 (Shenzhen -> Los Angeles).'
    },
    {
      id: generateId('audit'),
      shipmentId: 'CC-2026-102',
      timestamp: isoOffsetDays(-2, 11),
      actorRole: 'exporter',
      action: 'DOC_UPLOADED',
      summary: 'Commercial Invoice v1 and Packing List v1 uploaded.'
    },
    {
      id: generateId('audit'),
      shipmentId: 'CC-2026-102',
      timestamp: isoOffsetDays(-1, 14),
      actorRole: 'broker',
      action: 'DOC_FLAGGED',
      summary: 'Flagged Commercial Invoice v1: "HS subheading 8507.60 requires UN3480 packaging class note on Commercial Invoice."'
    }
  );
  messages.push(
    {
      id: generateId('msg'),
      shipmentId: 'CC-2026-102',
      senderRole: 'broker',
      text: 'Flagged the Commercial Invoice — please add the UN3480 class note and also upload the Certificate of Origin before dispatch.',
      timestamp: isoOffsetDays(-1, 14)
    },
    {
      id: generateId('msg'),
      shipmentId: 'CC-2026-102',
      senderRole: 'forwarder',
      text: 'Maersk space reserved (MAEU-9843120). Holding dispatch until Exporter uploads corrected invoice & COO.',
      timestamp: isoOffsetDays(-1, 16)
    }
  );

  // -------------------------------------------------------------------------
  // 3. CC-2026-103: READY_FOR_DISPATCH (Export docs ready, awaiting Forwarder BoL/dispatch)
  // -------------------------------------------------------------------------
  shipments.push({
    id: 'CC-2026-103',
    originPort: 'Hamburg (DEHAM)',
    destinationPort: 'Newark (USEWR)',
    cargoDescription: 'Biotech Cold-Chain Centrifuges (Temperature Controlled)',
    hsCode: '8421.19',
    weightKg: 2150,
    cargoValue: 310000,
    currency: 'EUR',
    incoterms: 'DAP',
    transportMode: 'Air Freight',
    etaDate: dateOffsetDays(5),
    carrierName: 'Lufthansa Cargo',
    trackingRef: 'LH-020-77891234',
    lifecycleStatus: 'READY_FOR_DISPATCH',
    customsHoldReason: null,
    customsClearedAt: null,
    deliveredAt: null,
    createdAt: isoOffsetDays(-4, 7),
    updatedAt: isoOffsetDays(-1, 18)
  });
  for (const [docType, code] of [
    ['Commercial Invoice', 'CI'],
    ['Packing List', 'PL'],
    ['Certificate of Origin', 'COO']
  ]) {
    addBlobDoc({
      shipmentId: 'CC-2026-103',
      docType,
      fileName: `${code}_CC-2026-103.pdf`,
      mimeType: 'application/pdf',
      blob: createSamplePdfBlob(`${docType} — CC-2026-103`, [
        'Route: Hamburg (DEHAM) -> Newark (USEWR)',
        'Cargo: Biotech Cold-Chain Centrifuges | HS 8421.19',
        'Value: EUR 310,000 | Weight: 2,150 kg | Mode: Air Freight'
      ]),
      uploadedByRole: 'exporter',
      uploadedAt: isoOffsetDays(-2, 10),
      status: 'PENDING_REVIEW'
    });
  }
  auditLogs.push(
    {
      id: generateId('audit'),
      shipmentId: 'CC-2026-103',
      timestamp: isoOffsetDays(-4, 7),
      actorRole: 'exporter',
      action: 'SHIPMENT_CREATED',
      summary: 'Created booking CC-2026-103 (Hamburg -> Newark).'
    },
    {
      id: generateId('audit'),
      shipmentId: 'CC-2026-103',
      timestamp: isoOffsetDays(-2, 10),
      actorRole: 'exporter',
      action: 'DOC_UPLOADED',
      summary: 'All 3 export documents uploaded. Status promoted to Ready for Dispatch.'
    },
    {
      id: generateId('audit'),
      shipmentId: 'CC-2026-103',
      timestamp: isoOffsetDays(-1, 18),
      actorRole: 'forwarder',
      action: 'CARRIER_ASSIGNED',
      summary: 'Assigned Lufthansa Cargo (AWB Ref: LH-020-77891234).'
    }
  );
  messages.push({
    id: generateId('msg'),
    shipmentId: 'CC-2026-103',
    senderRole: 'forwarder',
    text: 'Lufthansa Cargo slot confirmed. Upload Air Waybill to unlock Dispatch.',
    timestamp: isoOffsetDays(-1, 18)
  });

  // -------------------------------------------------------------------------
  // 4. CC-2026-104: IN_TRANSIT (Complete docs, dispatched, checkpoints logged)
  // -------------------------------------------------------------------------
  shipments.push({
    id: 'CC-2026-104',
    originPort: 'Singapore (SGSIN)',
    destinationPort: 'Sydney (AUSYD)',
    cargoDescription: 'Enterprise Network Switches & Optical Transceivers',
    hsCode: '8517.62',
    weightKg: 1420,
    cargoValue: 196000,
    currency: 'SGD',
    incoterms: 'CIF',
    transportMode: 'Air Freight',
    etaDate: dateOffsetDays(2),
    carrierName: 'Singapore Airlines Cargo',
    trackingRef: 'SQ-618-44901211',
    lifecycleStatus: 'IN_TRANSIT',
    customsHoldReason: null,
    customsClearedAt: null,
    deliveredAt: null,
    createdAt: isoOffsetDays(-5, 6),
    updatedAt: isoOffsetDays(0, 8)
  });
  for (const [docType, code, uploader] of [
    ['Commercial Invoice', 'CI', 'exporter'],
    ['Packing List', 'PL', 'exporter'],
    ['Certificate of Origin', 'COO', 'exporter'],
    ['Air Waybill', 'AWB', 'forwarder']
  ]) {
    addBlobDoc({
      shipmentId: 'CC-2026-104',
      docType,
      fileName: `${code}_CC-2026-104.pdf`,
      mimeType: 'application/pdf',
      blob: createSamplePdfBlob(`${docType} — CC-2026-104`, [
        'Route: Singapore (SGSIN) -> Sydney (AUSYD)',
        'Carrier: Singapore Airlines Cargo | Ref: SQ-618-44901211',
        'Cargo: Enterprise Network Switches | HS 8517.62'
      ]),
      uploadedByRole: uploader,
      uploadedAt: isoOffsetDays(-3, 12),
      status: 'VERIFIED',
      reviewedByRole: 'broker',
      reviewedAt: isoOffsetDays(-2, 9)
    });
  }
  checkpoints.push(
    {
      id: generateId('chk'),
      shipmentId: 'CC-2026-104',
      location: 'Changi Airfreight Centre, Singapore',
      statusTag: 'DEPARTED_ORIGIN',
      notes: 'Cleared origin security screening and loaded onto SQ7284.',
      loggedByRole: 'transporter',
      timestamp: isoOffsetDays(-2, 22)
    },
    {
      id: generateId('chk'),
      shipmentId: 'CC-2026-104',
      location: 'Sydney Kingsford Smith Cargo Terminal',
      statusTag: 'ARRIVED_GATEWAY',
      notes: 'Aircraft landed; ULD container transferred to bonded customs shed.',
      loggedByRole: 'transporter',
      timestamp: isoOffsetDays(0, 8)
    }
  );
  auditLogs.push(
    {
      id: generateId('audit'),
      shipmentId: 'CC-2026-104',
      timestamp: isoOffsetDays(-3, 14),
      actorRole: 'forwarder',
      action: 'SHIPMENT_DISPATCHED',
      summary: 'Dispatched via Singapore Airlines Cargo (SQ-618-44901211).'
    },
    {
      id: generateId('audit'),
      shipmentId: 'CC-2026-104',
      timestamp: isoOffsetDays(0, 8),
      actorRole: 'transporter',
      action: 'CHECKPOINT_LOGGED',
      summary: 'Checkpoint at Sydney Kingsford Smith Cargo Terminal: ULD transferred to bonded shed.'
    }
  );

  // -------------------------------------------------------------------------
  // 5. CC-2026-105: CUSTOMS_HOLD (Active hold + re-uploaded version history demo!)
  // -------------------------------------------------------------------------
  shipments.push({
    id: 'CC-2026-105',
    originPort: 'Tokyo (JPTYO)',
    destinationPort: 'Seattle (USSEA)',
    cargoDescription: 'Industrial Robotic Welding Arms (8 Units)',
    hsCode: '8515.31',
    weightKg: 9400,
    cargoValue: 420000,
    currency: 'USD',
    incoterms: 'DDP',
    transportMode: 'Sea Freight',
    etaDate: dateOffsetDays(1),
    carrierName: 'ONE (Ocean Network Express)',
    trackingRef: 'ONEY-TYO883219',
    lifecycleStatus: 'CUSTOMS_HOLD',
    customsHoldReason: 'Physical inspection requested: HS 8515.31 valuation mismatch vs packing manifest.',
    customsClearedAt: null,
    deliveredAt: null,
    createdAt: isoOffsetDays(-9, 10),
    updatedAt: isoOffsetDays(0, 9)
  });

  // Commercial Invoice with 2 versions (v1 flagged, v2 re-uploaded and pending review!)
  const ciDoc105 = addBlobDoc({
    shipmentId: 'CC-2026-105',
    docType: 'Commercial Invoice',
    fileName: 'CI_CC-2026-105_v1.pdf',
    mimeType: 'application/pdf',
    blob: createSamplePdfBlob('Commercial Invoice v1 — CC-2026-105', [
      'Original invoice listed unit price mismatch ($410,000 total).',
      'Flagged by US Customs Broker.'
    ]),
    uploadedByRole: 'exporter',
    uploadedAt: isoOffsetDays(-7, 10),
    status: 'FLAGGED',
    flagReason: 'Declared total ($410,000) mismatched contract purchase order ($420,000).',
    reviewedByRole: 'broker',
    reviewedAt: isoOffsetDays(-1, 11)
  });
  addBlobDoc({
    shipmentId: 'CC-2026-105',
    docType: 'Commercial Invoice',
    fileName: 'CI_CC-2026-105_v2_Revised.pdf',
    mimeType: 'application/pdf',
    blob: createSamplePdfBlob('Commercial Invoice v2 (Revised) — CC-2026-105', [
      'Amended Total Value: USD 420,000 (8 x $52,500 Robotic Welding Arms)',
      'HS Code: 8515.31 | Incoterms: DDP Seattle',
      'Includes signed Exporter price reconciliation addendum.'
    ]),
    uploadedByRole: 'exporter',
    uploadedAt: isoOffsetDays(0, 9),
    status: 'PENDING_REVIEW',
    existingDoc: ciDoc105
  });

  for (const [docType, code, uploader] of [
    ['Packing List', 'PL', 'exporter'],
    ['Certificate of Origin', 'COO', 'exporter'],
    ['Bill of Lading', 'BOL', 'forwarder']
  ]) {
    addBlobDoc({
      shipmentId: 'CC-2026-105',
      docType,
      fileName: `${code}_CC-2026-105.pdf`,
      mimeType: 'application/pdf',
      blob: createSamplePdfBlob(`${docType} — CC-2026-105`, [
        'Route: Tokyo (JPTYO) -> Seattle (USSEA)',
        'Carrier: ONE | B/L: ONEY-TYO883219',
        'Gross Weight: 9,400 kg | 8 Industrial Robotic Arms'
      ]),
      uploadedByRole: uploader,
      uploadedAt: isoOffsetDays(-7, 11),
      status: 'VERIFIED',
      reviewedByRole: 'broker',
      reviewedAt: isoOffsetDays(-1, 11)
    });
  }
  auditLogs.push(
    {
      id: generateId('audit'),
      shipmentId: 'CC-2026-105',
      timestamp: isoOffsetDays(-1, 11),
      actorRole: 'broker',
      action: 'CUSTOMS_HOLD_PLACED',
      summary: 'Placed Customs Hold: Physical inspection requested: HS 8515.31 valuation mismatch vs packing manifest.'
    },
    {
      id: generateId('audit'),
      shipmentId: 'CC-2026-105',
      timestamp: isoOffsetDays(0, 9),
      actorRole: 'exporter',
      action: 'DOC_REUPLOADED',
      summary: 'Commercial Invoice v2 (CI_CC-2026-105_v2_Revised.pdf) re-uploaded for Broker review.'
    }
  );
  messages.push(
    {
      id: generateId('msg'),
      shipmentId: 'CC-2026-105',
      senderRole: 'exporter',
      text: 'Uploaded revised Commercial Invoice v2 matching $420,000 PO value. Ready for Broker verification and hold release.',
      timestamp: isoOffsetDays(0, 9)
    }
  );

  // -------------------------------------------------------------------------
  // 6. CC-2026-106: CUSTOMS_CLEARED (Ready for Transporter Out for Delivery)
  // -------------------------------------------------------------------------
  shipments.push({
    id: 'CC-2026-106',
    originPort: 'Busan (KRPUS)',
    destinationPort: 'Vancouver (CAVAN)',
    cargoDescription: 'Automotive EV Inverter Assemblies (18 Pallets)',
    hsCode: '8504.40',
    weightKg: 3890,
    cargoValue: 278000,
    currency: 'USD',
    incoterms: 'CIF',
    transportMode: 'Sea Freight',
    etaDate: dateOffsetDays(1),
    carrierName: 'HMM Co.',
    trackingRef: 'HDMU-KRP551908',
    lifecycleStatus: 'CUSTOMS_CLEARED',
    customsHoldReason: null,
    customsClearedAt: isoOffsetDays(0, 7),
    deliveredAt: null,
    createdAt: isoOffsetDays(-12, 8),
    updatedAt: isoOffsetDays(0, 7)
  });
  for (const [docType, code, uploader] of [
    ['Commercial Invoice', 'CI', 'exporter'],
    ['Packing List', 'PL', 'exporter'],
    ['Certificate of Origin', 'COO', 'exporter'],
    ['Bill of Lading', 'BOL', 'forwarder']
  ]) {
    addBlobDoc({
      shipmentId: 'CC-2026-106',
      docType,
      fileName: `${code}_CC-2026-106.pdf`,
      mimeType: 'application/pdf',
      blob: createSamplePdfBlob(`${docType} — CC-2026-106`, [
        'Route: Busan (KRPUS) -> Vancouver (CAVAN)',
        'Cargo: EV Inverter Assemblies | HS 8504.40',
        'Customs Status: CLEARED FOR RELEASE'
      ]),
      uploadedByRole: uploader,
      uploadedAt: isoOffsetDays(-9, 13),
      status: 'VERIFIED',
      reviewedByRole: 'broker',
      reviewedAt: isoOffsetDays(0, 7)
    });
  }
  checkpoints.push({
    id: generateId('chk'),
    shipmentId: 'CC-2026-106',
    location: 'Port of Vancouver — Centerm Terminal',
    statusTag: 'CUSTOMS_RELEASED',
    notes: 'CBSA customs release number issued. Ready for drayage pickup.',
    loggedByRole: 'transporter',
    timestamp: isoOffsetDays(0, 7)
  });
  auditLogs.push({
    id: generateId('audit'),
    shipmentId: 'CC-2026-106',
    timestamp: isoOffsetDays(0, 7),
    actorRole: 'broker',
    action: 'CUSTOMS_CLEARED',
    summary: 'All mandatory documents verified. Customs clearance granted.'
  });

  // -------------------------------------------------------------------------
  // 7. CC-2026-107: DELIVERED (Full end-to-end history with real PNG POD)
  // -------------------------------------------------------------------------
  const podBlob = await createSamplePngBlob(
    'Shipment CC-2026-107 — Chennai to Dubai',
    'Medical Diagnostic Reagents (Cold Chain 2-8C)',
    'Amina Al-Mansoori (Warehouse Lead)'
  );
  shipments.push({
    id: 'CC-2026-107',
    originPort: 'Chennai (INMAA)',
    destinationPort: 'Dubai (AEDXB)',
    cargoDescription: 'Medical Diagnostic Reagents (Cold Chain 2–8°C)',
    hsCode: '3822.19',
    weightKg: 640,
    cargoValue: 94500,
    currency: 'USD',
    incoterms: 'CIF',
    transportMode: 'Air Freight',
    etaDate: dateOffsetDays(-1),
    carrierName: 'Emirates SkyCargo',
    trackingRef: 'EK-176-99012345',
    lifecycleStatus: 'DELIVERED',
    customsHoldReason: null,
    customsClearedAt: isoOffsetDays(-2, 15),
    deliveredAt: isoOffsetDays(-1, 17),
    createdAt: isoOffsetDays(-6, 9),
    updatedAt: isoOffsetDays(-1, 17)
  });
  for (const [docType, code, uploader] of [
    ['Commercial Invoice', 'CI', 'exporter'],
    ['Packing List', 'PL', 'exporter'],
    ['Certificate of Origin', 'COO', 'exporter'],
    ['Air Waybill', 'AWB', 'forwarder']
  ]) {
    addBlobDoc({
      shipmentId: 'CC-2026-107',
      docType,
      fileName: `${code}_CC-2026-107.pdf`,
      mimeType: 'application/pdf',
      blob: createSamplePdfBlob(`${docType} — CC-2026-107`, [
        'Route: Chennai (INMAA) -> Dubai (AEDXB)',
        'Carrier: Emirates SkyCargo | Ref: EK-176-99012345',
        'Cargo: Medical Diagnostic Reagents | HS 3822.19'
      ]),
      uploadedByRole: uploader,
      uploadedAt: isoOffsetDays(-5, 11),
      status: 'VERIFIED',
      reviewedByRole: 'broker',
      reviewedAt: isoOffsetDays(-2, 15)
    });
  }
  addBlobDoc({
    shipmentId: 'CC-2026-107',
    docType: 'Proof of Delivery (POD)',
    fileName: 'POD_CC-2026-107_Signed.png',
    mimeType: 'image/png',
    blob: podBlob,
    uploadedByRole: 'transporter',
    uploadedAt: isoOffsetDays(-1, 17),
    status: 'VERIFIED',
    receiverName: 'Amina Al-Mansoori'
  });
  checkpoints.push(
    {
      id: generateId('chk'),
      shipmentId: 'CC-2026-107',
      location: 'Dubai SkyCargo Cold Storage Hub',
      statusTag: 'ARRIVED_GATEWAY',
      notes: 'Temperature log verified continuously at 4.1°C.',
      loggedByRole: 'transporter',
      timestamp: isoOffsetDays(-2, 12)
    },
    {
      id: generateId('chk'),
      shipmentId: 'CC-2026-107',
      location: 'Al Quoz Medical Logistics Park, Dubai',
      statusTag: 'DELIVERED',
      notes: 'Handed over to Amina Al-Mansoori with signed digital POD.',
      loggedByRole: 'transporter',
      timestamp: isoOffsetDays(-1, 17)
    }
  );
  auditLogs.push(
    {
      id: generateId('audit'),
      shipmentId: 'CC-2026-107',
      timestamp: isoOffsetDays(-2, 15),
      actorRole: 'broker',
      action: 'CUSTOMS_CLEARED',
      summary: 'Cleared Dubai customs after full document verification.'
    },
    {
      id: generateId('audit'),
      shipmentId: 'CC-2026-107',
      timestamp: isoOffsetDays(-1, 17),
      actorRole: 'transporter',
      action: 'SHIPMENT_DELIVERED',
      summary: 'Delivered to receiver Amina Al-Mansoori with verified POD.'
    }
  );

  // Compute independent statuses for every seeded shipment
  const docsByShip = new Map();
  for (const d of documents) {
    if (!docsByShip.has(d.shipmentId)) docsByShip.set(d.shipmentId, []);
    docsByShip.get(d.shipmentId).push(d);
  }
  for (const ship of shipments) {
    const computed = computeIndependentStatuses(ship, docsByShip.get(ship.id) || []);
    Object.assign(ship, computed);
  }

  const alerts = evaluateShipmentAlerts(shipments, documents, []);

  await bulkSeedAtomic({
    shipments,
    documents,
    documentBlobs,
    auditLogs,
    checkpoints,
    messages,
    alerts,
    meta: [{ key: 'seeded', value: true }]
  });
}

// ============================================================================
// Guided Demo Walkthrough (Step-by-Step Across All 4 Roles)
// ============================================================================

export const WALKTHROUGH_STEPS = [
  {
    id: 'step-1',
    title: '1. Exporter: Create & Upload Export Docs',
    role: 'exporter',
    view: 'shipments',
    shipmentId: 'CC-2026-102',
    summary:
      'Switch to Exporter to inspect flagged & missing compliance documents. Every role shares the exact same IndexedDB records in real time.',
    tasks: [
      'Click "+ New Shipment" to test strict validation (no negative weight/value).',
      'In CC-2026-102 -> Documents, re-upload Commercial Invoice v2 (PDF/JPG/PNG) & upload Certificate of Origin.'
    ]
  },
  {
    id: 'step-2',
    title: '2. Freight Forwarder: Assign Carrier & Dispatch',
    role: 'forwarder',
    view: 'shipments',
    shipmentId: 'CC-2026-103',
    summary:
      'Dispatch is strictly blocked unless all 3 export documents exist and are unflagged, carrier & tracking are assigned, and a Bill of Lading or Air Waybill is uploaded.',
    tasks: [
      'Open CC-2026-103 -> Overview to see the exact Dispatch Gate checklist.',
      'Upload an Air Waybill in Documents, then click "Dispatch Shipment".'
    ]
  },
  {
    id: 'step-3',
    title: '3. Customs Broker: Preview, Hold & Clear',
    role: 'broker',
    view: 'shipments',
    shipmentId: 'CC-2026-105',
    summary:
      'Customs Broker can preview binary PDFs/images in-app, flag issues with mandatory reasons, resolve customs holds, and grant clearance only once every mandatory doc is verified.',
    tasks: [
      'Open CC-2026-105 -> Documents and preview Commercial Invoice v2 (PDF).',
      'Verify Commercial Invoice v2, Resolve Customs Hold with a reason, then click "Grant Customs Clearance".'
    ]
  },
  {
    id: 'step-4',
    title: '4. Transporter: Checkpoints, POD & Delivery',
    role: 'transporter',
    view: 'shipments',
    shipmentId: 'CC-2026-106',
    summary:
      'Delivery is blocked until Customs is CLEARED and a valid Proof of Delivery (POD) with receiver name is uploaded.',
    tasks: [
      'Open CC-2026-106 -> Overview and click "Start Out for Delivery".',
      'Log a checkpoint in Timeline, upload a POD image/PDF with receiver name, and click "Mark Delivered".'
    ]
  },
  {
    id: 'step-5',
    title: '5. Smart Alerts, Partner Chat & Judge Tools',
    role: 'broker',
    view: 'alerts',
    shipmentId: null,
    summary:
      'Rule-based alerts deduplicate automatically across shipments and persist acknowledgements. Use Backup JSON / Restore JSON / Reset Demo Data in the sidebar at any time.',
    tasks: [
      'Filter Smart Alerts by Critical / Warning / Info and acknowledge an alert.',
      'Open any shipment -> Partner Chat & Timeline to inspect the immutable audit trail.'
    ]
  }
];
