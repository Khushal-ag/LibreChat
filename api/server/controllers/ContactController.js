const { logger } = require('@librechat/data-schemas');
const fs = require('fs');
const mongoose = require('mongoose');
const Contact = require('~/models/Contact');
const csv = require('csv-parser');
const { randomUUID } = require('crypto');
const { Readable } = require('stream');

const importJobs = new Map();
const deleteJobs = new Map();

const IMPORT_JOB_TTL_MS = 1000 * 60 * 60;
const DELETE_JOB_TTL_MS = 1000 * 60 * 60;
const MAX_TEXT_SEARCH_LENGTH = 160;
const MAX_NAME_LENGTH = 160;
const MAX_COMPANY_LENGTH = 160;
const MAX_ROLE_LENGTH = 160;
const MAX_NAME_FILTER_LENGTH = 80;
const MAX_CITY_LENGTH = 120;
const MAX_STATE_LENGTH = 120;
const MAX_ATTRIBUTE_FILTER_KEY_LENGTH = 80;
const MAX_ATTRIBUTE_FILTER_VALUE_LENGTH = 160;
const MAX_EMAIL_LENGTH = 254;
const MAX_NOTES_LENGTH = 2000;
const MAX_CURSOR_LENGTH = 1024;
const MAX_ATTRIBUTE_KEY_LENGTH = 80;
const MAX_ATTRIBUTE_VALUE_LENGTH = 500;
const MAX_ATTRIBUTE_COUNT = 100;
const SENSITIVE_ATTRIBUTE_PATTERNS = [
  /^id$/i,
  /_id$/i,
  /pan/i,
  /aadhaar|aadhar/i,
  /ssn/i,
  /passport/i,
  /tax/i,
  /mobile|phone/i,
  /chat_id/i,
  /lead_id/i,
  /state_id/i,
  /otp/i,
  /password|passcode/i,
];
const CSV_FIELD_ALIASES = {
  name: ['name', 'full_name', 'full', 'contact_name', 'contact'],
  firstName: ['first_name', 'firstname', 'first'],
  middleName: ['middle_name', 'middlename', 'middle'],
  lastName: ['last_name', 'lastname', 'last', 'surname', 'family_name'],
  company: ['company_name', 'company', 'organization', 'organisation', 'employer'],
  role: ['designation', 'role', 'title', 'job_title', 'position'],
  email: ['email', 'email_address', 'mail'],
  notes: ['notes', 'note', 'description', 'about'],
};

const CSV_EXCLUDED_ATTRIBUTE_FIELDS = new Set(
  Object.values(CSV_FIELD_ALIASES)
    .flat()
    .map((key) => key.toLowerCase()),
);

const toBoundedInteger = (value, fallback, min, max) => {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.min(max, Math.max(min, parsed));
};

const sanitizeString = (value, maxLength = 256) => {
  if (value === null || value === undefined) {
    return '';
  }

  return String(value).trim().slice(0, maxLength);
};

const normalizeFieldKey = (value, maxLength = MAX_ATTRIBUTE_KEY_LENGTH) =>
  sanitizeString(value, maxLength)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

const normalizeCsvRow = (row) => {
  const normalized = {};

  for (const [rawKey, rawValue] of Object.entries(row ?? {})) {
    const key = normalizeFieldKey(rawKey);
    if (!key) {
      continue;
    }

    normalized[key] = sanitizeString(rawValue, MAX_ATTRIBUTE_VALUE_LENGTH);
  }

  return normalized;
};

const normalizeAttributes = (attributes) => {
  if (!attributes || typeof attributes !== 'object' || Array.isArray(attributes)) {
    return {};
  }

  const normalized = {};
  let count = 0;

  for (const [rawKey, rawValue] of Object.entries(attributes)) {
    if (count >= MAX_ATTRIBUTE_COUNT) {
      break;
    }

    const key = sanitizeString(rawKey, MAX_ATTRIBUTE_KEY_LENGTH);
    const value = sanitizeString(rawValue, MAX_ATTRIBUTE_VALUE_LENGTH);
    if (!key || !value) {
      continue;
    }

    normalized[key] = value;
    count += 1;
  }

  return normalized;
};

