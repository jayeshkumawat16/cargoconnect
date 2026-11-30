// documents.js — Real Document Management (IndexedDB Blob Storage & Version History)

import {
  generateId,
  getDocumentBlob,
  getDocumentById,
  getDocumentsByShipment,
  getShipmentById,
  saveDocumentVersionAtomic,
  updateDocumentReviewAtomic
} from './db.js';
import {
  EXPORT_REQUIRED_DOCS,
  POD_DOC_TYPE,
  TRANSPORT_DOC_TYPES,
  computeIndependentStatuses,
  getExportDocReadiness,
  getLatestDocVersion,
  validateReason
} from './workflow.js';

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png'
]);

const EXT_TO_MIME = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png'
};

/**
 * Determine which role is permitted to upload/re-upload a given document type.
 */
export function getAllowedUploadRole(docType) {
  if (EXPORT_REQUIRED_DOCS.includes(docType)) return 'exporter';
  if (TRANSPORT_DOC_TYPES.includes(docType)) return 'forwarder';
  if (docType === POD_DOC_TYPE) return 'transporter';
  return null;
}

/**
 * Verify binary magic bytes for PDF (%PDF), JPEG (FF D8 FF), or PNG (89 50 4E 47).
 */
async function checkMagicBytes(file, expectedMime) {
  const headerBuf = await file.slice(0, 8).arrayBuffer();
  const bytes = new Uint8Array(headerBuf);

  if (expectedMime === 'application/pdf') {
    // %PDF-
    return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  }
  if (expectedMime === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (expectedMime === 'image/png') {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  return false;
}

/**
 * Validate uploaded File object (size, MIME, extension, magic header).
 * Runs asynchronously BEFORE opening an IndexedDB transaction.
 */
export async function validateUploadFile(file) {
  if (!(file instanceof File) && !(file instanceof Blob)) {
    throw new Error('Please select a valid file to upload.');
  }
  if (!file.size || file.size <= 0) {
    throw new Error('Selected file is empty (0 bytes).');
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new Error('File exceeds the 10 MB maximum size limit.');
  }

  const fileName = String(file.name || 'document');
  const ext = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
  const inferredMime = EXT_TO_MIME[ext] || '';
  const mimeType = file.type || inferredMime;

  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    throw new Error('Only PDF, JPG, and PNG files are allowed.');
  }
  if (ext && EXT_TO_MIME[ext] && EXT_TO_MIME[ext] !== mimeType) {
    throw new Error(`File extension (.${ext}) does not match file MIME type (${mimeType}).`);
  }

  const signatureValid = await checkMagicBytes(file, mimeType);
  if (!signatureValid) {
    throw new Error(`File content does not match a valid ${mimeType === 'application/pdf' ? 'PDF' : 'image'} header.`);
  }

  return { fileName, mimeType, size: file.size };
}

/**
 * Upload or re-upload a new document version into IndexedDB Blob Storage.
 */
export async function uploadDocument({ shipmentId, docType, file, role, receiverName = '' }) {
  const expectedRole = getAllowedUploadRole(docType);
  if (!expectedRole) {
    throw new Error(`Unsupported document type: ${docType}`);
  }
  if (role !== expectedRole) {
    throw new Error(`Only the ${expectedRole} role can upload ${docType}.`);
  }

  const cleanReceiver = String(receiverName || '').trim();
  if (docType === POD_DOC_TYPE && cleanReceiver.length < 2) {
    throw new Error('Receiver name is required when uploading Proof of Delivery (POD).');
  }

  // Validate file + read bytes BEFORE opening write transaction
  const { fileName, mimeType, size } = await validateUploadFile(file);
  const arrayBuffer = await file.arrayBuffer();
  const storedBlob = new Blob([arrayBuffer], { type: mimeType });

  // Read current shipment & docs
  const [shipment, existingDocs] = await Promise.all([
    getShipmentById(shipmentId),
    getDocumentsByShipment(shipmentId)
  ]);

  if (!shipment) {
    throw new Error(`Shipment ${shipmentId} not found.`);
  }

  const nowIso = new Date().toISOString();
  const existingDoc = existingDocs.find((d) => d.docType === docType) || null;
  const nextVersionNum = existingDoc ? existingDoc.versions.length + 1 : 1;
  const blobId = generateId('blob');

  const newVersion = {
    version: nextVersionNum,
    blobId,
    fileName,
    mimeType,
    size,
    uploadedByRole: role,
    uploadedAt: nowIso,
    status: docType === POD_DOC_TYPE ? 'VERIFIED' : 'PENDING_REVIEW',
    flagReason: null,
    reviewedByRole: null,
    reviewedAt: null,
    receiverName: docType === POD_DOC_TYPE ? cleanReceiver : null
  };

  const docRecord = existingDoc
    ? {
        ...existingDoc,
        updatedAt: nowIso,
        versions: [...existingDoc.versions, newVersion]
      }
    : {
        id: generateId('doc'),
        shipmentId,
        docType,
        createdAt: nowIso,
        updatedAt: nowIso,
        versions: [newVersion]
      };

  const updatedDocs = existingDoc
    ? existingDocs.map((d) => (d.id === docRecord.id ? docRecord : d))
    : [...existingDocs, docRecord];

  // Auto-advance early booking lifecycle when export documents arrive
  let nextLifecycle = shipment.lifecycleStatus;
  if (EXPORT_REQUIRED_DOCS.includes(docType)) {
    const readiness = getExportDocReadiness(updatedDocs);
    if (shipment.lifecycleStatus === 'BOOKED') {
      nextLifecycle =
        readiness.missingExport.length === 0 && readiness.flaggedExport.length === 0
          ? 'READY_FOR_DISPATCH'
          : 'DOCS_PENDING';
    } else if (shipment.lifecycleStatus === 'DOCS_PENDING') {
      if (readiness.missingExport.length === 0 && readiness.flaggedExport.length === 0) {
        nextLifecycle = 'READY_FOR_DISPATCH';
      }
    }
  }

  const draftShipment = {
    ...shipment,
    lifecycleStatus: nextLifecycle,
    updatedAt: nowIso
  };
  const independent = computeIndependentStatuses(draftShipment, updatedDocs);
  const updatedShipment = {
    ...draftShipment,
    ...independent
  };

  const isReupload = nextVersionNum > 1;
  const auditEntry = {
    id: generateId('audit'),
    shipmentId,
    timestamp: nowIso,
    actorRole: role,
    action: isReupload ? 'DOC_REUPLOADED' : 'DOC_UPLOADED',
    summary: `${docType} v${nextVersionNum} (${fileName}) ${isReupload ? 're-uploaded' : 'uploaded'}${
      docType === POD_DOC_TYPE ? ` — Receiver: ${cleanReceiver}` : ''
    }.`,
    details: {
      docType,
      version: nextVersionNum,
      fileName,
      size,
      lifecycleChanged: nextLifecycle !== shipment.lifecycleStatus ? `${shipment.lifecycleStatus} -> ${nextLifecycle}` : null
    }
  };

  await saveDocumentVersionAtomic({
    blobRecord: { id: blobId, blob: storedBlob, mimeType, fileName },
    docRecord,
    shipment: updatedShipment,
    auditEntry
  });

  return { docRecord, shipment: updatedShipment };
}

/**
 * Customs Broker verifies the latest version of a document.
 */
export async function verifyDocument({ docId, role }) {
  if (role !== 'broker') {
    throw new Error('Only the Customs Broker role can verify documents.');
  }

  const doc = await getDocumentById(docId);
  if (!doc) {
    throw new Error('Document not found.');
  }

  const latest = getLatestDocVersion(doc);
  if (!latest) {
    throw new Error('Document has no uploaded versions.');
  }
  if (latest.status === 'VERIFIED') {
    throw new Error(`${doc.docType} v${latest.version} is already verified.`);
  }

  const [shipment, shipmentDocs] = await Promise.all([
    getShipmentById(doc.shipmentId),
    getDocumentsByShipment(doc.shipmentId)
  ]);

  if (!shipment) {
    throw new Error(`Shipment ${doc.shipmentId} not found.`);
  }

  const nowIso = new Date().toISOString();
  const updatedVersions = doc.versions.map((v, idx) =>
    idx === doc.versions.length - 1
      ? {
          ...v,
          status: 'VERIFIED',
          flagReason: null,
          reviewedByRole: role,
          reviewedAt: nowIso
        }
      : v
  );

  const updatedDoc = {
    ...doc,
    updatedAt: nowIso,
    versions: updatedVersions
  };

  const mergedDocs = shipmentDocs.map((d) => (d.id === updatedDoc.id ? updatedDoc : d));
  const independent = computeIndependentStatuses(shipment, mergedDocs);
  const updatedShipment = {
    ...shipment,
    ...independent,
    updatedAt: nowIso
  };

  const auditEntry = {
    id: generateId('audit'),
    shipmentId: shipment.id,
    timestamp: nowIso,
    actorRole: role,
    action: 'DOC_VERIFIED',
    summary: `Verified ${doc.docType} v${latest.version} (${latest.fileName}).`,
    details: { docType: doc.docType, version: latest.version }
  };

  return updateDocumentReviewAtomic({
    docRecord: updatedDoc,
    shipment: updatedShipment,
    auditEntry
  });
}

/**
 * Customs Broker flags the latest version of a document with a mandatory reason.
 */
export async function flagDocument({ docId, role, reason }) {
  if (role !== 'broker') {
    throw new Error('Only the Customs Broker role can flag documents.');
  }

  const check = validateReason(reason, 'Flag reason');
  if (!check.valid) {
    throw new Error(check.error);
  }

  const doc = await getDocumentById(docId);
  if (!doc) {
    throw new Error('Document not found.');
  }
  const latest = getLatestDocVersion(doc);
  if (!latest) {
    throw new Error('Document has no uploaded versions.');
  }

  const [shipment, shipmentDocs] = await Promise.all([
    getShipmentById(doc.shipmentId),
    getDocumentsByShipment(doc.shipmentId)
  ]);

  if (!shipment) {
    throw new Error(`Shipment ${doc.shipmentId} not found.`);
  }

  const nowIso = new Date().toISOString();
  const updatedVersions = doc.versions.map((v, idx) =>
    idx === doc.versions.length - 1
      ? {
          ...v,
          status: 'FLAGGED',
          flagReason: check.value,
          reviewedByRole: role,
          reviewedAt: nowIso
        }
      : v
  );

  const updatedDoc = {
    ...doc,
    updatedAt: nowIso,
    versions: updatedVersions
  };

  const mergedDocs = shipmentDocs.map((d) => (d.id === updatedDoc.id ? updatedDoc : d));
  const independent = computeIndependentStatuses(shipment, mergedDocs);
  const updatedShipment = {
    ...shipment,
    ...independent,
    updatedAt: nowIso
  };

  const auditEntry = {
    id: generateId('audit'),
    shipmentId: shipment.id,
    timestamp: nowIso,
    actorRole: role,
    action: 'DOC_FLAGGED',
    summary: `Flagged ${doc.docType} v${latest.version}: "${check.value}"`,
    details: { docType: doc.docType, version: latest.version, reason: check.value }
  };

  return updateDocumentReviewAtomic({
    docRecord: updatedDoc,
    shipment: updatedShipment,
    auditEntry
  });
}

/**
 * Fetch an Object URL for previewing a stored document version.
 * Caller MUST revoke the returned URL when closing the preview modal.
 */
export async function createPreviewUrlForVersion(version) {
  if (!version || !version.blobId) {
    throw new Error('Missing document blob reference.');
  }
  const blobRecord = await getDocumentBlob(version.blobId);
  if (!blobRecord || !(blobRecord.blob instanceof Blob)) {
    throw new Error('Binary document file could not be located in IndexedDB.');
  }
  const typedBlob =
    blobRecord.blob.type === version.mimeType
      ? blobRecord.blob
      : new Blob([blobRecord.blob], { type: version.mimeType || 'application/octet-stream' });

  return {
    url: URL.createObjectURL(typedBlob),
    mimeType: version.mimeType || typedBlob.type,
    fileName: version.fileName || blobRecord.fileName || 'document'
  };
}

/**
 * Download a specific document version cleanly and revoke its object URL afterward.
 */
export async function downloadDocumentVersion(version) {
  const { url, fileName } = await createPreviewUrlForVersion(version);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
