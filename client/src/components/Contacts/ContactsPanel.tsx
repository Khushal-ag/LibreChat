import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useRecoilState } from 'recoil';
import {
  Briefcase,
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Mail,
  MessageCirclePlus,
  PencilLine,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Button,
  Input,
  Label,
  OGDialog,
  OGDialogTemplate,
  Spinner,
  TextareaAutosize,
  useToastContext,
} from '@librechat/client';
import { QueryKeys } from 'librechat-data-provider';
import type { Contact, ContactUpsertInput } from 'librechat-data-provider';
import {
  useBulkDeleteContactsMutation,
  useCreateContactMutation,
  useDeleteAllContactsMutation,
  useDeleteContactMutation,
  useGetContactDeleteAllProgressQuery,
  useGetContactImportProgressQuery,
  useGetContactsQuery,
  useImportContactsMutation,
  useUpdateContactMutation,
} from '~/data-provider';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';
import store from '~/store';

type AttributeRow = {
  key: string;
  value: string;
};

type ContactFormState = {
  name: string;
  company: string;
  role: string;
  email: string;
  notes: string;
  attributes: AttributeRow[];
};

const EMPTY_FORM_STATE: ContactFormState = {
  name: '',
  company: '',
  role: '',
  email: '',
  notes: '',
  attributes: [{ key: '', value: '' }],
};

function contactToFormState(contact?: Contact | null): ContactFormState {
  const attributes = contact?.attributes
    ? Object.entries(contact.attributes).map(([key, value]) => ({ key, value }))
    : [];

  return {
    name: contact?.name ?? '',
    company: contact?.company ?? '',
    role: contact?.role ?? '',
    email: contact?.email ?? '',
    notes: contact?.notes ?? '',
    attributes: attributes.length > 0 ? attributes : [{ key: '', value: '' }],
  };
}

function toContactPayload(form: ContactFormState): ContactUpsertInput {
  const attributes = form.attributes.reduce<Record<string, string>>((accumulator, item) => {
    const key = item.key.trim();
    const value = item.value.trim();

    if (!key || !value) {
      return accumulator;
    }

    accumulator[key] = value;
    return accumulator;
  }, {});

  return {
    name: form.name.trim(),
    company: form.company.trim() || undefined,
    role: form.role.trim() || undefined,
    email: form.email.trim() || undefined,
    notes: form.notes.trim() || undefined,
    attributes: Object.keys(attributes).length > 0 ? attributes : undefined,
  };
}

function formatContactLabel(contact: Contact): string {
  return [contact.company, contact.role].filter(Boolean).join(' • ');
}