const isSensitiveAttributeKey = (key) =>
  SENSITIVE_ATTRIBUTE_PATTERNS.some((pattern) => pattern.test(key));

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const toContainsRegex = (value) => ({ $regex: escapeRegex(value), $options: 'i' });

const buildAttributeValueExpression = (value) => ({
  $expr: {
    $gt: [
      {
        $size: {
          $filter: {
            input: { $objectToArray: { $ifNull: ['$attributes', {}] } },
            as: 'attribute',
            cond: {
              $regexMatch: {
                input: { $toString: '$$attribute.v' },
                regex: escapeRegex(value),
                options: 'i',
              },
            },
          },
        },
      },
      0,
    ],
  },
});

const buildAttributeKeyExpression = (key) => ({
  $expr: {
    $gt: [
      {
        $size: {
          $filter: {
            input: { $objectToArray: { $ifNull: ['$attributes', {}] } },
            as: 'attribute',
            cond: {
              $eq: [{ $toLower: '$$attribute.k' }, key.toLowerCase()],
            },
          },
        },
      },
      0,
    ],
  },
});

const pickCsvValue = (row, aliases, maxLength) => {
  for (const alias of aliases) {
    const value = sanitizeString(row?.[alias], maxLength);
    if (value) {
      return value;
    }
  }

  return '';
};

const resolveCsvName = (row) => {
  const directName = pickCsvValue(row, CSV_FIELD_ALIASES.name, MAX_NAME_LENGTH);
  if (directName) {
    return directName;
  }

  const firstName = pickCsvValue(row, CSV_FIELD_ALIASES.firstName, MAX_NAME_LENGTH);
  const middleName = pickCsvValue(row, CSV_FIELD_ALIASES.middleName, MAX_NAME_LENGTH);
  const lastName = pickCsvValue(row, CSV_FIELD_ALIASES.lastName, MAX_NAME_LENGTH);

  return [firstName, middleName, lastName].filter(Boolean).join(' ').slice(0, MAX_NAME_LENGTH);
};

const buildContactSearchQuery = ({
  userId,
  searchText,
  nameContains,
  company,
  role,
  city,
  state,
  attributeKey,
  attributeValue,
}) => {
  const query = { user: userId };
  const andFilters = [];

  if (searchText && searchText.length > 1) {
    const contains = toContainsRegex(searchText);
    andFilters.push({
      $or: [
        { name: contains },
        { company: contains },
        { role: contains },
        { email: contains },
        { notes: contains },
        { 'attributes.city': contains },
        { 'attributes.state': contains },
        buildAttributeValueExpression(searchText),
      ],
    });
  } else if (searchText) {
    andFilters.push({ name: toContainsRegex(searchText) });
  }

  if (nameContains) {
    andFilters.push({ name: toContainsRegex(nameContains) });
  }
  if (company) {
    andFilters.push({ company: toContainsRegex(company) });
  }
  if (role) {
    andFilters.push({ role: toContainsRegex(role) });
  }
  if (city) {
    andFilters.push({ 'attributes.city': toContainsRegex(city) });
  }
  if (state) {
    andFilters.push({ 'attributes.state': toContainsRegex(state) });
  }

  if (attributeKey && attributeValue) {
    andFilters.push({ [`attributes.${attributeKey}`]: toContainsRegex(attributeValue) });
  } else {
    if (attributeKey) {
      andFilters.push(buildAttributeKeyExpression(attributeKey));
    }
    if (attributeValue) {
      andFilters.push(buildAttributeValueExpression(attributeValue));
    }
  }

  if (andFilters.length === 1) {
    Object.assign(query, andFilters[0]);
  } else if (andFilters.length > 1) {
    query.$and = andFilters;
  }

  return query;
};

const maskPhoneValue = (value) => {
  const digitsOnly = value.replace(/\D/g, '');
  if (digitsOnly.length < 4) {
    return 'hidden';
  }

  return `******${digitsOnly.slice(-4)}`;
};

const maskSensitiveAttributeValue = (key, value) => {
  if (!value) {
    return '';
  }

  if (/mobile|phone|chat_id|lead_id/i.test(key)) {
    return maskPhoneValue(value);
  }

  if (/pan/i.test(key) && value.length > 4) {
    return `${value.slice(0, 2)}****${value.slice(-2)}`;
  }

  return 'hidden';
};

