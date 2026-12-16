import React, { useState } from 'react';
import {
  Brain,
  Plus,
  Trash2,
  Download,
  ToggleLeft,
  ToggleRight,
  Search,
  Sparkles,
  BookOpen,
  Sliders,
  CheckCircle2,
} from 'lucide-react';
import { MemoryItem } from '../types';

interface MemoryViewProps {
  memoryItems: MemoryItem[];
  memoryEnabled: boolean;
  onToggleMemory: () => void;
  onAddMemoryItem: (item: { category: 'instruction' | 'context' | 'preference' | 'fact'; content: string }) => void;
  onDeleteMemoryItem: (id: string) => void;
}

export const MemoryView: React.FC<MemoryViewProps> = ({
  memoryItems,
  memoryEnabled,
  onToggleMemory,
  onAddMemoryItem,
  onDeleteMemoryItem,
}) => {
  const [showAddModal, setShowAddModal] = useState(false);
  const [category, setCategory] = useState<'instruction' | 'context' | 'preference' | 'fact'>('instruction');
  const [content, setContent] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!content.trim()) return;
    onAddMemoryItem({ category, content: content.trim() });
    setContent('');
    setShowAddModal(false);
  };

  const handleExportJSON = () => {
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(memoryItems, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', 'omnidesk_memory_export.json');
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const filtered = memoryItems.filter(item =>
    item.content.toLowerCase().includes(searchQuery.toLowerCase()) ||
    item.category.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] bg-zinc-950 overflow-y-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-zinc-800/80 pb-5">
        <div>
          <div className="flex items-center space-x-2.5">
            <h1 className="text-xl font-bold tracking-tight text-zinc-100">Persistent Memory & Context</h1>
            <span
              className={`text-[10px] px-2 py-0.5 rounded font-mono uppercase ${
                memoryEnabled
                  ? 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                  : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              {memoryEnabled ? 'MEMORY ACTIVE' : 'MEMORY DISABLED'}
            </span>
          </div>
          <p className="text-xs text-zinc-400 mt-1 max-w-2xl">
            Controlled local memory for persistent user rules, preferences, and project facts. Memories are never shared with external trackers.
          </p>
        </div>

        <div className="flex items-center space-x-2">
          {/* Toggle Button */}
          <button
            onClick={onToggleMemory}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
              memoryEnabled
                ? 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:bg-zinc-800'
                : 'bg-zinc-900 border-zinc-800 text-zinc-500 hover:text-zinc-300'
            }`}
          >
            {memoryEnabled ? (
              <ToggleRight className="w-4 h-4 text-emerald-400" />
            ) : (
              <ToggleLeft className="w-4 h-4 text-zinc-500" />
            )}
            <span>{memoryEnabled ? 'Disable Memory' : 'Enable Memory'}</span>
          </button>

          <button
            onClick={handleExportJSON}
            className="flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 text-xs font-medium transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-zinc-400" />
            <span>Export JSON</span>
          </button>

          <button
            onClick={() => setShowAddModal(true)}
            className="flex items-center space-x-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium shadow-sm transition-all cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Memory</span>
          </button>
        </div>
      </div>

      {/* Search Input */}
      <div className="relative max-w-md">
        <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-zinc-500" />
        <input
          type="text"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          placeholder="Filter memories by keyword or category..."
          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg pl-8 pr-3 py-1.5 text-xs text-zinc-200 placeholder-zinc-500 focus:outline-none focus:border-indigo-500"
        />
      </div>

      {/* Memory Items Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map(item => (
          <div
            key={item.id}
            className="bg-zinc-900/50 border border-zinc-800 rounded-xl p-4 space-y-3 flex flex-col justify-between"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span
                  className={`text-[9px] px-2 py-0.5 rounded font-mono uppercase font-semibold ${
                    item.category === 'instruction'
                      ? 'bg-indigo-950 text-indigo-300 border border-indigo-800'
                      : item.category === 'preference'
                      ? 'bg-purple-950 text-purple-300 border border-purple-800'
                      : item.category === 'context'
                      ? 'bg-blue-950 text-blue-300 border border-blue-800'
                      : 'bg-zinc-800 text-zinc-300'
                  }`}
                >
                  {item.category}
                </span>

                <button
                  onClick={() => onDeleteMemoryItem(item.id)}
                  className="text-zinc-500 hover:text-rose-400 p-1 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <p className="text-xs text-zinc-200 leading-relaxed font-sans">{item.content}</p>
            </div>

            <div className="pt-2 border-t border-zinc-800/80 text-[10px] text-zinc-500 font-mono">
              Saved {new Date(item.createdAt).toLocaleDateString()}
            </div>
          </div>
        ))}
      </div>

      {/* Add Memory Modal */}
      {showAddModal && (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-zinc-800 rounded-xl max-w-md w-full p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <h3 className="font-bold text-sm text-zinc-100">Add Memory Item</h3>
              <button
                onClick={() => setShowAddModal(false)}
                className="text-zinc-400 hover:text-zinc-200 text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleAdd} className="space-y-3 text-xs">
              <div>
                <label className="block text-zinc-400 mb-1">Category</label>
                <select
                  value={category}
                  onChange={e => setCategory(e.target.value as any)}
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-2.5 py-1.5 text-zinc-200 focus:outline-none"
                >
                  <option value="instruction">Instruction (Persistent Rule)</option>
                  <option value="preference">Preference (Coding / Style choice)</option>
                  <option value="context">Project Context (Key facts)</option>
                  <option value="fact">Workstation Fact (Hardware / environment detail)</option>
                </select>
              </div>

              <div>
                <label className="block text-zinc-400 mb-1">Content</label>
                <textarea
                  rows={4}
                  required
                  value={content}
                  onChange={e => setContent(e.target.value)}
                  placeholder="e.g. Always generate TypeScript strict types and test files with node:test..."
                  className="w-full bg-zinc-950 border border-zinc-800 rounded-md px-3 py-2 text-zinc-200 focus:outline-none focus:border-indigo-500 resize-none font-sans"
                />
              </div>

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-zinc-800">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white font-medium shadow-sm cursor-pointer"
                >
                  Save Memory
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
