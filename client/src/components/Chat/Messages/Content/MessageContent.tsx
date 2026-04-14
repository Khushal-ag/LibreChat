import { memo, Suspense, useMemo } from 'react';
import { useRecoilValue } from 'recoil';
import { DelayedRender } from '@librechat/client';
import type { TMessage } from 'librechat-data-provider';
import type { TMessageContentProps, TDisplayProps } from '~/common';
import Error from '~/components/Messages/Content/Error';
import { useMessageContext } from '~/Providers';
import MarkdownLite from './MarkdownLite';
import EditMessage from './EditMessage';
import Thinking from './Parts/Thinking';
import { useLocalize } from '~/hooks';
import Container from './Container';
import Markdown from './Markdown';
import { parseAttachedContactContext } from '~/utils/contactContext';
import { cn } from '~/utils';
import store from '~/store';

const ERROR_CONNECTION_TEXT = 'Error connecting to server, try refreshing the page.';
const DELAYED_ERROR_TIMEOUT = 5500;
const UNFINISHED_DELAY = 250;

type AttachedContactPreview = {
  name?: string;
  company?: string;
  role?: string;
  location?: string;
  email?: string;
};

const parseThinkingContent = (text: string) => {
  const thinkingMatch = text.match(/:::thinking([\s\S]*?):::/);
  return {
    thinkingContent: thinkingMatch ? thinkingMatch[1].trim() : '',
    regularContent: thinkingMatch ? text.replace(/:::thinking[\s\S]*?:::/, '').trim() : text,
  };
};

const LoadingFallback = () => (
  <div className="text-message mb-[0.625rem] flex min-h-[20px] flex-col items-start gap-3 overflow-visible">
    <div className="markdown prose dark:prose-invert light w-full break-words dark:text-gray-100">
      <div className="absolute">
        <p className="submitting relative">
          <span className="result-thinking" />
        </p>
      </div>
    </div>
  </div>
);