const toSafeAttributesForAI = (attributes) => {
  const normalized = normalizeAttributes(attributes);
  const safeAttributes = {};

  for (const [key, value] of Object.entries(normalized)) {
    if (isSensitiveAttributeKey(key)) {
      const masked = maskSensitiveAttributeValue(key, value);
      if (masked) {
        safeAttributes[key] = masked;
      }
      continue;
    }

    safeAttributes[key] = value;
  }

  return safeAttributes;
};

const sanitizeContactInput = (payload, { requireName = false } = {}) => {
  const name = sanitizeString(payload?.name, MAX_NAME_LENGTH);
  const company = sanitizeString(payload?.company, MAX_COMPANY_LENGTH);
  const role = sanitizeString(payload?.role, MAX_ROLE_LENGTH);
  const email = sanitizeString(payload?.email, MAX_EMAIL_LENGTH).toLowerCase();
  const notes = sanitizeString(payload?.notes, MAX_NOTES_LENGTH);
  const attributes = normalizeAttributes(payload?.attributes);

  if (requireName && !name) {
    return { error: 'Name is required' };
  }

  return {
    value: {
      name,
      company,
      role,
      email,
      notes,
      attributes,
    },
  };
};

const createImportJob = (userId) => {
  const jobId = randomUUID();
  const job = {
    jobId,
    userId,
    status: 'processing',
    parsedRows: 0,
    processedRows: 0,
    inserted: 0,
    failed: 0,
    skipped: 0,
    errors: [],
    startedAt: new Date().toISOString(),
    endedAt: null,
  };
  importJobs.set(jobId, job);
  return job;
};

const finishImportJob = (jobId, status, errorMessage) => {
  const job = importJobs.get(jobId);
  if (!job) {
    return;
  }
  job.status = status;
  job.endedAt = new Date().toISOString();
  if (errorMessage) {
    job.errors = [...job.errors, errorMessage].slice(0, 20);
  }

  setTimeout(() => {
    importJobs.delete(jobId);
  }, IMPORT_JOB_TTL_MS);
};

const createDeleteJob = async (userId, query) => {
  const jobId = randomUUID();
  const total = await Contact.countDocuments(query);
  const job = {
    jobId,
    userId,
    status: 'processing',
    total,
    processedCount: 0,
    deletedCount: 0,
    failedCount: 0,
    errors: [],
    startedAt: new Date().toISOString(),
    endedAt: null,
  };

  deleteJobs.set(jobId, job);
  return job;
};

const finishDeleteJob = (jobId, status, errorMessage) => {
  const job = deleteJobs.get(jobId);
  if (!job) {
    return;
  }

  job.status = status;
  job.endedAt = new Date().toISOString();
  if (errorMessage) {
    job.errors = [...job.errors, errorMessage].slice(0, 20);
  }

  setTimeout(() => {
    deleteJobs.delete(jobId);
  }, DELETE_JOB_TTL_MS);
};

const processDeleteJob = async (jobId, query) => {
  const job = deleteJobs.get(jobId);
  if (!job) {
    return;
  }

  const BATCH_SIZE = 1000;
  const cursor = Contact.find(query).select({ _id: 1 }).sort({ _id: 1 }).lean().cursor();

  let batch = [];

  const flushBatch = async () => {
    if (batch.length === 0) {
      return;
    }

    const ids = batch;
    batch = [];

    try {
      const result = await Contact.deleteMany({
        user: job.userId,
        _id: { $in: ids },
      });

      job.deletedCount += result.deletedCount ?? ids.length;
      job.processedCount += ids.length;
    } catch (err) {
      job.failedCount += ids.length;
      job.processedCount += ids.length;
      if (job.errors.length < 20) {
        job.errors.push(err.message);
      }
    }
  };

  try {
    for await (const document of cursor) {
      batch.push(document._id);
      if (batch.length >= BATCH_SIZE) {
        await flushBatch();
      }
    }

    await flushBatch();
    finishDeleteJob(jobId, 'completed');
  } catch (err) {
    logger.error('[processDeleteJob]', err);
    finishDeleteJob(jobId, 'failed', err.message);
  }
};

