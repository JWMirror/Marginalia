'use client';

import React, { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { FiSend, FiX, FiTrash2, FiPlus, FiCode, FiSearch, FiGlobe, FiImage } from 'react-icons/fi';
import { BsPin, BsPinFill } from 'react-icons/bs';
import clsx from 'clsx';

import { useChatStore } from '@/store/chatStore';
import { useApiKeyStore } from '@/store/apiKeyStore';
import { useSidebarStore } from '@/store/sidebarStore';
import { useBookDataStore } from '@/store/bookDataStore';
import { useMultimodalStore } from '@/store/multimodalStore';

import { createReadingAgent, buildSystemPrompt, buildUserMessageWithContext, chatMessagesToAgentMessages, webSearchTool } from '@/services/pi/agent';
import {
  saveMessages,
  loadMessages,
  saveConversationIndex,
  loadConversationIndex,
  deleteConversation,
  type ChatMessage,
  type ConversationMeta,
} from '@/services/pi/chatPersistence';
import type { Agent } from '@mariozechner/pi-agent-core';
import type { AgentEvent } from '@mariozechner/pi-agent-core';
import type { ImageContent } from '@mariozechner/pi-ai';
import ModelSelector from './ModelSelector';
import InspectOverlay from './InspectOverlay';
import MarkdownContent from './MarkdownContent';

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 8);
}

function getAgentError(message: unknown): string | null {
  if (!message || typeof message !== 'object') return null;
  const candidate = message as { errorMessage?: unknown; stopReason?: unknown };
  if (typeof candidate.errorMessage === 'string' && candidate.errorMessage.trim()) {
    return candidate.errorMessage;
  }
  if (candidate.stopReason === 'error') return 'AI request failed without an error message.';
  return null;
}

function logAgentError(errorMessage: string): void {
  console.error('[Marginalia AI] agent_error', {
    error: errorMessage
      .replace(/Bearer\s+\S+/gi, 'Bearer <redacted>')
      .replace(/(?:access_token|refresh_token|authorization)[=:][^\s,;]+/gi, '$1=<redacted>')
      .replace(/sk-[A-Za-z0-9._-]+/g, '<redacted>')
      .slice(0, 300),
  });
}

function isCodexAuthError(errorMessage: string): boolean {
  return /401|oauth access token.*expired|access token.*expired/i.test(errorMessage);
}

