const { DynamicStructuredTool } = require('@langchain/core/tools');
const { z } = require('zod');
const { logger } = require('@librechat/data-schemas');
const Contact = require('~/models/Contact');

const MAX_QUERY_LENGTH = 160;
const MAX_COMPANY_LENGTH = 160;
const MAX_ROLE_LENGTH = 160;
const MAX_NAME_FILTER_LENGTH = 80;
const MAX_CITY_LENGTH = 120;
const MAX_STATE_LENGTH = 120;
const MAX_ATTRIBUTE_FILTER_KEY_LENGTH = 80;
const MAX_ATTRIBUTE_FILTER_VALUE_LENGTH = 160;
const MAX_NOTES_LENGTH = 300;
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

const contactSearchToolDefinition = {
  type: 'function',
  function: {
    name: 'search_contacts',
    description:
      'Search the user\'s saved contacts database. ALWAYS call this tool before answering contact-related queries (lists, counts, filters, or details), including person-name detail queries such as "give details about chatresh", name-letter filters like "names containing a", and location filters like "contacts from delhi". Do not answer using generic world knowledge when a person-name query can map to contacts. Do not claim lack of access to contacts when this tool is available. Examples: "who works at Acme?", "what do we know about John?", "list all CTOs", "contacts interested in AI", "contacts from delhi".',
    parameters: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'General search keywords (name, interest, topic)',
        },
        name_contains: {
          type: 'string',
          description:
            'Case-insensitive substring match on contact name. Use this for queries like "name has letter a".',
        },
        nameContains: {
          type: 'string',
          description:
            'Alias of name_contains for case-insensitive substring matching on contact name.',
        },
        company: {
          type: 'string',
          description: 'Filter by company name',
        },
        role: {
          type: 'string',
          description: 'Filter by job role or title',
        },
        city: {
          type: 'string',
          description: 'Filter by city from contact attributes (for example: delhi)',
        },
        state: {
          type: 'string',
          description: 'Filter by state from contact attributes',
        },
        attribute_key: {
          type: 'string',
          description: 'Filter by arbitrary attribute key (for example: industry, interests, tags)',
        },
        attributeKey: {
          type: 'string',
          description: 'Alias of attribute_key for arbitrary attribute key filtering.',
        },
        attribute_value: {
          type: 'string',
          description:
            'Filter by arbitrary attribute value (for example: ai infrastructure, series b, fintech).',
        },
        attributeValue: {
          type: 'string',
          description: 'Alias of attribute_value for arbitrary attribute value filtering.',
        },
        limit: {
          type: 'number',
          description: 'Max number of contacts to return (default: 25, max: 200)',
        },
      },
    },
  },
};

const contactSearchSchema = z.object({
  query: z.string().optional(),
  name_contains: z.string().optional(),
  nameContains: z.string().optional(),
  company: z.string().optional(),
  role: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  attribute_key: z.string().optional(),
  attributeKey: z.string().optional(),
  attribute_value: z.string().optional(),
  attributeValue: z.string().optional(),
  limit: z.number().int().min(1).max(200).optional(),
});

const sanitizeString = (value, maxLength = 256) => {
  if (value === null || value === undefined) {
    return '';
  }

  return String(value).trim().slice(0, maxLength);
};

const normalizeFieldKey = (value, maxLength = 80) =>
  sanitizeString(value, maxLength)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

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

const isSensitiveAttributeKey = (key) =>
  SENSITIVE_ATTRIBUTE_PATTERNS.some((pattern) => pattern.test(key));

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

const normalizeAttributes = (attributes) => {
  if (!attributes) {
    return {};
  }
  if (attributes instanceof Map) {
    return Object.fromEntries(attributes.entries());
  }
  if (typeof attributes === 'object') {
    return attributes;
  }
  return {};
};

const toSafeAttributesForTool = (attributes) => {
  const normalized = normalizeAttributes(attributes);
  const safeAttributes = {};

  for (const [rawKey, rawValue] of Object.entries(normalized)) {
    const key = sanitizeString(rawKey, 80);
    const value = sanitizeString(rawValue, 400);
    if (!key || !value) {
      continue;
    }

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

const formatContact = (contact) => ({
  ...contact,
  attributes: normalizeAttributes(contact.attributes),
});

const executeContactSearch = async (
  {
    query,
    name_contains,
    nameContains,
    company,
    role,
    city,
    state,
    attribute_key,
    attributeKey,
    attribute_value,
    attributeValue,
    limit = 25,
  },
  userId,
) => {
  try {
    const cap = Math.min(Math.max(Number(limit) || 25, 1), 200);
    const searchText = sanitizeString(query, MAX_QUERY_LENGTH);
    const nameContainsFilter = sanitizeString(
      name_contains || nameContains,
      MAX_NAME_FILTER_LENGTH,
    );
    const companyFilter = sanitizeString(company, MAX_COMPANY_LENGTH);
    const roleFilter = sanitizeString(role, MAX_ROLE_LENGTH);
    const cityFilter = sanitizeString(city, MAX_CITY_LENGTH);
    const stateFilter = sanitizeString(state, MAX_STATE_LENGTH);
    const attributeKeyFilter = normalizeFieldKey(
      attribute_key || attributeKey,
      MAX_ATTRIBUTE_FILTER_KEY_LENGTH,
    );
    const attributeValueFilter = sanitizeString(
      attribute_value || attributeValue,
      MAX_ATTRIBUTE_FILTER_VALUE_LENGTH,
    );
    const mongoQuery = buildContactSearchQuery({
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

    const findQuery = Contact.find(mongoQuery).limit(cap);
    findQuery.sort({ updatedAt: -1 });

    const [contacts, totalMatched] = await Promise.all([
      findQuery.lean(),
      Contact.countDocuments(mongoQuery),
    ]);
    const returnedCount = contacts.length;
    const truncated = totalMatched > returnedCount;

    if (contacts.length === 0) {
      return JSON.stringify({
        message: 'No contacts found matching your query.',
        contacts: [],
        returnedCount,
        totalMatched,
        truncated,
      });
    }

    const formatted = contacts.map((contact) => ({
      name: contact.name,
      company: contact.company,
      role: contact.role,
      email: contact.email,
      notes: sanitizeString(contact.notes, MAX_NOTES_LENGTH),
      attributes: toSafeAttributesForTool(contact.attributes),
    }));

    return JSON.stringify({
      count: formatted.length,
      returnedCount,
      totalMatched,
      truncated,
      contacts: formatted,
    });
  } catch (err) {
    logger.error('[executeContactSearch]', err);
    return JSON.stringify({ error: 'Failed to search contacts' });
  }
};

const createContactSearchTool = (userId) =>
  new DynamicStructuredTool({
    name: 'search_contacts',
    description: contactSearchToolDefinition.function.description,
    schema: contactSearchSchema,
    func: async (input) => executeContactSearch(input, userId),
  });

module.exports = {
  contactSearchToolDefinition,
  contactSearchSchema,
  createContactSearchTool,
  executeContactSearch,
  formatContact,
};