const processImportJob = async (jobId, fileSource) => {
  const job = importJobs.get(jobId);
  if (!job) {
    return;
  }
  const BATCH_SIZE = 500;

  let batch = [];

  const processBatch = async () => {
    if (batch.length === 0) {
      return;
    }

    const currentBatch = batch;
    batch = [];

    try {
      await Contact.insertMany(currentBatch, { ordered: false });
      job.inserted += currentBatch.length;
      job.processedRows += currentBatch.length;
    } catch (err) {
      const insertedCount = err.result?.nInserted || 0;
      const failedCount = currentBatch.length - insertedCount;
      job.inserted += insertedCount;
      job.failed += failedCount;
      job.processedRows += currentBatch.length;

      if (err.writeErrors?.length) {
        err.writeErrors.slice(0, 5).forEach((writeError) => {
          if (job.errors.length < 20) {
            job.errors.push(writeError.errmsg);
          }
        });
      }
    }
  };

  try {
    const inputStream =
      typeof fileSource?.filePath === 'string' && fileSource.filePath
        ? fs.createReadStream(fileSource.filePath)
        : Readable.from(fileSource?.fileBuffer ?? Buffer.alloc(0));
    const parser = inputStream.pipe(csv());

    for await (const rawRow of parser) {
      job.parsedRows += 1;
      const row = normalizeCsvRow(rawRow);

      const name = resolveCsvName(row);

      if (!name) {
        job.skipped += 1;
        continue;
      }

      const attributes = {};
      for (const [key, value] of Object.entries(row)) {
        if (!CSV_EXCLUDED_ATTRIBUTE_FIELDS.has(key) && value) {
          attributes[key] = value;
        }
      }

      const notesFromCsv = pickCsvValue(row, CSV_FIELD_ALIASES.notes, MAX_NOTES_LENGTH);

      batch.push({
        user: job.userId,
        name,
        email: pickCsvValue(row, CSV_FIELD_ALIASES.email, MAX_EMAIL_LENGTH).toLowerCase(),
        company: pickCsvValue(row, CSV_FIELD_ALIASES.company, MAX_COMPANY_LENGTH),
        role: pickCsvValue(row, CSV_FIELD_ALIASES.role, MAX_ROLE_LENGTH),
        notes: notesFromCsv,
        attributes: normalizeAttributes(attributes),
      });

      if (batch.length >= BATCH_SIZE) {
        await processBatch();
      }
    }

    await processBatch();

    finishImportJob(jobId, 'completed');
  } catch (err) {
    logger.error('[processImportJob]', err);
    finishImportJob(jobId, 'failed', err.message);
  } finally {
    if (typeof fileSource?.filePath === 'string' && fileSource.filePath) {
      fs.promises.unlink(fileSource.filePath).catch(() => undefined);
    }
  }
};

const formatContact = (contact) => ({
  ...contact,
  attributes:
    contact?.attributes instanceof Map
      ? Object.fromEntries(contact.attributes.entries())
      : normalizeAttributes(contact?.attributes),
});

const formatContactForAI = (contact) => {
  const normalizedContact = formatContact(contact);

  return {
    _id: normalizedContact._id,
    name: normalizedContact.name,
    company: normalizedContact.company,
    role: normalizedContact.role,
    email: normalizedContact.email,
    notes: sanitizeString(normalizedContact.notes, 300),
    attributes: toSafeAttributesForAI(normalizedContact.attributes),
    createdAt: normalizedContact.createdAt,
    updatedAt: normalizedContact.updatedAt,
  };
};

const formatSearchQuery = (search, userId) => {
  const query = { user: userId };
  const searchText = sanitizeString(search, MAX_TEXT_SEARCH_LENGTH);

  if (searchText) {
    query.$text = { $search: searchText };
  }

  return query;
};