const ErrorBox = ({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) => (
  <div
    role="alert"
    aria-live="assertive"
    className={cn(
      'rounded-xl border border-red-500/20 bg-red-500/5 px-3 py-2 text-sm text-gray-600 dark:text-gray-200',
      className,
    )}
  >
    {children}
  </div>
);

const ConnectionError = ({ message }: { message?: TMessage }) => {
  const localize = useLocalize();

  return (
    <Suspense fallback={<LoadingFallback />}>
      <DelayedRender delay={DELAYED_ERROR_TIMEOUT}>
        <Container message={message}>
          <div className="mt-2 rounded-xl border border-red-500/20 bg-red-50/50 px-4 py-3 text-sm text-red-700 shadow-sm transition-all dark:bg-red-950/30 dark:text-red-100">
            {localize('com_ui_error_connection')}
          </div>
        </Container>
      </DelayedRender>
    </Suspense>
  );
};

export const ErrorMessage = ({
  text,
  message,
  className = '',
}: Pick<TDisplayProps, 'text' | 'className'> & { message?: TMessage }) => {
  if (text === ERROR_CONNECTION_TEXT) {
    return <ConnectionError message={message} />;
  }

  return (
    <Container message={message}>
      <ErrorBox className={className}>
        <Error text={text} />
      </ErrorBox>
    </Container>
  );
};

const DisplayMessage = ({ text, isCreatedByUser, message, showCursor }: TDisplayProps) => {
  const { isSubmitting = false, isLatestMessage = false } = useMessageContext();
  const localize = useLocalize();
  const enableUserMsgMarkdown = useRecoilValue(store.enableUserMsgMarkdown);
  const messageText = text;
  const attachedContacts: AttachedContactPreview[] =
    message?.isCreatedByUser && Array.isArray(message?.metadata?.attachedContacts)
      ? (message.metadata.attachedContacts as AttachedContactPreview[])
      : [];

  const showCursorState = useMemo(
    () => showCursor === true && isSubmitting,
    [showCursor, isSubmitting],
  );

  const content = useMemo(() => {
    if (!isCreatedByUser) {
      return <Markdown content={messageText} isLatestMessage={isLatestMessage} />;
    }
    if (enableUserMsgMarkdown) {
      return <MarkdownLite content={messageText} />;
    }
    return <>{messageText}</>;
  }, [isCreatedByUser, enableUserMsgMarkdown, messageText, isLatestMessage]);

  return (
    <Container message={message}>
      {isCreatedByUser && attachedContacts.length > 0 ? (
        <div className="mb-3 rounded-xl border border-border-light bg-surface-primary px-3 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-text-primary">
              {localize('com_ui_contact_context')}
            </div>
            <div className="rounded-full bg-surface-active-alt px-2 py-0.5 text-[11px] text-text-primary">
              {attachedContacts.length.toLocaleString()}
            </div>
          </div>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {attachedContacts.map((contact, index) => {
              const subtitle = [contact.company, contact.role].filter(Boolean).join(' • ');

              return (
                <div
                  key={`${contact.name}-${index}`}
                  className="rounded-lg border border-border-light bg-background px-3 py-2"
                >
                  <div className="truncate text-sm font-medium text-text-primary">
                    {contact.name || localize('com_ui_contact_details')}
                  </div>
                  {subtitle ? (
                    <div className="truncate text-xs text-text-secondary">{subtitle}</div>
                  ) : null}
                  <div className="mt-1 space-y-0.5 text-xs text-text-secondary">
                    {contact.location ? <div className="truncate">{contact.location}</div> : null}
                    {contact.email ? <div className="truncate">{contact.email}</div> : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
      <div
        className={cn(
          'markdown prose message-content dark:prose-invert light w-full break-words',
          isSubmitting && 'submitting',
          showCursorState && messageText.length > 0 && 'result-streaming',
          isCreatedByUser && !enableUserMsgMarkdown && 'whitespace-pre-wrap',
          isCreatedByUser ? 'dark:text-gray-20' : 'dark:text-gray-100',
        )}
      >
        {content}
      </div>
    </Container>
  );
};

export const UnfinishedMessage = ({ message }: { message: TMessage }) => (
  <ErrorMessage
    message={message}
    text="The response is incomplete; it's either still processing, was cancelled, or censored. Refresh or try a different prompt."
  />
);

const MessageContent = ({
  text,
  edit,
  error,
  unfinished,
  isSubmitting,
  isLast,
  ...props
}: TMessageContentProps) => {
  const { message } = props;
  const { messageId } = message;

  const parsedContactContext = useMemo(
    () => (props.isCreatedByUser ? parseAttachedContactContext(text) : null),
    [props.isCreatedByUser, text],
  );

  const displayText = parsedContactContext?.displayText ?? text;

  const { thinkingContent, regularContent } = useMemo(
    () => parseThinkingContent(displayText),
    [displayText],
  );
  const showRegularCursor = useMemo(() => isLast && isSubmitting, [isLast, isSubmitting]);

  const unfinishedMessage = useMemo(
    () =>
      !isSubmitting && unfinished ? (
        <Suspense>
          <DelayedRender delay={UNFINISHED_DELAY}>
            <UnfinishedMessage message={message} />
          </DelayedRender>
        </Suspense>
      ) : null,
    [isSubmitting, unfinished, message],
  );

  if (error) {
    return <ErrorMessage message={message} text={text} />;
  }

  if (edit) {
    return <EditMessage text={displayText} isSubmitting={isSubmitting} {...props} />;
  }

  return (
    <>
      {thinkingContent.length > 0 && (
        <Thinking key={`thinking-${messageId}`}>{thinkingContent}</Thinking>
      )}
      <DisplayMessage
        key={`display-${messageId}`}
        showCursor={showRegularCursor}
        text={regularContent}
        message={
          parsedContactContext && props.message?.isCreatedByUser
            ? {
                ...props.message,
                metadata: {
                  ...(props.message.metadata ?? {}),
                  attachedContacts: parsedContactContext.contacts,
                },
              }
            : props.message
        }
        isCreatedByUser={props.isCreatedByUser}
      />
      {unfinishedMessage}
    </>
  );
};

const MemoizedMessageContent = memo(MessageContent);
MemoizedMessageContent.displayName = 'MessageContent';

export default MemoizedMessageContent;
