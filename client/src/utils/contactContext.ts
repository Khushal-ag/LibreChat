export type AttachedContact = {
  name: string;
  company?: string;
  role?: string;
  status?: string;
  location?: string;
  email?: string;
  mobile?: string;
  profile?: string;
  notes?: string;
};

export type ParsedAttachedContactContext = {
  hasContext: boolean;
  displayText: string;
  contacts: AttachedContact[];
};

const ATTACHED_CONTACT_CONTEXT_HEADER = '[Attached Contact Context]';
const DETAIL_PREFIX_REGEX = /^(status|location|email|mobile|profile|notes):/i;

function parseContactLine(line: string): AttachedContact | null {
  const normalizedLine = line.replace(/^-\s*/, '').trim();
  if (!normalizedLine) {
    return null;
  }

  const segments = normalizedLine
    .split('|')
    .map((segment) => segment.trim())
    .filter(Boolean);

  if (segments.length === 0) {
    return null;
  }

  const headerParts: string[] = [];
  const details: Partial<AttachedContact> = {};
  let detailStarted = false;

  for (const segment of segments) {
    const separatorIndex = segment.indexOf(':');
    const hasDetailPrefix = DETAIL_PREFIX_REGEX.test(segment);

    if (!detailStarted && (separatorIndex === -1 || !hasDetailPrefix)) {
      headerParts.push(segment);
      continue;
    }

    detailStarted = true;

    if (separatorIndex === -1) {
      continue;
    }

    const key = segment.slice(0, separatorIndex).trim().toLowerCase();
    const value = segment.slice(separatorIndex + 1).trim();

    if (!value) {
      continue;
    }

    if (key === 'status') {
      details.status = value;
    } else if (key === 'location') {
      details.location = value;
    } else if (key === 'email') {
      details.email = value;
    } else if (key === 'mobile') {
      details.mobile = value;
    } else if (key === 'profile') {
      details.profile = value;
    } else if (key === 'notes') {
      details.notes = value;
    }
  }

  const name = headerParts[0] ?? '';
  const company = headerParts[1] ?? '';
  const role = headerParts[2] ?? '';

  if (!name && Object.keys(details).length === 0) {
    return null;
  }

  return {
    name,
    company,
    role,
    ...details,
  };
}

export function parseAttachedContactContext(text: string): ParsedAttachedContactContext {
  if (!text.startsWith(ATTACHED_CONTACT_CONTEXT_HEADER)) {
    return {
      hasContext: false,
      displayText: text,
      contacts: [],
    };
  }

  const separator = '\n\n';
  const separatorIndex = text.indexOf(separator);
  const contextBlock = separatorIndex >= 0 ? text.slice(0, separatorIndex) : text;
  const displayText = separatorIndex >= 0 ? text.slice(separatorIndex + separator.length) : '';

  const contacts = contextBlock
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => {
      if (!line || line.startsWith('[')) {
        return false;
      }

      const normalizedLine = line.replace(/^-\s*/, '');
      return DETAIL_PREFIX_REGEX.test(normalizedLine) || normalizedLine.includes('|');
    })
    .map((line) => parseContactLine(line))
    .filter((contact): contact is AttachedContact => contact != null);

  return {
    hasContext: true,
    displayText,
    contacts,
  };
}

export function stripAttachedContactContext(text: string): string {
  return parseAttachedContactContext(text).displayText;
}