const decodeContactsCursor = (rawCursor) => {
  const cursor = sanitizeString(rawCursor, MAX_CURSOR_LENGTH);
  if (!cursor) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    const createdAtRaw = sanitizeString(payload?.createdAt, 64);
    const id = sanitizeString(payload?.id, 80);
    if (!createdAtRaw || !id || !mongoose.Types.ObjectId.isValid(id)) {
      return null;
    }

    const createdAt = new Date(createdAtRaw);
    if (Number.isNaN(createdAt.getTime())) {
      return null;
    }

    return { createdAt, id };
  } catch (_error) {
    return null;
  }
};

const encodeContactsCursor = (contact) => {
  const createdAt =
    contact?.createdAt instanceof Date
      ? contact.createdAt.toISOString()
      : sanitizeString(contact?.createdAt, 64);
  const id = sanitizeString(contact?._id, 80);
  if (!createdAt || !id) {
    return null;
  }

  return Buffer.from(
    JSON.stringify({
      createdAt,
      id,
    }),
    'utf8',
  ).toString('base64url');
};

const applyContactsCursor = (query, cursorData) => {
  if (!cursorData) {
    return query;
  }

  const cursorId = new mongoose.Types.ObjectId(cursorData.id);

  return {
    ...query,
    $or: [
      { createdAt: { $lt: cursorData.createdAt } },
      { createdAt: cursorData.createdAt, _id: { $lt: cursorId } },
    ],
  };
};

// GET /api/contacts - paginated list with optional text search
const getContacts = async (req, res) => {
  try {
    const userId = req.user.id;
    const page = toBoundedInteger(req.query.page, 1, 1, 100000);
    const limit = toBoundedInteger(req.query.limit, 50, 1, 100);
    const baseQuery = formatSearchQuery(req.query.search, userId);
    const cursorData = decodeContactsCursor(req.query.cursor);

    if (cursorData) {
      const query = applyContactsCursor(baseQuery, cursorData);
      const rows = await Contact.find(query)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .lean();

      const hasNextPage = rows.length > limit;
      const contacts = hasNextPage ? rows.slice(0, limit) : rows;
      const lastContact = contacts.at(-1);
      const nextCursor = hasNextPage && lastContact ? encodeContactsCursor(lastContact) : null;

      return res.status(200).json({
        contacts: contacts.map(formatContact),
        nextCursor,
        hasNextPage,
      });
    }

    const [contacts, total] = await Promise.all([
      Contact.find(baseQuery)
        .sort({ createdAt: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Contact.countDocuments(baseQuery),
    ]);

    return res.status(200).json({
      contacts: contacts.map(formatContact),
      pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    });
  } catch (err) {
    logger.error('[getContacts]', err);
    return res.status(500).json({ message: err.message });
  }
};

// GET /api/contacts/:id
const getContact = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid contact id' });
    }

    const contact = await Contact.findOne({
      _id: req.params.id,
      user: req.user.id,
    }).lean();
    if (!contact) {
      return res.status(404).json({ message: 'Contact not found' });
    }
    return res.status(200).json(formatContact(contact));
  } catch (err) {
    logger.error('[getContact]', err);
    return res.status(500).json({ message: err.message });
  }
};

// POST /api/contacts
const createContact = async (req, res) => {
  try {
    const { value, error } = sanitizeContactInput(req.body, { requireName: true });
    if (error) {
      return res.status(400).json({ message: error });
    }

    const contact = await Contact.create({
      user: req.user.id,
      ...value,
    });

    return res.status(201).json(formatContact(contact.toObject ? contact.toObject() : contact));
  } catch (err) {
    logger.error('[createContact]', err);
    return res.status(500).json({ message: err.message });
  }
};