const ChatPanel: React.FC = () => {
  const {
    isOpen, isPinned, panelWidth,
    pendingContext, currentChapter,
    bookTitle, bookAuthor, bookHash, currentChapterText,
    conversationId,
    provider, modelId, modelApi, webSearchEnabled,
    setOpen, setPinned, setPanelWidth, setPendingContext,
    setConversationId, setWebSearchEnabled,
  } = useChatStore();

  const isResizing = useRef(false);

  const handleResizeStart = (e: ReactPointerEvent) => {
    e.preventDefault();
    isResizing.current = true;
    const startX = e.clientX;
    const startWidth = panelWidth;

    const onMove = (ev: globalThis.PointerEvent) => {
      const delta = startX - ev.clientX;
      const newWidth = Math.max(280, Math.min(800, startWidth + delta));
      setPanelWidth(newWidth);
    };

    const onUp = () => {
      isResizing.current = false;
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
    };

    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
  };

  const { getKey, removeKey, loadExternalTokens } = useApiKeyStore();
  const { sideBarBookKey } = useSidebarStore();
  const bookData = useBookDataStore((state) =>
    sideBarBookKey ? state.booksData[sideBarBookKey.split('-')[0] || ''] : null,
  );
  const {
    isSelectingRegion,
    regionImages,
    regionError,
    setRegionSelectionActive,
    removeRegionImage,
    clearRegionImages,
  } = useMultimodalStore();
  const canSelectPdfRegion = bookData?.book?.format === 'PDF';
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversations, setConversations] = useState<ConversationMeta[]>([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingContent, setStreamingContent] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showInspect, setShowInspect] = useState(false);
  const [activeTool, setActiveTool] = useState<string | null>(null);
  const [previewImageIndex, setPreviewImageIndex] = useState<number | null>(null);

  const agentRef = useRef<Agent | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const currentBookHash = useRef<string>('');

  // Load external credentials on mount so the model selector can show the
  // available providers. Credentials are reloaded before every request too.
  useEffect(() => {
    loadExternalTokens();
  }, [loadExternalTokens]);

  // Set book hash from sidebar book key
  useEffect(() => {
    if (sideBarBookKey) {
      const hash = sideBarBookKey.split('-')[0] || '';
      if (hash && hash !== currentBookHash.current) {
        currentBookHash.current = hash;
        useChatStore.getState().setBookHash(hash);
        // Load conversations for this book
        loadConversationIndex(hash).then((convos) => {
          setConversations(convos);
          if (convos.length > 0) {
            // Resume latest conversation
            const latest = convos.sort((a, b) => b.lastMessageAt - a.lastMessageAt)[0]!;
            setConversationId(latest.id);
            loadMessages(hash, latest.id).then((loaded) => {
              setMessages(loaded);
              if (loaded.length > 0) {
                const agent = getOrCreateAgent();
                agent.replaceMessages(chatMessagesToAgentMessages(loaded, provider, modelId));
              }
            });
          } else {
            // Start fresh
            const newId = generateId();
            setConversationId(newId);
            setMessages([]);
          }
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sideBarBookKey, setConversationId]);

  // Auto-scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, streamingContent]);

  // Focus input when panel opens
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 100);
    }
  }, [isOpen]);

  // Save messages after each update (debounced)
  const saveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (messages.length === 0 || !bookHash || !conversationId) return;
    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
    saveTimeoutRef.current = setTimeout(() => {
      saveMessages(bookHash, conversationId, messages).catch(() => {});
      // Update conversation index
      const name = messages[0]?.content.substring(0, 50) || 'New conversation';
      const meta: ConversationMeta = {
        id: conversationId,
        name,
        createdAt: messages[0]?.timestamp || Date.now(),
        lastMessageAt: messages[messages.length - 1]?.timestamp || Date.now(),
        messageCount: messages.length,
      };
      const updated = conversations.filter((c) => c.id !== conversationId);
      updated.push(meta);
      setConversations(updated);
      saveConversationIndex(bookHash, updated).catch(() => {});
    }, 500);
    return () => { if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages, bookHash, conversationId]);

  // Create/recreate agent when provider/model changes
  const getOrCreateAgent = useCallback(() => {
    if (
      !agentRef.current ||
      agentRef.current.state?.model?.id !== modelId ||
      agentRef.current.state?.model?.provider !== provider
    ) {
      agentRef.current = createReadingAgent({
        provider,
        modelId,
        modelApi,
        getApiKey: async (p: string) => {
          if (p === 'openai-codex') await loadExternalTokens();
          return getKey(p);
        },
      });
    }
    return agentRef.current;
  }, [provider, modelApi, modelId, getKey, loadExternalTokens]);

  const handleSend = async () => {
    const text = input.trim();
    if (!text && !pendingContext && regionImages.length === 0) return;
    if (isStreaming) return;

    // Snapshot the ordered attachment list so later UI actions cannot change
    // the request currently being sent.
    const imagesForRequest = regionImages.map((image) => ({ ...image }));
    const messagesBeforeSend = messages;

    const authResult = await loadExternalTokens();
    const apiKey = getKey(provider);
    if (!apiKey) {
      if (provider === 'openai-codex' && authResult.codex === 'expired') {
        setError('Codex OAuth access token has expired. Run `codex login`, then send the message again.');
        return;
      }
      setError(`No auth token found for ${provider}. Make sure Claude Code or Codex CLI is logged in.`);
      return;
    }

    const agent = getOrCreateAgent();

    if (imagesForRequest.length > 0) {
      const inputModalities = agent.state.model.input;
      if (!Array.isArray(inputModalities) || !inputModalities.includes('image')) {
        setError('当前模型不支持图片输入，请切换到支持视觉理解的模型后重试。');
        return;
      }
    }

    agent.setSystemPrompt(buildSystemPrompt({
      bookTitle,
      bookAuthor,
      chapterTitle: currentChapter,
      chapterText: currentChapterText,
      webSearchEnabled,
    }));
    agent.setTools(webSearchEnabled ? [webSearchTool] : []);

    const promptText = text || (imagesForRequest.length > 0 ? 'What is shown in these regions?' : 'What does this mean?');

    // Build full context message for the AI (includes surrounding text, chapter refs)
    const aiContent = buildUserMessageWithContext(
      promptText,
      pendingContext ? {
        selectedText: pendingContext.selectedText,
        surroundingText: pendingContext.surroundingText,
        chapterTitle: pendingContext.chapterTitle,
      } : null,
    );

    // Store user message with selection metadata for nice UI rendering
    const userMsg: ChatMessage = {
      role: 'user',
      content: promptText,
      timestamp: Date.now(),
      ...(imagesForRequest.length > 0 ? { images: imagesForRequest } : {}),
      ...(pendingContext ? {
        selection: {
          text: pendingContext.selectedText,
          chapter: pendingContext.chapterTitle,
        },
      } : {}),
    };
    setMessages((prev) => [...prev, userMsg]);
    // Disable additional region captures while the request is in flight, but
    // keep pending images/context until the request succeeds.
    setRegionSelectionActive(false);
    setIsStreaming(true);
    setStreamingContent('');
    setError(null);

    let accumulatedText = '';
    let requestSucceeded = false;
    let requestAborted = false;

    const unsubscribe = agent.subscribe((event: AgentEvent) => {
      if (event.type === 'message_update') {
        const ame = event.assistantMessageEvent;
        if (ame.type === 'text_delta') {
          const delta = (ame as { type: 'text_delta'; delta: string }).delta;
          accumulatedText += delta;
          setStreamingContent(accumulatedText);
        }
      }
      if (event.type === 'message_end') {
        const msg = event.message;
        if (msg.role === 'assistant') {
          const agentError = getAgentError(msg);
          if (agentError) {
            logAgentError(agentError);
            if (provider === 'openai-codex' && isCodexAuthError(agentError)) {
              removeKey('openai-codex');
            }
            setError(agentError);
            setIsStreaming(false);
            setStreamingContent('');
            accumulatedText = '';
            return;
          }
          let textContent = accumulatedText;
          if (!textContent) {
            textContent = msg.content
              .filter((c): c is { type: 'text'; text: string } => c.type === 'text')
              .map((c) => c.text)
              .join('');
          }
          // Skip tool-call-only messages (no text) — the real response comes after tool execution
          if (!textContent) {
            accumulatedText = '';
            return;
          }
          setMessages((prev) => [...prev, {
            role: 'assistant',
            content: textContent,
            timestamp: Date.now(),
          }]);
          setStreamingContent('');
          setIsStreaming(false);
        }
      }
      if (event.type === 'tool_execution_start') {
        setActiveTool(event.toolName);
      }
      if (event.type === 'tool_execution_end') {
        setActiveTool(null);
      }
      if (event.type === 'agent_end') {
        requestAborted = event.messages.some(
          (message) => message.role === 'assistant' && message.stopReason === 'aborted',
        );
        const agentError = event.messages
          .map((message) => getAgentError(message))
          .find((message): message is string => Boolean(message));
        if (agentError) {
          logAgentError(agentError);
          if (provider === 'openai-codex' && isCodexAuthError(agentError)) {
            removeKey('openai-codex');
          }
          setError(agentError);
        }
        setStreamingContent('');
        setIsStreaming(false);
        setActiveTool(null);
      }
    });

    try {
      const images: ImageContent[] = imagesForRequest.map((image) => ({
        type: 'image',
        data: image.data,
        mimeType: image.mimeType,
      }));
      await agent.prompt(aiContent, images.length > 0 ? images : undefined);
      const agentError = agent.state.error;
      if (agentError || requestAborted) {
        const failureMessage = agentError || 'AI request was stopped.';
        logAgentError(failureMessage);
        if (provider === 'openai-codex' && isCodexAuthError(failureMessage)) {
          removeKey('openai-codex');
        }
        setError(failureMessage);
        setIsStreaming(false);
        setStreamingContent('');
      } else {
        requestSucceeded = true;
      }
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : 'Unknown error';
      logAgentError(errMsg);
      if (provider === 'openai-codex' && isCodexAuthError(errMsg)) {
        removeKey('openai-codex');
      }
      setError(errMsg);
      setIsStreaming(false);
      setStreamingContent('');
    } finally {
      unsubscribe();
      if (requestSucceeded) {
        setInput('');
        if (inputRef.current) inputRef.current.style.height = 'auto';
        setPendingContext(null);
        clearRegionImages();
        setPreviewImageIndex(null);
      } else {
        // Do not leave a failed request in the visible/persisted history. The
        // pending text and images stay available for a retry.
        setMessages(messagesBeforeSend);
        agent.replaceMessages(chatMessagesToAgentMessages(messagesBeforeSend, provider, modelId));
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
    if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const handleNewConversation = () => {
    const newId = generateId();
    setConversationId(newId);
    setMessages([]);
    setStreamingContent('');
    setError(null);
    clearRegionImages();
    setPreviewImageIndex(null);
    setRegionSelectionActive(false);
    if (agentRef.current) {
      agentRef.current.replaceMessages([]);
    }
  };

  const handleDeleteConversation = async () => {
    // Delete from disk
    if (bookHash && conversationId) {
      await deleteConversation(bookHash, conversationId);
      const updated = conversations.filter((c) => c.id !== conversationId);
      setConversations(updated);
      await saveConversationIndex(bookHash, updated).catch(() => {});
    }
    // Start fresh
    const newId = generateId();
    setConversationId(newId);
    setMessages([]);
    setStreamingContent('');
    setError(null);
    clearRegionImages();
    setPreviewImageIndex(null);
    setRegionSelectionActive(false);
    if (agentRef.current) {
      agentRef.current.replaceMessages([]);
    }
  };

  const handleAbort = () => {
    agentRef.current?.abort();
    setIsStreaming(false);
  };

  const handleSwitchConversation = async (id: string) => {
    if (id === conversationId) return;
    setConversationId(id);
    const loaded = await loadMessages(bookHash, id);
    setMessages(loaded);
    setStreamingContent('');
    setError(null);
    const agent = getOrCreateAgent();
    agent.replaceMessages(loaded.length > 0 ? chatMessagesToAgentMessages(loaded, provider, modelId) : []);
  };

  if (!isOpen) return null;

  return (
    <div
      className={clsx(
        'chat-panel flex shrink-0 flex-col border-l border-base-300 bg-base-100',
        isPinned ? 'relative' : 'fixed right-0 top-0 bottom-0 z-[45] shadow-xl',
      )}
      style={{ width: panelWidth, minWidth: 280, maxWidth: 800 }}
    >
      {/* Resize handle */}
      <div
        className='absolute left-0 top-0 bottom-0 w-1 cursor-col-resize hover:bg-primary/30 active:bg-primary/50 z-10'
        onPointerDown={handleResizeStart}
      />
      {/* Header */}
      <div className='flex items-center gap-1 border-b border-base-300 px-3 py-2'>
        <ModelSelector />
        <div className='flex-1' />
        <button
          className='btn btn-ghost btn-xs btn-square'
          onClick={() => setShowInspect(true)}
          title='Inspect LLM context'
        >
          <FiCode size={14} />
        </button>
        <button
          className='btn btn-ghost btn-xs btn-square'
          onClick={handleNewConversation}
          title='New conversation'
        >
          <FiPlus size={14} />
        </button>
        <button
          className='btn btn-ghost btn-xs btn-square'
          onClick={handleDeleteConversation}
          title='Delete conversation'
        >
          <FiTrash2 size={14} />
        </button>
        <button
          className='btn btn-ghost btn-xs btn-square'
          onClick={() => setPinned(!isPinned)}
          title={isPinned ? 'Unpin' : 'Pin'}
        >
          {isPinned ? <BsPinFill size={14} /> : <BsPin size={14} />}
        </button>
        <button
          className='btn btn-ghost btn-xs btn-square'
          onClick={() => setOpen(false)}
          title='Close'
        >
          <FiX size={14} />
        </button>
      </div>

      {/* Chapter context + conversation switcher */}
      <div className='border-b border-base-300 px-3 py-1 flex items-center gap-2'>
        {currentChapter && (
          <span className='text-xs text-base-content/50 truncate flex-1'>
            {currentChapter}
          </span>
        )}
        {conversations.length > 1 && (
          <select
            className='select select-ghost select-xs text-xs max-w-[120px]'
            value={conversationId}
            onChange={(e) => handleSwitchConversation(e.target.value)}
          >
            {conversations
              .sort((a, b) => b.lastMessageAt - a.lastMessageAt)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name.substring(0, 30)}
                </option>
              ))}
          </select>
        )}
      </div>

      {/* Messages */}
      <div className='flex-1 overflow-y-auto px-3 py-2 space-y-3 select-text'>
        {messages.length === 0 && !streamingContent && (
          <div className='flex items-center justify-center h-full text-base-content/30 text-sm'>
            Select text and send to chat, or ask a question
          </div>
        )}
        {messages.map((msg, i) => (
          <div key={i} className={clsx('chat', msg.role === 'user' ? 'chat-end' : 'chat-start')}>
            <div
              className={clsx(
                'chat-bubble text-sm',
                msg.role === 'user' ? 'chat-bubble-primary' : 'chat-bubble bg-base-200 text-base-content',
              )}
            >
              {msg.role === 'user' ? (
                <div>
                  {msg.selection && (
                    <div className='border-l-2 border-white/40 pl-2 mb-2 text-xs opacity-80 italic line-clamp-3'>
                      &ldquo;{msg.selection.text}&rdquo;
                      {msg.selection.chapter && (
                        <div className='text-[10px] opacity-60 mt-0.5 not-italic'>
                          {msg.selection.chapter}
                        </div>
                      )}
                    </div>
                  )}
                  {msg.images?.map((image, imageIndex) => (
                    <img
                      key={imageIndex}
                      src={`data:${image.mimeType};base64,${image.data}`}
                      alt='Selected PDF region'
                      className='mb-2 max-h-40 max-w-full rounded border border-white/30 object-contain'
                    />
                  ))}
                  <span className='whitespace-pre-wrap'>{msg.content}</span>
                </div>
              ) : (
                <MarkdownContent content={msg.content} className='prose prose-sm max-w-none' />
              )}
            </div>
          </div>
        ))}
        {streamingContent && (
          <div className='chat chat-start'>
            <div className='chat-bubble bg-base-200 text-base-content text-sm'>
              <MarkdownContent
                content={streamingContent}
                className='prose prose-sm max-w-none'
              />
            </div>
          </div>
        )}
        {isStreaming && !streamingContent && !activeTool && (
          <div className='chat chat-start'>
            <div className='chat-bubble bg-base-200 text-base-content text-sm'>
              <span className='loading loading-dots loading-xs' />
            </div>
          </div>
        )}
        {activeTool && (
          <div className='flex items-center gap-2 text-xs text-base-content/50 px-1 py-1'>
            <FiSearch size={12} className='animate-pulse' />
            <span>Searching the web&hellip;</span>
          </div>
        )}
        {error && (
          <div className='alert alert-error text-xs'>
            {error}
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Pending image attachments and text context preview */}
      {(regionImages.length > 0 || regionError) && (
        <div className='border-t border-base-300 px-3 py-2 bg-base-200/50'>
          {regionImages.length > 0 && (
            <div className='flex flex-wrap items-start gap-2'>
              {regionImages.map((image, imageIndex) => (
                <div key={imageIndex} className='relative'>
                  <button
                    type='button'
                    className='block rounded border border-base-300 hover:border-primary focus:border-primary focus:outline-none'
                    onClick={() => setPreviewImageIndex(imageIndex)}
                    title={`Preview selected PDF region ${imageIndex + 1}`}
                    aria-label={`Preview selected PDF region ${imageIndex + 1}`}
                  >
                    <img
                      src={`data:${image.mimeType};base64,${image.data}`}
                      alt={`Selected PDF region ${imageIndex + 1}`}
                      className='h-20 w-24 rounded object-contain'
                    />
                  </button>
                  <button
                    type='button'
                    className='btn btn-circle btn-error btn-xs absolute -right-1 -top-1'
                    onClick={() => {
                      removeRegionImage(imageIndex);
                      setPreviewImageIndex(null);
                    }}
                    title={`Remove selected PDF region ${imageIndex + 1}`}
                    aria-label={`Remove selected PDF region ${imageIndex + 1}`}
                  >
                    <FiX size={11} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {regionError && <div className='mt-1 text-xs text-error'>{regionError}</div>}
        </div>
      )}
      {pendingContext && (
        <div className='border-t border-base-300 px-3 py-2 bg-base-200/50'>
          <div className='flex items-start gap-2'>
            <div className='flex-1 text-xs text-base-content/70 line-clamp-3 italic'>
              &ldquo;{pendingContext.selectedText}&rdquo;
            </div>
            <button
              className='btn btn-ghost btn-xs btn-square shrink-0'
              onClick={() => setPendingContext(null)}
            >
              <FiX size={12} />
            </button>
          </div>
        </div>
      )}

      {/* Input */}
      <div className='border-t border-base-300 px-3 py-2'>
        <div className='flex items-center gap-2 rounded-lg border border-base-300 bg-base-100 px-2 py-2 focus-within:border-primary'>
          {canSelectPdfRegion && (
            <button
              type='button'
              className={clsx(
                'btn btn-xs btn-circle shrink-0',
                isSelectingRegion
                  ? 'bg-primary/20 text-primary border-0'
                  : 'btn-ghost text-base-content/60',
              )}
              onClick={() => setRegionSelectionActive(!isSelectingRegion)}
              title={isSelectingRegion ? 'Cancel region selection' : 'Select PDF region'}
              aria-label={isSelectingRegion ? 'Cancel region selection' : 'Select PDF region'}
            >
              <FiImage size={13} />
            </button>
          )}
          <button
            className={clsx(
              'btn btn-xs btn-circle shrink-0',
              webSearchEnabled ? 'bg-primary/20 text-primary hover:bg-primary/30 border-0' : 'btn-ghost text-base-content/40',
            )}
            onClick={() => setWebSearchEnabled(!webSearchEnabled)}
            title={webSearchEnabled ? 'Disable web search' : 'Enable web search'}
          >
            <FiGlobe size={13} />
          </button>
          <textarea
            ref={inputRef}
            className='flex-1 resize-none bg-transparent text-sm outline-none min-h-[20px] max-h-[120px] placeholder:text-base-content/40'
            placeholder={
              regionImages.length > 0
                ? 'Ask about these images...'
                : pendingContext
                  ? 'Ask about this selection...'
                  : 'Ask about the book...'
            }
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              e.target.style.height = 'auto';
              e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
            }}
            onKeyDown={handleKeyDown}
            rows={1}
            disabled={isStreaming}
          />
          {isStreaming ? (
            <button className='btn btn-xs btn-circle btn-error' onClick={handleAbort} title='Stop'>
              <FiX size={12} />
            </button>
          ) : (
            <button
              className='btn btn-xs btn-circle btn-primary'
              onClick={handleSend}
              disabled={!input.trim() && !pendingContext && regionImages.length === 0}
              title='Send'
            >
              <FiSend size={12} />
            </button>
          )}
        </div>
      </div>

      {previewImageIndex !== null && regionImages[previewImageIndex] && (
        <dialog
          open
          className='fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-6'
          aria-label='Selected PDF region preview'
          onCancel={() => setPreviewImageIndex(null)}
        >
          <button
            type='button'
            className='absolute inset-0 h-full w-full cursor-default'
            onClick={() => setPreviewImageIndex(null)}
            aria-label='Close image preview'
          />
          <div className='relative z-10 max-h-full max-w-full rounded-lg bg-base-100 p-3 shadow-2xl'>
            <button
              type='button'
              className='btn btn-circle btn-sm absolute right-5 top-5 z-10 bg-base-100/90'
              onClick={() => setPreviewImageIndex(null)}
              title='Close image preview'
              aria-label='Close image preview'
            >
              <FiX size={14} />
            </button>
            <img
              src={`data:${regionImages[previewImageIndex].mimeType};base64,${regionImages[previewImageIndex].data}`}
              alt={`Selected PDF region ${previewImageIndex + 1}`}
              className='max-h-[80vh] max-w-[85vw] object-contain'
            />
            <div className='pt-2 text-center text-xs text-base-content/60'>
              {previewImageIndex + 1} / {regionImages.length}
            </div>
          </div>
        </dialog>
      )}

      {showInspect && (
        <InspectOverlay
          provider={provider}
          modelId={modelId}
          apiKey={getKey(provider)}
          systemPrompt={buildSystemPrompt({
            bookTitle,
            bookAuthor,
            chapterTitle: currentChapter,
            chapterText: currentChapterText,
            webSearchEnabled,
          })}
          messages={agentRef.current?.state?.messages ?? []}
          pendingUserMessage={buildUserMessageWithContext(
            input,
            pendingContext ? {
              selectedText: pendingContext.selectedText,
              surroundingText: pendingContext.surroundingText,
              chapterTitle: pendingContext.chapterTitle,
            } : null,
          )}
          onClose={() => setShowInspect(false)}
        />
      )}
    </div>
  );
};

export default ChatPanel;
