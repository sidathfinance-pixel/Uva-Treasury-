import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Loader2,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { optionalAuthFetch } from '../lib/firebase.ts';
import { pickLang, translations, type Lang } from '../i18n/translations.ts';
import type { AuthUser } from '../types/upfms.ts';

interface NavigationAction {
  targetType: 'public_section' | 'login' | 'portal_module';
  targetId: string;
  labelEn: string;
  labelSi: string;
  labelTa: string;
}

interface ExecutedCommand {
  tool: string;
  summary: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  navigationActions?: NavigationAction[];
  executedCommands?: ExecutedCommand[];
  isError?: boolean;
}

interface AiAssistantWidgetProps {
  lang: Lang;
  user: AuthUser | null;
  onNavigatePublicSection: (sectionId: string) => void;
  onOpenLogin: () => void;
  onNavigatePortalModule: (moduleId: string) => void;
  onDataMutated: () => void;
}

export const AiAssistantWidget: React.FC<AiAssistantWidgetProps> = ({
  lang,
  user,
  onNavigatePublicSection,
  onOpenLogin,
  onNavigatePortalModule,
  onDataMutated,
}) => {
  const t = translations[lang];
  const aiT = t.aiAssistant;

  const isSuperAdmin = user?.primaryRole === 'super_admin';
  const isPortalUser = Boolean(user && user.primaryRole !== 'pending');

  const modeBadge = isSuperAdmin
    ? aiT.modeSuperAdmin
    : isPortalUser
    ? aiT.modePortal
    : aiT.modePublic;

  const welcomeText = isSuperAdmin
    ? aiT.welcomeAdmin
    : isPortalUser
    ? aiT.welcomePortal
    : aiT.welcomePublic;

  const placeholderText = isSuperAdmin
    ? aiT.placeholderAdmin
    : isPortalUser
    ? aiT.placeholderPortal
    : aiT.placeholderPublic;

  const quickPrompts = isSuperAdmin
    ? aiT.quickAdmin
    : isPortalUser
    ? aiT.quickPortal
    : aiT.quickPublic;

  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  const listEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open, sending]);

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
    };

    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);
    setInput('');
    setSending(true);

    try {
      const historyPayload = nextMessages
        .filter((m) => !m.isError)
        .slice(0, -1)
        .slice(-8)
        .map((m) => ({ role: m.role, content: m.content }));

      const res = await optionalAuthFetch('/api/assistant/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: trimmed,
          lang,
          history: historyPayload,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to reach UPFMS AI Assistant.');
      }

      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: String(data.reply || ''),
        navigationActions: Array.isArray(data.navigationActions) ? data.navigationActions : [],
        executedCommands: Array.isArray(data.executedCommands) ? data.executedCommands : [],
      };
      setMessages((prev) => [...prev, assistantMsg]);

      if (data.mutatedData) {
        onDataMutated();
      }
    } catch (err) {
      const errText = err instanceof Error ? err.message : 'AI request failed.';
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: errText,
          isError: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  function handleNavAction(action: NavigationAction) {
    if (action.targetType === 'public_section') {
      onNavigatePublicSection(action.targetId);
    } else if (action.targetType === 'login') {
      onOpenLogin();
    } else if (action.targetType === 'portal_module') {
      onNavigatePortalModule(action.targetId);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-5 right-5 z-50 no-print inline-flex items-center gap-2.5 px-4 py-3 rounded-lg bg-[#0B1F3A] hover:bg-[#14325B] text-white border-2 border-[#C69214] shadow-lg transition-colors cursor-pointer"
        aria-label={aiT.launcherLabel}
      >
        <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
        <span className="text-xs sm:text-sm font-semibold whitespace-nowrap">
          {aiT.launcherLabel}
        </span>
      </button>
    );
  }

  return (
    <div
      className="fixed bottom-4 right-4 z-50 no-print w-[calc(100vw-2rem)] sm:w-[420px] max-h-[82vh] bg-white border border-slate-300 rounded-lg shadow-2xl flex flex-col overflow-hidden"
      role="dialog"
      aria-label={aiT.title}
    >
      {/* Assistant Header */}
      <div className="bg-[#0B1F3A] text-white border-b-2 border-[#C69214] px-4 py-3 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded bg-[#14325B] border border-amber-400/50 flex items-center justify-center shrink-0">
            {isSuperAdmin ? (
              <ShieldCheck className="w-4 h-4 text-amber-400" />
            ) : (
              <Bot className="w-4 h-4 text-amber-400" />
            )}
          </div>
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold text-white truncate">{aiT.title}</div>
            <div className="text-[11px] text-amber-300 truncate">{modeBadge}</div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {messages.length > 0 && (
            <button
              type="button"
              onClick={() => setMessages([])}
              className="p-1.5 text-slate-300 hover:text-white rounded hover:bg-[#14325B] cursor-pointer"
              title={aiT.clearChat}
              aria-label={aiT.clearChat}
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1.5 text-slate-300 hover:text-white rounded hover:bg-[#14325B] cursor-pointer"
            aria-label="Close AI Assistant"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Messages Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50">
        {/* Welcome Card */}
        <div className="bg-white border border-slate-200 rounded-lg p-3.5 text-xs text-slate-700 leading-relaxed space-y-2.5">
          <p>{welcomeText}</p>
          {messages.length === 0 && (
            <div className="flex flex-col gap-1.5 pt-1">
              {quickPrompts.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void sendMessage(q)}
                  className="text-left text-[11px] px-2.5 py-2 rounded border border-slate-200 bg-slate-50 hover:bg-amber-50 hover:border-amber-300 text-[#0B1F3A] font-medium transition-colors cursor-pointer"
                >
                  {q}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Conversation Messages */}
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-[90%] rounded-lg px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                m.role === 'user'
                  ? 'bg-[#0B1F3A] text-white'
                  : m.isError
                  ? 'bg-rose-50 border border-rose-200 text-rose-800'
                  : 'bg-white border border-slate-200 text-slate-800'
              }`}
            >
              {m.content}

              {m.executedCommands && m.executedCommands.length > 0 && (
                <div className="mt-2.5 pt-2 border-t border-emerald-200 bg-emerald-50/70 -mx-1 px-2 py-1.5 rounded space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-800 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                    <span>{aiT.executedBanner}</span>
                  </div>
                  {m.executedCommands.map((cmd, idx) => (
                    <div key={idx} className="text-[11px] text-emerald-950 font-medium">
                      • {cmd.summary}
                    </div>
                  ))}
                </div>
              )}

              {m.navigationActions && m.navigationActions.length > 0 && (
                <div className="mt-2.5 pt-2 border-t border-slate-200 flex flex-wrap gap-1.5">
                  {m.navigationActions.map((act, idx) => (
                    <button
                      key={`${act.targetType}-${act.targetId}-${idx}`}
                      type="button"
                      onClick={() => handleNavAction(act)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[#0B1F3A] text-[11px] font-semibold transition-colors cursor-pointer"
                    >
                      <span>
                        {pickLang(lang, {
                          si: act.labelSi,
                          ta: act.labelTa,
                          en: act.labelEn,
                        })}
                      </span>
                      <ArrowUpRight className="w-3 h-3 text-[#B47B09]" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ))}

        {sending && (
          <div className="flex items-center gap-2 text-xs text-slate-500 px-1">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B47B09]" />
            <span>{aiT.thinking}</span>
          </div>
        )}
        <div ref={listEndRef} />
      </div>

      {/* Input Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage(input);
        }}
        className="p-3 bg-white border-t border-slate-200 flex items-center gap-2 shrink-0"
      >
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={placeholderText}
          maxLength={2000}
          className="flex-1 px-3 py-2 text-xs border border-slate-300 rounded focus:outline-none focus:border-[#0B1F3A]"
          disabled={sending}
        />
        <button
          type="submit"
          disabled={sending || !input.trim()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded bg-[#C69214] hover:bg-[#B47B09] text-slate-950 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
          <span>{aiT.send}</span>
        </button>
      </form>
    </div>
  );
};