function encodeContactCursor(contact: Contact | undefined): string | undefined {
  if (!contact?._id || !contact?.createdAt) {
    return undefined;
  }

  const payload = JSON.stringify({
    createdAt: contact.createdAt,
    id: contact._id,
  });

  const bytes = new TextEncoder().encode(payload);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function formatContactTotal(
  count: number,
  localize: (key: string, values?: Record<string, string | number>) => string,
): { compact: string; full: string } {
  const compactFormatter = new Intl.NumberFormat(undefined, {
    notation: 'compact',
    maximumFractionDigits: 1,
  });

  return {
    compact: localize('com_ui_contact_count', { count: compactFormatter.format(count) }),
    full: localize('com_ui_contact_count', { count: count.toLocaleString() }),
  };
}

function ContactPill({ label, value }: { label: string; value: string }) {
  if (!value) {
    return null;
  }

  return (
    <div className="rounded-lg border border-border-light bg-surface-primary px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-text-tertiary">{label}</div>
      <div className="text-sm text-text-primary">{value}</div>
    </div>
  );
}

function AttributeEditor({
  attributes,
  onChange,
}: {
  attributes: AttributeRow[];
  onChange: (attributes: AttributeRow[]) => void;
}) {
  const localize = useLocalize();

  const updateRow = (index: number, field: keyof AttributeRow, value: string) => {
    onChange(
      attributes.map((row, rowIndex) => (rowIndex === index ? { ...row, [field]: value } : row)),
    );
  };

  const addRow = () => {
    onChange([...attributes, { key: '', value: '' }]);
  };

  const removeRow = (index: number) => {
    const nextAttributes = attributes.filter((_, rowIndex) => rowIndex !== index);
    onChange(nextAttributes.length > 0 ? nextAttributes : [{ key: '', value: '' }]);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <Label className="text-sm font-medium text-text-primary">
          {localize('com_ui_contact_attributes')}
        </Label>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={addRow}
          className="w-full sm:w-auto"
        >
          {localize('com_ui_contact_add_attribute')}
        </Button>
      </div>
      <div className="space-y-3">
        {attributes.map((attribute, index) => (
          <div
            key={`${index}-${attribute.key}`}
            className="grid gap-2 rounded-xl border border-border-light p-3 sm:grid-cols-[1fr,1fr,auto]"
          >
            <div className="space-y-1">
              <Label
                htmlFor={`attribute-key-${index}`}
                className="text-xs font-medium text-text-secondary"
              >
                {localize('com_ui_contact_attribute_key')}
              </Label>
              <Input
                id={`attribute-key-${index}`}
                value={attribute.key}
                onChange={(event) => updateRow(index, 'key', event.target.value)}
                placeholder={localize('com_ui_contact_attribute_key')}
              />
            </div>
            <div className="space-y-1">
              <Label
                htmlFor={`attribute-value-${index}`}
                className="text-xs font-medium text-text-secondary"
              >
                {localize('com_ui_contact_attribute_value')}
              </Label>
              <Input
                id={`attribute-value-${index}`}
                value={attribute.value}
                onChange={(event) => updateRow(index, 'value', event.target.value)}
                placeholder={localize('com_ui_contact_attribute_value')}
              />
            </div>
            <div className="flex items-end">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => removeRow(index)}
                aria-label={localize('com_ui_delete')}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ContactEditorDialog({
  open,
  onOpenChange,
  contact,
  triggerRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contact?: Contact | null;
  triggerRef?: React.RefObject<HTMLButtonElement>;
}) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const [form, setForm] = useState<ContactFormState>(EMPTY_FORM_STATE);

  const createMutation = useCreateContactMutation();
  const updateMutation = useUpdateContactMutation();

  useEffect(() => {
    setForm(contactToFormState(contact));
  }, [contact, open]);

  useEffect(() => {
    if (!open) {
      triggerRef?.current?.focus();
    }
  }, [open, triggerRef]);

  const isEditing = contact != null;
  const isLoading = createMutation.isLoading || updateMutation.isLoading;

  const handleSubmit = () => {
    const payload = toContactPayload(form);

    if (!payload.name) {
      showToast({ message: localize('com_ui_field_required'), status: 'error' });
      return;
    }

    if (isEditing && contact) {
      updateMutation.mutate(
        { id: contact._id, payload },
        {
          onSuccess: () => {
            showToast({
              message: localize('com_ui_saved'),
              status: 'success',
            });
            onOpenChange(false);
            setForm(EMPTY_FORM_STATE);
          },
          onError: () => {
            showToast({ message: localize('com_ui_error'), status: 'error' });
          },
        },
      );
      return;
    }

    createMutation.mutate(payload, {
      onSuccess: () => {
        showToast({
          message: localize('com_ui_created'),
          status: 'success',
        });
        onOpenChange(false);
        setForm(EMPTY_FORM_STATE);
      },
      onError: () => {
        showToast({ message: localize('com_ui_error'), status: 'error' });
      },
    });
  };

  return (
    <OGDialog open={open} onOpenChange={onOpenChange} triggerRef={triggerRef}>
      <OGDialogTemplate
        title={isEditing ? localize('com_ui_edit_contact') : localize('com_ui_new_contact')}
        className="w-[calc(100vw-1rem)] max-w-none bg-background text-text-primary sm:w-11/12 sm:max-w-3xl"
        main={
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="contact-name" className="text-sm font-medium text-text-primary">
                  {localize('com_ui_contact_name')}
                </Label>
                <Input
                  id="contact-name"
                  value={form.name}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, name: event.target.value }))
                  }
                  placeholder={localize('com_ui_contact_name')}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="contact-company" className="text-sm font-medium text-text-primary">
                  {localize('com_ui_contact_company')}
                </Label>
                <Input
                  id="contact-company"
                  value={form.company}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, company: event.target.value }))
                  }
                  placeholder={localize('com_ui_contact_company')}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="contact-role" className="text-sm font-medium text-text-primary">
                  {localize('com_ui_contact_role')}
                </Label>
                <Input
                  id="contact-role"
                  value={form.role}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, role: event.target.value }))
                  }
                  placeholder={localize('com_ui_contact_role')}
                />
              </div>
              <div className="space-y-2 sm:col-span-2">
                <Label htmlFor="contact-email" className="text-sm font-medium text-text-primary">
                  {localize('com_ui_contact_email')}
                </Label>
                <Input
                  id="contact-email"
                  type="email"
                  value={form.email}
                  onChange={(event) =>
                    setForm((current) => ({ ...current, email: event.target.value }))
                  }
                  placeholder={localize('com_ui_contact_email')}
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="contact-notes" className="text-sm font-medium text-text-primary">
                {localize('com_ui_contact_notes')}
              </Label>
              <TextareaAutosize
                id="contact-notes"
                value={form.notes}
                onChange={(event) =>
                  setForm((current) => ({ ...current, notes: event.target.value }))
                }
                placeholder={localize('com_ui_contact_notes')}
                className="min-h-[120px] w-full rounded-lg border border-border-light bg-transparent px-3 py-2 text-sm text-text-primary placeholder:text-text-tertiary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-border-heavy"
              />
            </div>
            <AttributeEditor
              attributes={form.attributes}
              onChange={(attributes) => setForm((current) => ({ ...current, attributes }))}
            />
          </div>
        }
        buttons={
          <Button type="button" variant="submit" onClick={handleSubmit} disabled={isLoading}>
            {isLoading ? <Spinner className="size-4" /> : localize('com_ui_save')}
          </Button>
        }
      />
    </OGDialog>
  );
}

