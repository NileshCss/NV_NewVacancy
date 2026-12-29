import React from 'react'
import { Layers, Maximize2, Minimize2 } from 'lucide-react'

export default function HierarchyPanelHeader({ onExpandAll, onCollapseAll }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2.5">
      {/* Title */}
      <div className="flex items-center gap-2 font-bold text-sm text-[var(--text-primary)] min-w-0">
        <Layers size={16} className="text-orange-500 shrink-0" />
        <span className="truncate">Syllabus Hierarchy</span>
      </div>

      {/* Grouped Action Buttons with Compact Labels */}
      <div className="flex items-center gap-1.5 bg-[var(--bg-card)] border border-[var(--border)] p-1 rounded-xl shrink-0">
        <button
          type="button"
          onClick={onExpandAll}
          title="Expand all tree nodes"
          aria-label="Expand all"
          className="px-2.5 py-1 hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-orange-500 rounded-lg transition text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          <Maximize2 size={12} />
          <span>Expand all</span>
        </button>
        <div className="w-px h-3.5 bg-[var(--border)]" />
        <button
          type="button"
          onClick={onCollapseAll}
          title="Collapse all tree nodes"
          aria-label="Collapse all"
          className="px-2.5 py-1 hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-orange-500 rounded-lg transition text-[11px] font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          <Minimize2 size={12} />
          <span>Collapse all</span>
        </button>
      </div>
    </div>
  )
}
