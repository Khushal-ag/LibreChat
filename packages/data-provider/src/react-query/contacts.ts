import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  QueryObserverResult,
  UseMutationResult,
  UseQueryOptions,
} from '@tanstack/react-query';
import * as dataService from '../data-service';
import { QueryKeys } from '../keys';
import type * as q from '../types/queries';

export const useGetContactsQuery = (
  params: q.ContactListParams,
  config?: UseQueryOptions<q.ContactsListResponse>,
): QueryObserverResult<q.ContactsListResponse> => {
  const { page = 1, limit = 50, search = '', cursor } = params;

  return useQuery<q.ContactsListResponse>(
    [QueryKeys.contacts, page, limit, search, cursor],
    () => dataService.listContacts({ page, limit, search, cursor }),
    {
      keepPreviousData: true,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchOnMount: false,
      ...config,
    },
  );
};

export const useGetContactQuery = (
  id: string,
  config?: UseQueryOptions<q.Contact>,
): QueryObserverResult<q.Contact> => {
  return useQuery<q.Contact>([QueryKeys.contact, id], () => dataService.getContact(id), {
    enabled: !!id,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
    ...config,
  });
};

export const useCreateContactMutation = (): UseMutationResult<
  q.Contact,
  unknown,
  q.ContactUpsertInput,
  unknown
> => {
  const queryClient = useQueryClient();

  return useMutation((payload: q.ContactUpsertInput) => dataService.createContact(payload), {
    onSuccess: () => {
      queryClient.invalidateQueries([QueryKeys.contacts]);
    },
  });
};

export const useUpdateContactMutation = (): UseMutationResult<
  q.Contact,
  unknown,
  { id: string; payload: q.ContactUpsertInput },
  unknown
> => {
  const queryClient = useQueryClient();

  return useMutation(
    ({ id, payload }: { id: string; payload: q.ContactUpsertInput }) =>
      dataService.updateContact(id, payload),
    {
      onSuccess: (data) => {
        queryClient.invalidateQueries([QueryKeys.contacts]);
        queryClient.setQueryData([QueryKeys.contact, data._id], data);
      },
    },
  );
};

export const useDeleteContactMutation = (): UseMutationResult<
  { message: string },
  unknown,
  string,
  unknown
> => {
  const queryClient = useQueryClient();

  return useMutation((id: string) => dataService.deleteContact(id), {
    onSuccess: () => {
      queryClient.invalidateQueries([QueryKeys.contacts]);
      queryClient.invalidateQueries([QueryKeys.contact]);
    },
  });
};

export const useDeleteAllContactsMutation = (): UseMutationResult<
  q.ContactDeleteAllResponse,
  unknown,
  q.ContactDeleteAllParams | undefined,
  unknown
> => {
  const queryClient = useQueryClient();

  return useMutation((params?: q.ContactDeleteAllParams) => dataService.deleteAllContacts(params), {
    onSuccess: () => {
      queryClient.invalidateQueries([QueryKeys.contacts]);
      queryClient.invalidateQueries([QueryKeys.contact]);
    },
  });
};

export const useImportContactsMutation = (): UseMutationResult<
  q.ContactImportResponse,
  unknown,
  FormData,
  unknown
> => {
  const queryClient = useQueryClient();

  return useMutation((formData: FormData) => dataService.importContacts(formData), {
    onSuccess: () => {
      queryClient.invalidateQueries([QueryKeys.contacts]);
    },
  });
};

export const useSearchContactsQuery = (
  search: string,
  config?: UseQueryOptions<q.ContactSearchResponse>,
): QueryObserverResult<q.ContactSearchResponse> => {
  return useQuery<q.ContactSearchResponse>(
    [QueryKeys.contactSearch, search],
    () => dataService.searchContacts({ q: search }),
    {
      enabled: !!search,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchOnMount: false,
      ...config,
    },
  );
};

export const useGetContactDeleteAllProgressQuery = (
  jobId: string,
  config?: UseQueryOptions<q.ContactDeleteAllProgressResponse>,
): QueryObserverResult<q.ContactDeleteAllProgressResponse> => {
  return useQuery<q.ContactDeleteAllProgressResponse>(
    [QueryKeys.contactDeleteAllProgress, jobId],
    () => dataService.getDeleteAllContactsProgress(jobId),
    {
      enabled: !!jobId,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchOnMount: false,
      ...config,
    },
  );
};