// PUT /api/contacts/:id
const updateContact = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid contact id' });
    }

    const hasName = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'name');
    const hasCompany = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'company');
    const hasRole = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'role');
    const hasEmail = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'email');
    const hasNotes = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'notes');
    const hasAttributes = Object.prototype.hasOwnProperty.call(req.body ?? {}, 'attributes');

    const updates = {};
    if (hasName) {
      const normalizedName = sanitizeString(req.body.name, MAX_NAME_LENGTH);
      if (!normalizedName) {
        return res.status(400).json({ message: 'Name is required' });
      }
      updates.name = normalizedName;
    }
    if (hasCompany) {
      updates.company = sanitizeString(req.body.company, MAX_COMPANY_LENGTH);
    }
    if (hasRole) {
      updates.role = sanitizeString(req.body.role, MAX_ROLE_LENGTH);
    }
    if (hasEmail) {
      updates.email = sanitizeString(req.body.email, MAX_EMAIL_LENGTH).toLowerCase();
    }
    if (hasNotes) {
      updates.notes = sanitizeString(req.body.notes, MAX_NOTES_LENGTH);
    }
    if (hasAttributes) {
      updates.attributes = normalizeAttributes(req.body.attributes);
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: 'No fields provided for update' });
    }

    const contact = await Contact.findOneAndUpdate(
      { _id: req.params.id, user: req.user.id },
      updates,
      { new: true, runValidators: true },
    ).lean();
    if (!contact) {
      return res.status(404).json({ message: 'Contact not found' });
    }
    return res.status(200).json(formatContact(contact));
  } catch (err) {
    logger.error('[updateContact]', err);
    return res.status(500).json({ message: err.message });
  }
};

// DELETE /api/contacts/:id
const deleteContact = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ message: 'Invalid contact id' });
    }

    const contact = await Contact.findOneAndDelete({
      _id: req.params.id,
      user: req.user.id,
    });
    if (!contact) {
      return res.status(404).json({ message: 'Contact not found' });
    }
    return res.status(200).json({ message: 'Contact deleted' });
  } catch (err) {
    logger.error('[deleteContact]', err);
    return res.status(500).json({ message: err.message });
  }
};

// DELETE /api/contacts/bulk - remove selected contacts in one request
const deleteContactsBulk = async (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const uniqueIds = [...new Set(ids.map((id) => String(id).trim()).filter(Boolean))];
    const validIds = uniqueIds.filter((id) => mongoose.Types.ObjectId.isValid(id));

    if (uniqueIds.length === 0 || validIds.length === 0) {
      return res.status(400).json({ message: 'No contacts selected for deletion' });
    }

    const result = await Contact.deleteMany({
      user: req.user.id,
      _id: { $in: validIds },
    });

    const deletedCount = result.deletedCount ?? 0;
    const invalidCount = uniqueIds.length - validIds.length;

    return res.status(200).json({
      requestedCount: uniqueIds.length,
      deletedCount,
      failedCount: Math.max(0, validIds.length - deletedCount) + invalidCount,
    });
  } catch (err) {
    logger.error('[deleteContactsBulk]', err);
    return res.status(500).json({ message: err.message });
  }
};

// DELETE /api/contacts - start asynchronous removal of all contacts for the current user
const deleteAllContacts = async (req, res) => {
  try {
    const query = formatSearchQuery(req.query.search, req.user.id);

    const job = await createDeleteJob(req.user.id, query);
    processDeleteJob(job.jobId, query);

    return res.status(202).json({
      jobId: job.jobId,
      status: job.status,
      total: job.total,
      deletedCount: job.deletedCount,
      startedAt: job.startedAt,
    });
  } catch (err) {
    logger.error('[deleteAllContacts]', err);
    return res.status(500).json({ message: err.message });
  }
};

// GET /api/contacts/delete-all/:jobId - delete-all progress
const getDeleteAllProgress = async (req, res) => {
  try {
    const job = deleteJobs.get(req.params.jobId);

    if (!job || job.userId !== req.user.id) {
      return res.status(404).json({ message: 'Delete job not found' });
    }

    const percent =
      job.total > 0 ? Math.min(100, Math.round((job.processedCount / job.total) * 100)) : 100;

    return res.status(200).json({
      jobId: job.jobId,
      status: job.status,
      total: job.total,
      processedCount: job.processedCount,
      deletedCount: job.deletedCount,
      failedCount: job.failedCount,
      errors: job.status === 'failed' ? job.errors : job.errors.slice(0, 5),
      startedAt: job.startedAt,
      endedAt: job.endedAt,
      percent,
    });
  } catch (err) {
    logger.error('[getDeleteAllProgress]', err);
    return res.status(500).json({ message: err.message });
  }
};

