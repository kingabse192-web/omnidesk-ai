import React from 'react';
import {
  MessageSquare,
  Cpu,
  Monitor,
  Wrench,
  Shield,
  Layers,
  FolderKanban,
  Brain,
  FileText,
  Plus,
  Activity,
  Server,
  Globe,
  WifiOff,
  Trash2,
  Stethoscope,
} from 'lucide-react';
import { ActiveTab, CompanionStatus, ConversationSummary } from '../types';

interface SidebarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onNewChat: () => void;
  companionStatus: CompanionStatus;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  onSelectConversation?: (id: string) => void;
  onDeleteConversation?: (id: string) => void;
}

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Yesterday';
  return `${diffDays}d ago`;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  onNewChat,
  companionStatus,
  conversations,
  activeConversationId,
  onSelectConversation,
  onDeleteConversation,
}) => {
  const navItems: Array<{ id: ActiveTab; label: string; icon: React.ReactNode; badge?: string }> = [
    { id: 'chat', label: 'Agent Studio & Chat', icon: <MessageSquare className="w-4 h-4" /> },
    { id: 'models', label: 'GGUF Models & llama.cpp', icon: <Cpu className="w-4 h-4" /> },
    { id: 'browser', label: 'Web Research & Browser', icon: <Globe className="w-4 h-4" /> },
    { id: 'computer', label: 'Computer Control & Screen', icon: <Monitor className="w-4 h-4" /> },
    { id: 'tools', label: 'Tool Registry', icon: <Wrench className="w-4 h-4" /> },
    { id: 'permissions', label: 'Permissions & Security', icon: <Shield className="w-4 h-4" /> },
    { id: 'privacy', label: 'Network & Privacy', icon: <WifiOff className="w-4 h-4" /> },
    { id: 'tasks', label: 'Automations & Planner', icon: <Layers className="w-4 h-4" /> },
    { id: 'projects', label: 'Project Workspaces', icon: <FolderKanban className="w-4 h-4" /> },
    { id: 'memory', label: 'Persistent Memory', icon: <Brain className="w-4 h-4" /> },
    { id: 'audit', label: 'Security Audit Logs', icon: <FileText className="w-4 h-4" /> },
    { id: 'diagnostics', label: 'Diagnostics Center', icon: <Stethoscope className="w-4 h-4" /> },
    { id: 'companion', label: 'Desktop Companion', icon: <Server className="w-4 h-4" /> },
  ];

  return (
    <aside className="w-64 border-r border-zinc-800 bg-zinc-950 flex flex-col justify-between shrink-0 h-[calc(100vh-3.5rem)] select-none">
      {/* Top Action & Navigation */}
      <div className="p-3 space-y-3 overflow-y-auto">
        <button
          onClick={onNewChat}
          className="w-full flex items-center justify-center space-x-2 py-2 px-3 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-xs shadow-sm transition-all cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>New Agent Task / Chat</span>
        </button>

        <nav className="space-y-0.5">
          {navItems.map(item => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onSelectTab(item.id)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/80'
                }`}
              >
                <div className="flex items-center space-x-2.5">
                  <span className={isActive ? 'text-indigo-400' : 'text-zinc-500'}>{item.icon}</span>
                  <span>{item.label}</span>
                </div>
                {item.badge && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 border border-zinc-700">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Persisted Local SQLite Conversations */}
        <div className="pt-2 border-t border-zinc-900">
          <div className="flex items-center justify-between px-2 pb-1.5 text-[11px] font-semibold text-zinc-500 tracking-wider uppercase">
            <span>Saved Conversations</span>
            <span className="font-mono text-[10px] text-zinc-600">{conversations.length}</span>
          </div>
          {conversations.length === 0 ? (
            <div className="px-2.5 py-2 text-[11px] text-zinc-600">
              No saved conversations yet
            </div>
          ) : (
            <div className="space-y-1">
              {conversations.map(conv => {
                const isSelected = activeConversationId === conv.id;
                return (
                  <div
                    key={conv.id}
                    className={`group flex items-center justify-between rounded text-xs transition-colors ${
                      isSelected
                        ? 'bg-zinc-900 text-zinc-100 border border-zinc-800'
                        : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900/60'
                    }`}
                  >
                    <button
                      onClick={() => onSelectConversation?.(conv.id)}
                      className="flex-1 min-w-0 text-left px-2.5 py-1.5 flex flex-col cursor-pointer"
                    >
                      <span className="truncate font-medium">{conv.title}</span>
                      <span className="text-[10px] text-zinc-500">
                        {formatRelativeTime(conv.updatedAt)} · {conv.messageCount} msg{conv.messageCount === 1 ? '' : 's'}
                      </span>
                    </button>
                    {onDeleteConversation && (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          onDeleteConversation(conv.id);
                        }}
                        aria-label={`Delete conversation ${conv.title}`}
                        className="p-1.5 mr-1 rounded text-zinc-600 hover:text-rose-400 opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
                        title="Delete conversation"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Companion & Hardware Telemetry */}
      <div className="p-3 border-t border-zinc-900 bg-zinc-950/90 text-xs space-y-2">
        <div className="flex items-center justify-between text-zinc-400">
          <div className="flex items-center space-x-1.5">
            <Activity className="w-3.5 h-3.5 text-zinc-500" />
            <span className="text-[11px] font-medium">Workstation Specs</span>
          </div>
          <span
            className={`w-2 h-2 rounded-full ${
              companionStatus.online ? 'bg-emerald-400' : 'bg-zinc-600'
            }`}
          />
        </div>

        {companionStatus.online && companionStatus.details ? (
          <div className="bg-zinc-900/80 rounded-md p-2 space-y-1 border border-zinc-800 text-[11px]">
            <div className="flex justify-between text-zinc-400">
              <span>OS:</span>
              <span className="text-zinc-200 truncate max-w-[120px]">{companionStatus.details.os || 'Windows/Linux'}</span>
            </div>
            <div className="flex justify-between text-zinc-400">
              <span>Cores / RAM:</span>
              <span className="text-zinc-200">
                {companionStatus.details.cpu_count || 8}C / {companionStatus.details.ram_total_gb || 8}GB
              </span>
            </div>
            <div className="flex justify-between text-zinc-400">
              <span>llama-server:</span>
              <span className={companionStatus.details.llama_running ? 'text-emerald-400' : 'text-zinc-400'}>
                {companionStatus.details.llama_running ? 'Running (8089)' : 'Idle'}
              </span>
            </div>
          </div>
        ) : (
          <div className="bg-zinc-900/50 rounded-md p-2 text-[11px] text-zinc-500 border border-zinc-800/60 flex items-center justify-between">
            <span>{companionStatus.reachable ? 'Companion unpaired' : 'Companion offline'}</span>
            <button
              onClick={() => onSelectTab('companion')}
              className="text-indigo-400 hover:text-indigo-300 font-medium cursor-pointer"
            >
              Setup Guide
            </button>
          </div>
        )}
      </div>
    </aside>
  );
};