function ContactImportDialog({
  open,
  onOpenChange,
  triggerRef,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  triggerRef?: React.RefObject<HTMLButtonElement>;
}) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const [file, setFile] = useState<File | null>(null);
  const queryClient = useQueryClient();
  const [jobId, setJobId] = useState<string | null>(null);
  const handledJobIdRef = useRef<string | null>(null);
  const importMutation = useImportContactsMutation();
  const { data: importProgress } = useGetContactImportProgressQuery(jobId ?? '', {
    enabled: !!jobId,
    refetchInterval: (data) => (data?.status === 'processing' ? 1000 : false),
  });

  const isImportProcessing =
    importMutation.isLoading ||
    importProgress?.status === 'processing' ||
    (jobId != null && importProgress == null);

  const progressPercent =
    importProgress?.parsedRows != null && importProgress.parsedRows > 0
      ? Math.min(100, Math.round((importProgress.processedRows / importProgress.parsedRows) * 100))
      : 0;

  useEffect(() => {
    if (!open) {
      setFile(null);
      setJobId(null);
      handledJobIdRef.current = null;
      triggerRef?.current?.focus();
    }
  }, [open, triggerRef]);

  useEffect(() => {
    if (!importProgress || !jobId) {
      return;
    }

    if (handledJobIdRef.current === jobId) {
      return;
    }

    if (importProgress.status === 'completed') {
      handledJobIdRef.current = jobId;
      queryClient.invalidateQueries([QueryKeys.contacts]);
      showToast({
        message: `${importProgress.inserted.toLocaleString()} ${localize('com_ui_contact_import_success')}`,
        status: 'success',
      });
      setJobId(null);
      setFile(null);
    }

    if (importProgress.status === 'failed') {
      handledJobIdRef.current = jobId;
      showToast({ message: localize('com_ui_contact_import_failed'), status: 'error' });
      setJobId(null);
    }
  }, [importProgress, jobId, localize, queryClient, showToast]);

  const handleImport = () => {
    if (isImportProcessing) {
      return;
    }

    if (!file) {
      showToast({ message: localize('com_ui_contact_choose_csv'), status: 'error' });
      return;
    }

    const formData = new FormData();
    formData.append('file', file);

    importMutation.mutate(formData, {
      onSuccess: (response) => {
        handledJobIdRef.current = null;
        setJobId(response.jobId);
      },
      onError: () => {
        showToast({ message: localize('com_ui_contact_import_failed'), status: 'error' });
      },
    });
  };

  return (
    <OGDialog open={open} onOpenChange={onOpenChange} triggerRef={triggerRef}>
      <OGDialogTemplate
        title={localize('com_ui_import_csv')}
        className="w-[calc(100vw-1rem)] max-w-none bg-background text-text-primary sm:w-11/12 sm:max-w-xl"
        main={
          <div className="space-y-4">
            <div className="rounded-xl border border-dashed border-border-light bg-surface-primary px-4 py-6 text-center">
              <div className="text-sm font-medium text-text-primary">
                {localize('com_ui_contact_drop_csv')}
              </div>
              <div className="mt-2 text-xs text-text-secondary">
                {isImportProcessing
                  ? localize('com_ui_contact_importing')
                  : localize('com_ui_contact_import_hint')}
              </div>
            </div>
            <div className="space-y-2">
              <Label
                htmlFor="contact-import-file"
                className="text-sm font-medium text-text-primary"
              >
                {localize('com_ui_contact_choose_csv')}
              </Label>
              <Input
                id="contact-import-file"
                type="file"
                accept=".csv,text/csv"
                disabled={isImportProcessing}
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
            </div>

            {importProgress ? (
              <div className="space-y-3 rounded-xl border border-border-light bg-surface-primary p-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-text-secondary">
                    {localize('com_ui_contact_import_progress')}
                  </span>
                  <span className="font-medium text-text-primary">
                    {importProgress.processedRows.toLocaleString()} /{' '}
                    {importProgress.parsedRows.toLocaleString()}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-surface-active-alt">
                  <div
                    className="h-full bg-text-primary transition-all duration-300"
                    style={{ width: `${progressPercent}%` }}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                  <div className="rounded-md border border-border-light p-2">
                    <div className="text-text-secondary">{localize('com_ui_contact_parsed')}</div>
                    <div className="font-semibold text-text-primary">
                      {importProgress.parsedRows.toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-md border border-border-light p-2">
                    <div className="text-text-secondary">{localize('com_ui_contact_inserted')}</div>
                    <div className="font-semibold text-text-primary">
                      {importProgress.inserted.toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-md border border-border-light p-2">
                    <div className="text-text-secondary">{localize('com_ui_contact_failed')}</div>
                    <div className="font-semibold text-text-primary">
                      {importProgress.failed.toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-md border border-border-light p-2">
                    <div className="text-text-secondary">
                      {localize('com_ui_contact_rows_per_second')}
                    </div>
                    <div className="font-semibold text-text-primary">
                      {importProgress.rowsPerSecond.toLocaleString()}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        }
        buttons={
          <Button
            type="button"
            variant="submit"
            onClick={handleImport}
            disabled={isImportProcessing || !file}
          >
            {isImportProcessing ? <Spinner className="size-4" /> : localize('com_ui_import_csv')}
          </Button>
        }
      />
    </OGDialog>
  );
}

function ContactDetailsDialog({
  contact,
  open,
  onOpenChange,
  onEdit,
  onDelete,
  triggerRef,
}: {
  contact: Contact | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
  triggerRef?: React.RefObject<HTMLButtonElement>;
}) {
  const localize = useLocalize();

  return (
    <OGDialog open={open} onOpenChange={onOpenChange} triggerRef={triggerRef}>
      <OGDialogTemplate
        title={localize('com_ui_contact_details')}
        className="w-[calc(100vw-1rem)] max-w-none bg-background text-text-primary sm:w-11/12 sm:max-w-2xl"
        main={
          contact ? (
            <div className="space-y-4">
              <div>
                <div className="text-2xl font-semibold text-text-primary">{contact.name}</div>
                <div className="mt-1 text-sm text-text-secondary">
                  {formatContactLabel(contact)}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <ContactPill label={localize('com_ui_contact_company')} value={contact.company} />
                <ContactPill label={localize('com_ui_contact_role')} value={contact.role} />
                <ContactPill label={localize('com_ui_contact_email')} value={contact.email} />
              </div>
              {contact.notes ? (
                <div className="space-y-2">
                  <Label className="text-sm font-medium text-text-primary">
                    {localize('com_ui_contact_notes')}
                  </Label>
                  <div className="whitespace-pre-wrap rounded-xl border border-border-light bg-surface-primary px-4 py-3 text-sm text-text-primary">
                    {contact.notes}
                  </div>
                </div>
              ) : null}
              {Object.keys(contact.attributes ?? {}).length > 0 ? (
                <div className="space-y-2">
                  <Label className="text-sm font-medium text-text-primary">
                    {localize('com_ui_contact_attributes')}
                  </Label>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {Object.entries(contact.attributes).map(([key, value]) => (
                      <div
                        key={key}
                        className="rounded-lg border border-border-light bg-surface-primary px-3 py-2"
                      >
                        <div className="text-[11px] uppercase tracking-wide text-text-tertiary">
                          {key}
                        </div>
                        <div className="text-sm text-text-primary">{value}</div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ) : null
        }
        buttons={
          <div className="flex w-full flex-col gap-2 sm:flex-row">
            <Button
              type="button"
              variant="outline"
              onClick={onDelete}
              disabled={!contact}
              className="w-full sm:w-auto"
            >
              <Trash2 className="mr-2 h-4 w-4" />
              {localize('com_ui_contact_delete')}
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={onEdit}
              disabled={!contact}
              className="w-full sm:w-auto"
            >
              <PencilLine className="mr-2 h-4 w-4" />
              {localize('com_ui_edit_contact')}
            </Button>
          </div>
        }
      />
    </OGDialog>
  );
}

function ContactCard({
  contact,
  onSelect,
  onDelete,
  onAddToChat,
  onToggleChecked,
  isChecked,
  isSelected,
  isDeleting,
}: {
  contact: Contact;
  onSelect: () => void;
  onDelete: (contact: Contact) => void;
  onAddToChat: (contact: Contact) => void;
  onToggleChecked: (checked: boolean) => void;
  isChecked: boolean;
  isSelected: boolean;
  isDeleting: boolean;
}) {
  const localize = useLocalize();
  const contactInitials = contact.name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
  const attributesCount = Object.keys(contact.attributes ?? {}).length;

  const handleDeleteClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onDelete(contact);
  };

  const handleAddToChatClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onAddToChat(contact);
  };

  return (
    <div
      className={cn(
        'shadow-xs group w-full rounded-2xl border p-4 transition-all duration-200',
        isSelected
          ? 'border-border-heavy bg-surface-active-alt shadow-sm'
          : 'border-border-light bg-surface-primary hover:border-border-heavy hover:bg-surface-hover hover:shadow-sm',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <input
            type="checkbox"
            checked={isChecked}
            aria-label={localize('com_ui_select')}
            onChange={(event) => onToggleChecked(event.target.checked)}
            onClick={(event) => event.stopPropagation()}
            className="mt-1 h-4 w-4 rounded border-border-light"
          />
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border-light bg-surface-active-alt text-xs font-semibold text-text-primary">
            {contactInitials || 'C'}
          </div>
          <button type="button" onClick={onSelect} className="min-w-0 flex-1 text-left">
            <div className="truncate text-base font-semibold text-text-primary">{contact.name}</div>
            {formatContactLabel(contact) ? (
              <div className="mt-0.5 truncate text-sm text-text-secondary transition-colors group-hover:text-text-primary">
                {formatContactLabel(contact)}
              </div>
            ) : null}

            {contact.email ? (
              <div className="mt-1 inline-flex max-w-full items-center gap-1.5 text-xs text-text-tertiary transition-colors group-hover:text-text-secondary">
                <Mail className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{contact.email}</span>
              </div>
            ) : null}

            {(contact.company || contact.role || attributesCount > 0) && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {contact.company ? (
                  <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-border-light bg-surface-primary px-2.5 py-1 text-[11px] font-medium text-text-secondary transition-colors group-hover:border-border-heavy group-hover:bg-surface-active-alt group-hover:text-text-primary">
                    <Building2 className="h-3 w-3 shrink-0" />
                    <span className="truncate">{contact.company}</span>
                  </span>
                ) : null}
                {contact.role ? (
                  <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-border-light bg-surface-primary px-2.5 py-1 text-[11px] font-medium text-text-secondary transition-colors group-hover:border-border-heavy group-hover:bg-surface-active-alt group-hover:text-text-primary">
                    <Briefcase className="h-3 w-3 shrink-0" />
                    <span className="truncate">{contact.role}</span>
                  </span>
                ) : null}
                {attributesCount > 0 ? (
                  <span className="inline-flex items-center rounded-full border border-border-light bg-surface-primary px-2.5 py-1 text-[11px] font-medium text-text-secondary transition-colors group-hover:border-border-heavy group-hover:bg-surface-active-alt group-hover:text-text-primary">
                    {attributesCount.toLocaleString()} {localize('com_ui_contact_attributes')}
                  </span>
                ) : null}
              </div>
            )}

            {contact.notes ? (
              <div className="mt-2 line-clamp-2 text-sm text-text-secondary transition-colors group-hover:text-text-primary">
                {contact.notes}
              </div>
            ) : null}
          </button>
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-text-secondary transition-colors hover:text-text-primary"
            aria-label={localize('com_ui_add_contact_to_chat')}
            onClick={handleAddToChatClick}
          >
            <MessageCirclePlus className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-text-secondary transition-colors hover:text-text-primary"
            aria-label={localize('com_ui_contact_delete')}
            onClick={handleDeleteClick}
            disabled={isDeleting}
          >
            {isDeleting ? <Spinner className="size-4" /> : <Trash2 className="h-4 w-4" />}
          </Button>
        </div>
      </div>
    </div>
  );
}

export default function ContactsPanel() {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [cursor, setCursor] = useState<string | undefined>(undefined);
  const [cursorHistory, setCursorHistory] = useState<string[]>([]);
  const [knownTotalContacts, setKnownTotalContacts] = useState(0);
  const [knownTotalPages, setKnownTotalPages] = useState(1);
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [deletingContactId, setDeletingContactId] = useState<string | null>(null);
  const [selectedContactIds, setSelectedContactIds] = useState<Set<string>>(new Set());
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [isDeletingAll, setIsDeletingAll] = useState(false);
  const [deleteAllJobId, setDeleteAllJobId] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmType, setConfirmType] = useState<'single' | 'selected' | 'all' | null>(null);
  const [pendingDeleteContact, setPendingDeleteContact] = useState<Contact | null>(null);
  const [chatContactPills, setChatContactPills] = useRecoilState(store.chatContactPills);
  const deleteMutation = useDeleteContactMutation();
  const deleteAllMutation = useDeleteAllContactsMutation();
  const bulkDeleteMutation = useBulkDeleteContactsMutation();
  const { data: deleteAllProgress } = useGetContactDeleteAllProgressQuery(deleteAllJobId ?? '', {
    enabled: !!deleteAllJobId,
    refetchInterval: 1000,
  });

  const pageSize = 12;
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => window.clearTimeout(timeout);
  }, [search]);

  useEffect(() => {
    setPage(1);
    setCursor(undefined);
    setCursorHistory([]);
    setKnownTotalContacts(0);
    setKnownTotalPages(1);
  }, [debouncedSearch]);

  const { data, isLoading, isFetching } = useGetContactsQuery({
    page,
    limit: pageSize,
    search: debouncedSearch,
    cursor,
  });

  const contacts = data?.contacts ?? [];
  const pagination = data?.pagination;

  useEffect(() => {
    if (!pagination) {
      return;
    }

    setKnownTotalContacts(Number(pagination.total ?? 0));
    setKnownTotalPages(Math.max(1, Number(pagination.pages ?? 1)));
  }, [pagination]);

  const totalContacts = Number(pagination?.total ?? knownTotalContacts);
  const totalLabel = useMemo(
    () => formatContactTotal(totalContacts, localize),
    [localize, totalContacts],
  );
  const totalPages = Math.max(1, Number(pagination?.pages ?? knownTotalPages));
  const currentPage = page;

  const derivedNextCursor = useMemo(() => {
    if (data?.nextCursor) {
      return data.nextCursor;
    }

    if (page !== 1 || contacts.length === 0) {
      return null;
    }

    return encodeContactCursor(contacts[contacts.length - 1]) ?? null;
  }, [contacts, data?.nextCursor, page]);

  const hasPreviousPage = cursorHistory.length > 0;
  const hasNextPage = typeof data?.hasNextPage === 'boolean' ? data.hasNextPage : page < totalPages;

  const goToNextPage = () => {
    if (!derivedNextCursor || isLoading) {
      return;
    }

    setCursorHistory((current) => [...current, cursor ?? '']);
    setCursor(derivedNextCursor);
    setPage((current) => current + 1);
  };

  const goToPreviousPage = () => {
    if (cursorHistory.length === 0 || isLoading) {
      return;
    }

    setCursorHistory((current) => {
      if (current.length === 0) {
        return current;
      }

      const next = [...current];
      const previousCursor = next.pop() ?? '';
      setCursor(previousCursor || undefined);
      setPage((currentPageValue) => Math.max(1, currentPageValue - 1));
      return next;
    });
  };

  const addContactToChatContext = (contact: Contact) => {
    if (chatContactPills.some((item) => item._id === contact._id)) {
      showToast({ message: localize('com_ui_contact_already_added_to_chat'), status: 'warning' });
      return;
    }

    setChatContactPills((current) => [
      ...current,
      {
        _id: contact._id,
        name: contact.name,
        company: contact.company,
        role: contact.role,
        email: contact.email,
        notes: contact.notes,
        attributes: contact.attributes,
      },
    ]);
    showToast({ message: localize('com_ui_contact_added_to_chat'), status: 'success' });
  };

  const toggleContactSelection = (contactId: string, checked: boolean) => {
    setSelectedContactIds((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(contactId);
      } else {
        next.delete(contactId);
      }
      return next;
    });
  };

  const allVisibleSelected =
    contacts.length > 0 && contacts.every((c) => selectedContactIds.has(c._id));
  const selectedCount = selectedContactIds.size;

  const toggleSelectAll = () => {
    setSelectedContactIds((current) => {
      const next = new Set(current);

      if (allVisibleSelected) {
        contacts.forEach((contact) => {
          next.delete(contact._id);
        });

        return next;
      }

      contacts.forEach((contact) => {
        next.add(contact._id);
      });
      return next;
    });
  };

  const handleCreate = () => {
    setSelectedContact(null);
    setEditorOpen(true);
  };

  const handleSelect = (contact: Contact) => {
    setSelectedContact(contact);
    setDetailsOpen(true);
  };

  const handleEditSelected = () => {
    if (!selectedContact) {
      return;
    }

    setDetailsOpen(false);
    setEditorOpen(true);
  };

  const handleDeleteSelected = () => {
    if (!selectedContact) {
      return;
    }

    requestSingleDelete(selectedContact);
  };

  const executeSingleDelete = (contact: Contact) => {
    if (!contact?._id) {
      return;
    }

    deleteMutation.mutate(contact._id, {
      onMutate: () => {
        setDeletingContactId(contact._id);
      },
      onSuccess: () => {
        showToast({ message: localize('com_ui_contact_deleted'), status: 'success' });
        setSelectedContactIds((current) => {
          const next = new Set(current);
          next.delete(contact._id);
          return next;
        });
        if (selectedContact?._id === contact._id) {
          setDetailsOpen(false);
          setSelectedContact(null);
        }
      },
      onError: () => {
        showToast({ message: localize('com_ui_error'), status: 'error' });
      },
      onSettled: () => {
        setDeletingContactId(null);
      },
    });
  };

  const executeBulkDelete = async () => {
    const idsToDelete = Array.from(selectedContactIds);

    if (idsToDelete.length === 0 || isBulkDeleting) {
      return;
    }

    setIsBulkDeleting(true);

    try {
      const result = await bulkDeleteMutation.mutateAsync({ ids: idsToDelete });
      const deletedCount = result.deletedCount;
      const failedCount = result.failedCount;

      if (deletedCount > 0 && failedCount === 0) {
        showToast({
          message: localize('com_ui_contact_deleted_count', {
            count: deletedCount.toLocaleString(),
          }),
          status: 'success',
        });
      } else if (deletedCount > 0) {
        showToast({
          message: localize('com_ui_contact_delete_partial', {
            deleted: deletedCount.toLocaleString(),
            failed: failedCount.toLocaleString(),
          }),
          status: 'warning',
        });
      } else {
        showToast({ message: localize('com_ui_error'), status: 'error' });
      }

      if (selectedContact && idsToDelete.includes(selectedContact._id)) {
        setSelectedContact(null);
        setDetailsOpen(false);
      }

      setSelectedContactIds(new Set());
    } catch {
      showToast({ message: localize('com_ui_error'), status: 'error' });
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const executeDeleteAll = async () => {
    if (isDeletingAll) {
      return;
    }

    setIsDeletingAll(true);

    try {
      const result = await deleteAllMutation.mutateAsync(
        debouncedSearch ? { search: debouncedSearch } : undefined,
      );

      setDeleteAllJobId(result.jobId);

      if ((result.total ?? 0) === 0) {
        showToast({ message: localize('com_ui_no_contacts'), status: 'info' });
      }
    } catch {
      showToast({ message: localize('com_ui_error'), status: 'error' });
    } finally {
      setIsDeletingAll(false);
    }
  };

  const closeConfirmDialog = () => {
    setConfirmOpen(false);
    setConfirmType(null);
    setPendingDeleteContact(null);
  };

  const requestSingleDelete = (contact: Contact) => {
    setPendingDeleteContact(contact);
    setConfirmType('single');
    setConfirmOpen(true);
  };

  const requestBulkDelete = () => {
    if (selectedCount === 0 || isBulkDeleting) {
      return;
    }

    setConfirmType('selected');
    setConfirmOpen(true);
  };

  const requestDeleteAll = () => {
    if (isDeletingAll || deleteAllProgress?.status === 'processing' || totalContacts === 0) {
      return;
    }

    setConfirmType('all');
    setConfirmOpen(true);
  };

  const confirmDelete = async () => {
    const action = confirmType;
    const contact = pendingDeleteContact;
    closeConfirmDialog();

    if (action === 'single' && contact) {
      executeSingleDelete(contact);
      return;
    }

    if (action === 'selected') {
      await executeBulkDelete();
      return;
    }

    if (action === 'all') {
      await executeDeleteAll();
    }
  };

  let confirmDeleteMessage = '';
  if (confirmType === 'single') {
    confirmDeleteMessage = localize('com_ui_contact_delete_confirm');
  } else if (confirmType === 'selected') {
    confirmDeleteMessage = localize('com_ui_contact_delete_selected_confirm', {
      count: selectedCount.toLocaleString(),
    });
  } else if (confirmType === 'all') {
    confirmDeleteMessage = localize('com_ui_contact_delete_all_confirm', {
      filter: debouncedSearch ? ` (${debouncedSearch})` : '',
    });
  }

  const isConfirmLoading =
    (confirmType === 'single' && deleteMutation.isLoading) ||
    (confirmType === 'selected' && isBulkDeleting) ||
    (confirmType === 'all' && (isDeletingAll || deleteAllProgress?.status === 'processing'));

  useEffect(() => {
    if (!deleteAllProgress) {
      return;
    }

    if (deleteAllProgress.status === 'completed') {
      queryClient.invalidateQueries([QueryKeys.contacts]);
      queryClient.invalidateQueries([QueryKeys.contact]);
      showToast({
        message: localize('com_ui_contact_deleted_count', {
          count: deleteAllProgress.deletedCount.toLocaleString(),
        }),
        status: 'success',
      });
      setSelectedContact(null);
      setDetailsOpen(false);
      setSelectedContactIds(new Set());
      setDeleteAllJobId(null);
      return;
    }

    if (deleteAllProgress.status === 'failed') {
      showToast({ message: localize('com_ui_error'), status: 'error' });
      queryClient.invalidateQueries([QueryKeys.contacts]);
      setDeleteAllJobId(null);
    }
  }, [deleteAllProgress, localize, queryClient, showToast]);

  const selectedIndex = selectedContact
    ? contacts.findIndex((contact) => contact._id === selectedContact._id)
    : -1;

  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden px-3 pb-3 pt-2">
      <div className="bg-linear-to-br rounded-3xl border border-border-light from-surface-primary to-surface-primary-alt p-3 shadow-sm sm:p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <div className="text-lg font-semibold text-text-primary sm:text-xl">
              {localize('com_ui_contacts')}
            </div>
            <div className="mt-0.5 text-sm text-text-secondary sm:text-base">
              <span className="sm:hidden">{totalLabel.compact}</span>
              <span className="hidden sm:inline">{totalLabel.full}</span>
            </div>
          </div>
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setImportOpen(true)}
              className="w-full min-w-0 sm:w-auto"
            >
              <Upload className="mr-2 h-4 w-4" />
              {localize('com_ui_import_csv')}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleCreate}
              className="w-full min-w-0 sm:w-auto"
            >
              <Plus className="mr-2 h-4 w-4" />
              {localize('com_ui_new_contact')}
            </Button>
          </div>
        </div>
        <div className="mt-4 flex items-center gap-2 rounded-2xl border border-border-light bg-background px-3 py-2">
          <Search className="h-4 w-4 text-text-tertiary" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={localize('com_ui_search_contacts')}
            aria-label={localize('com_ui_search_contacts')}
            className="border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
          />
          {isFetching ? <Loader2 className="h-4 w-4 animate-spin text-text-tertiary" /> : null}
        </div>
      </div>

      <div className="flex flex-col gap-3 px-1 text-sm text-text-secondary">
        <div className="flex flex-wrap items-center gap-2">
          <span>
            {localize('com_ui_page')} {currentPage.toLocaleString()} {localize('com_ui_of')}{' '}
            {totalPages.toLocaleString()}
          </span>
          {selectedCount > 0 ? (
            <span className="rounded-full bg-surface-active-alt px-2 py-0.5 text-xs text-text-primary">
              {localize('com_ui_contact_selected_count', { count: selectedCount.toLocaleString() })}
            </span>
          ) : null}
        </div>
        <div className="space-y-2">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={requestDeleteAll}
              disabled={
                isDeletingAll || deleteAllProgress?.status === 'processing' || totalContacts === 0
              }
              className="w-full min-w-0"
            >
              {isDeletingAll || deleteAllProgress?.status === 'processing' ? (
                <Spinner className="mr-1 size-4" />
              ) : (
                <Trash2 className="mr-1 h-4 w-4" />
              )}
              <span className="truncate">{localize('com_ui_contact_delete_all')}</span>
            </Button>
            {contacts.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={toggleSelectAll}
                disabled={isLoading}
                className="w-full min-w-0"
              >
                <Check className="mr-1 h-4 w-4" />
                <span className="truncate">
                  {allVisibleSelected
                    ? localize('com_ui_deselect_all')
                    : localize('com_ui_select_all')}
                </span>
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={requestBulkDelete}
              disabled={selectedCount === 0 || isBulkDeleting}
              className="w-full min-w-0"
            >
              {isBulkDeleting ? (
                <Spinner className="mr-1 size-4" />
              ) : (
                <Trash2 className="mr-1 h-4 w-4" />
              )}
              <span className="truncate">{localize('com_ui_contact_delete_selected')}</span>
            </Button>
          </div>

          <div className="flex justify-end">
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={goToPreviousPage}
                disabled={!hasPreviousPage || isLoading}
                className="w-full min-w-0 sm:min-w-[110px]"
              >
                <ChevronLeft className="mr-1 h-4 w-4" />
                <span className="truncate">{localize('com_ui_prev')}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={goToNextPage}
                disabled={!hasNextPage || isLoading}
                className="w-full min-w-0 sm:min-w-[110px]"
              >
                <span className="truncate">{localize('com_ui_next')}</span>
                <ChevronRight className="ml-1 h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>
        {deleteAllProgress?.status === 'processing' ? (
          <div className="mt-3 rounded-2xl border border-border-light bg-background px-3 py-2">
            <div className="flex items-center justify-between text-xs text-text-secondary">
              <span>{localize('com_ui_contact_deleting_all')}</span>
              <span>
                {deleteAllProgress.processedCount.toLocaleString()} /{' '}
                {deleteAllProgress.total.toLocaleString()}
              </span>
            </div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-active-alt">
              <div
                className="h-full bg-text-primary transition-all duration-300"
                style={{ width: `${deleteAllProgress.percent}%` }}
              />
            </div>
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {contacts.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-3xl border border-dashed border-border-light bg-surface-primary px-4 py-10 text-center sm:px-6 sm:py-12">
            <div>
              <div className="text-base font-medium text-text-primary">
                {localize('com_ui_no_contacts')}
              </div>
              <div className="mt-2 text-sm text-text-secondary">
                {localize('com_ui_import_csv')}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {contacts.map((contact) => (
              <ContactCard
                key={contact._id}
                contact={contact}
                onSelect={() => handleSelect(contact)}
                onDelete={requestSingleDelete}
                onAddToChat={addContactToChatContext}
                onToggleChecked={(checked) => toggleContactSelection(contact._id, checked)}
                isChecked={selectedContactIds.has(contact._id)}
                isSelected={selectedIndex >= 0 && contacts[selectedIndex]?._id === contact._id}
                isDeleting={deleteMutation.isLoading && deletingContactId === contact._id}
              />
            ))}
          </div>
        )}
      </div>

      <ContactEditorDialog
        open={editorOpen}
        onOpenChange={setEditorOpen}
        contact={selectedContact}
      />
      <ContactImportDialog open={importOpen} onOpenChange={setImportOpen} />
      <ContactDetailsDialog
        contact={selectedContact}
        open={detailsOpen}
        onOpenChange={setDetailsOpen}
        onEdit={handleEditSelected}
        onDelete={handleDeleteSelected}
      />
      <OGDialog
        open={confirmOpen}
        onOpenChange={(open) => {
          if (!open) {
            closeConfirmDialog();
            return;
          }

          setConfirmOpen(true);
        }}
      >
        <OGDialogTemplate
          showCloseButton={false}
          title={localize('com_ui_confirm_action')}
          className="w-11/12 max-w-lg"
          main={<Label className="break-words text-sm font-medium">{confirmDeleteMessage}</Label>}
          selection={{
            selectHandler: confirmDelete,
            isLoading: isConfirmLoading,
            selectText: localize('com_ui_delete'),
            selectClasses:
              'bg-red-700 text-white transition-colors hover:bg-red-800 dark:bg-red-600 dark:hover:bg-red-700',
          }}
        />
      </OGDialog>
    </div>
  );
}