// POST /api/contacts/import - start asynchronous CSV bulk import
const importContacts = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: 'No file uploaded' });
    }

    const originalName = sanitizeString(req.file.originalname, 260);
    const mimeType = sanitizeString(req.file.mimetype, 120).toLowerCase();
    const isCsvByName = originalName.toLowerCase().endsWith('.csv');
    const isCsvByMime = mimeType.includes('csv') || mimeType.includes('plain');

    if (!isCsvByName && !isCsvByMime) {
      return res.status(400).json({ message: 'Please upload a CSV file' });
    }

    const job = createImportJob(req.user.id);
    processImportJob(job.jobId, {
      filePath: req.file.path,
      fileBuffer: req.file.buffer,
    });

    return res.status(202).json({
      jobId: job.jobId,
      status: job.status,
      startedAt: job.startedAt,
    });
  } catch (err) {
    logger.error('[importContacts]', err);
    return res.status(500).json({ message: err.message });
  }
};

// GET /api/contacts/import/:jobId - import progress
const getImportProgress = async (req, res) => {
  try {
    const job = importJobs.get(req.params.jobId);

    if (!job || job.userId !== req.user.id) {
      return res.status(404).json({ message: 'Import job not found' });
    }

    const elapsedMs = Math.max(new Date().getTime() - new Date(job.startedAt).getTime(), 1);
    const rowsPerSecond = Math.round((job.processedRows / elapsedMs) * 1000);

    return res.status(200).json({
      jobId: job.jobId,
      status: job.status,
      parsedRows: job.parsedRows,
      processedRows: job.processedRows,
      inserted: job.inserted,
      failed: job.failed,
      skipped: job.skipped,
      errors: job.status === 'failed' ? job.errors : job.errors.slice(0, 5),
      startedAt: job.startedAt,
      endedAt: job.endedAt,
      rowsPerSecond,
    });
  } catch (err) {
    logger.error('[getImportProgress]', err);
    return res.status(500).json({ message: err.message });
  }
};

// GET /api/contacts/search?q=... - used by the AI tool
const searchContactsForAI = async (req, res) => {
  try {
    const userId = req.user.id;
    const searchText = sanitizeString(req.query.q, MAX_TEXT_SEARCH_LENGTH);
    const nameContainsFilter = sanitizeString(
      req.query.name_contains || req.query.nameContains,
      MAX_NAME_FILTER_LENGTH,
    );
    const companyFilter = sanitizeString(req.query.company, MAX_COMPANY_LENGTH);
    const roleFilter = sanitizeString(req.query.role, MAX_ROLE_LENGTH);
    const cityFilter = sanitizeString(req.query.city, MAX_CITY_LENGTH);
    const stateFilter = sanitizeString(req.query.state, MAX_STATE_LENGTH);
    const attributeKeyFilter = normalizeFieldKey(
      req.query.attribute_key || req.query.attributeKey,
      MAX_ATTRIBUTE_FILTER_KEY_LENGTH,
    );
    const attributeValueFilter = sanitizeString(
      req.query.attribute_value || req.query.attributeValue,
      MAX_ATTRIBUTE_FILTER_VALUE_LENGTH,
    );
    const limit = toBoundedInteger(req.query.limit, 10, 1, 50);

    const query = buildContactSearchQuery({
      userId,
      searchText,
      nameContains: nameContainsFilter,
      company: companyFilter,
      role: roleFilter,
      city: cityFilter,
      state: stateFilter,
      attributeKey: attributeKeyFilter,
      attributeValue: attributeValueFilter,
    });

    const findQuery = Contact.find(query).limit(limit);
    findQuery.sort({ updatedAt: -1 });

    const [contacts, totalMatched] = await Promise.all([
      findQuery.lean(),
      Contact.countDocuments(query),
    ]);

    const returnedCount = contacts.length;
    const truncated = totalMatched > returnedCount;

    return res.status(200).json({
      contacts: contacts.map(formatContactForAI),
      returnedCount,
      totalMatched,
      truncated,
    });
  } catch (err) {
    logger.error('[searchContactsForAI]', err);
    return res.status(500).json({ message: err.message });
  }
};

module.exports = {
  getContacts,
  getContact,
  createContact,
  updateContact,
  deleteContact,
  deleteContactsBulk,
  deleteAllContacts,
  getDeleteAllProgress,
  importContacts,
  getImportProgress,
  searchContactsForAI,
};
