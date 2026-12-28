import { ChevronRight } from 'lucide-react';

export interface TreeNode<T = unknown> {
  id: string;
  label: string;
  title?: string;
  children?: TreeNode<T>[];
  data?: T;
}

export interface TreeNodeRenderState {
  depth: number;
  selected: boolean;
  expanded: boolean;
  hasChildren: boolean;
}

export interface TreeProps<T = unknown> {
  nodes: TreeNode<T>[];
  selectedId?: string;
  expandedIds: ReadonlySet<string>;
  onSelect: (node: TreeNode<T>) => void;
  onToggleExpand: (nodeId: string) => void;
  renderIcon?: (node: TreeNode<T>, state: TreeNodeRenderState) => React.ReactNode;
  renderLabel?: (node: TreeNode<T>, state: TreeNodeRenderState) => React.ReactNode;
  renderActions?: (node: TreeNode<T>, state: TreeNodeRenderState) => React.ReactNode;
  getRowClassName?: (node: TreeNode<T>, state: TreeNodeRenderState) => string;
  indentPx?: number;
  className?: string;
}

interface TreeBranchProps<T> extends Omit<TreeProps<T>, 'nodes' | 'className'> {
  node: TreeNode<T>;
  depth: number;
}

function TreeBranch<T>({
  node,
  depth,
  selectedId,
  expandedIds,
  onSelect,
  onToggleExpand,
  renderIcon,
  renderLabel,
  renderActions,
  getRowClassName,
  indentPx = 14,
}: TreeBranchProps<T>): React.JSX.Element {
  const children = node.children ?? [];
  const hasChildren = children.length > 0;
  const expanded = hasChildren && expandedIds.has(node.id);
  const selected = selectedId === node.id;
  const state: TreeNodeRenderState = { depth, selected, expanded, hasChildren };

  const rowClassName =
    getRowClassName?.(node, state) ??
    (selected
      ? 'border border-blue-500/35 bg-blue-500/15 font-medium text-blue-300'
      : 'border border-transparent text-slate-300 hover:bg-white/5');

  return (
    <div role="treeitem" aria-expanded={hasChildren ? expanded : undefined} aria-selected={selected}>
      <div
        title={node.title ?? node.label}
        onClick={() => onSelect(node)}
        onDoubleClick={() => {
          if (hasChildren) onToggleExpand(node.id);
        }}
        style={{ paddingLeft: `${6 + depth * indentPx}px` }}
        className={`group flex w-full cursor-pointer items-center justify-between gap-1 rounded-lg py-1.5 pr-2 text-left text-xs transition select-none ${rowClassName}`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {hasChildren ? (
            <button
              type="button"
              tabIndex={-1}
              aria-label={expanded ? 'Collapse' : 'Expand'}
              onClick={(e) => {
                e.stopPropagation();
                onToggleExpand(node.id);
              }}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-slate-400 transition hover:bg-white/10 hover:text-slate-100"
            >
              <ChevronRight
                className={`h-3 w-3 transition-transform duration-150 ${expanded ? 'rotate-90' : ''}`}
              />
            </button>
          ) : (
            <span className="h-4 w-4 shrink-0" />
          )}

          {renderIcon && <span className="flex shrink-0 items-center">{renderIcon(node, state)}</span>}

          <span className="min-w-0 flex-1 truncate">
            {renderLabel ? renderLabel(node, state) : node.label}
          </span>
        </div>

        {renderActions && (
          <div
            className="flex shrink-0 items-center gap-1"
            onClick={(e) => e.stopPropagation()}
          >
            {renderActions(node, state)}
          </div>
        )}
      </div>

      {hasChildren && expanded && (
        <div role="group" className="mt-0.5 space-y-0.5">
          {children.map((child) => (
            <TreeBranch
              key={child.id}
              node={child}
              depth={depth + 1}
              selectedId={selectedId}
              expandedIds={expandedIds}
              onSelect={onSelect}
              onToggleExpand={onToggleExpand}
              renderIcon={renderIcon}
              renderLabel={renderLabel}
              renderActions={renderActions}
              getRowClassName={getRowClassName}
              indentPx={indentPx}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function Tree<T = unknown>({
  nodes,
  selectedId,
  expandedIds,
  onSelect,
  onToggleExpand,
  renderIcon,
  renderLabel,
  renderActions,
  getRowClassName,
  indentPx = 14,
  className = '',
}: TreeProps<T>): React.JSX.Element {
  return (
    <div role="tree" className={`space-y-0.5 ${className}`}>
      {nodes.map((node) => (
        <TreeBranch
          key={node.id}
          node={node}
          depth={0}
          selectedId={selectedId}
          expandedIds={expandedIds}
          onSelect={onSelect}
          onToggleExpand={onToggleExpand}
          renderIcon={renderIcon}
          renderLabel={renderLabel}
          renderActions={renderActions}
          getRowClassName={getRowClassName}
          indentPx={indentPx}
        />
      ))}
    </div>
  );
}
