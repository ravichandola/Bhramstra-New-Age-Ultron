import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@bhramastra/ui';
import {
  ChevronRight,
  Copy,
  Download,
  Folder,
  FolderInput,
  FolderPlus,
  MoreVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { buildTree, type FolderNode, type SavedRequestSummary, type SavedTree } from '../../domain/savedRequests';
import { LoadError, Loading } from '../../shared/layout';
import type { Draft } from './draftRequest';
import { methodBadgeClass, requestNameIncludesMethod, stripLeadingMethodPrefix } from './workbenchFormat';

/** What a row's menu asks for. The page decides how each one is done. */
export type PanelAction =
  | { kind: 'new-collection' }
  | { kind: 'new-folder'; folder: FolderNode }
  | { kind: 'rename-folder'; folder: FolderNode }
  | { kind: 'export-folder'; folder: FolderNode }
  | { kind: 'delete-folder'; folder: FolderNode }
  | { kind: 'rename-request'; request: SavedRequestSummary }
  | { kind: 'duplicate-request'; request: SavedRequestSummary }
  | { kind: 'move-request'; request: SavedRequestSummary }
  | { kind: 'delete-request'; request: SavedRequestSummary };

export interface RecentRunItem {
  id: string;
  method: string;
  url: string;
  status?: number;
  time: string;
  draft: Draft;
}

const MENU_BUTTON =
  'flex size-6 flex-none items-center justify-center rounded-md border-0 bg-transparent text-wb-dim opacity-70 transition hover:bg-wb-hover hover:text-wb-text focus-visible:opacity-100 sm:opacity-0 sm:group-hover/row:opacity-100 sm:group-focus-within/row:opacity-100';

function RowMenu({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <button type="button" aria-label={label} className={MENU_BUTTON}><MoreVertical size={13} aria-hidden="true" /></button>
      </MenuTrigger>
      <MenuContent>{children}</MenuContent>
    </Menu>
  );
}

interface LoadState {
  data: SavedTree | null;
  error: string | null;
  stale: boolean;
  reload: () => void | Promise<void>;
}

function countRequests(node: FolderNode): number {
  return node.requests.length + node.folders.reduce((sum, child) => sum + countRequests(child), 0);
}

function filterNodes(nodes: FolderNode[], query: string): FolderNode[] {
  if (!query) return nodes;
  const out: FolderNode[] = [];
  for (const node of nodes) {
    const folderMatch = node.name.toLowerCase().includes(query);
    const matchingChildren = filterNodes(node.folders, query);
    const matchingRequests = folderMatch
      ? node.requests
      : node.requests.filter((r) => r.name.toLowerCase().includes(query) || r.method.toLowerCase().includes(query));
    if (folderMatch || matchingChildren.length > 0 || matchingRequests.length > 0) {
      out.push({
        ...node,
        folders: folderMatch ? node.folders : matchingChildren,
        requests: matchingRequests,
      });
    }
  }
  return out;
}

function FolderItem({ node, openId, collapsed, searching, onToggle, onOpen, onAction }: {
  node: FolderNode;
  openId: string | null;
  collapsed: ReadonlySet<string>;
  searching: boolean;
  onToggle: (id: string) => void;
  onOpen: (id: string) => void;
  onAction: (action: PanelAction) => void;
}) {
  const expanded = searching || !collapsed.has(node.id);
  const total = countRequests(node);
  return (
    <li>
      <div className="group/row flex items-center gap-1 rounded-md pr-0.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => onToggle(node.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 border-0 bg-transparent px-2 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wider text-wb-dim transition hover:text-wb-text"
        >
          <ChevronRight
            size={12}
            aria-hidden="true"
            className={`flex-none transition-transform duration-150 ${expanded ? 'rotate-90' : ''}`}
          />
          <Folder size={13} aria-hidden="true" className="flex-none text-wb-dim" />
          <span className="min-w-0 truncate">{node.name}</span>
        </button>
        <span className="flex-none rounded-full bg-wb-elevated px-1.5 py-px font-mono text-[10px] text-wb-muted" aria-hidden="true">{total}</span>
        <RowMenu label={`Actions for ${node.name}`}>
          {node.depth < 6 && <MenuItem icon={FolderPlus} onSelect={() => onAction({ kind: 'new-folder', folder: node })}>New folder inside</MenuItem>}
          <MenuItem icon={Pencil} onSelect={() => onAction({ kind: 'rename-folder', folder: node })}>Rename</MenuItem>
          <MenuItem icon={Download} onSelect={() => onAction({ kind: 'export-folder', folder: node })}>Export…</MenuItem>
          <MenuSeparator />
          <MenuItem tone="danger" icon={Trash2} onSelect={() => onAction({ kind: 'delete-folder', folder: node })}>Delete</MenuItem>
        </RowMenu>
      </div>
      {expanded && (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0 pt-0.5">
          {node.folders.map((child) => (
            <div key={child.id} className="pl-2.5">
              <FolderItem
                node={child}
                openId={openId}
                collapsed={collapsed}
                searching={searching}
                onToggle={onToggle}
                onOpen={onOpen}
                onAction={onAction}
              />
            </div>
          ))}
          {node.requests.map((request) => (
            <li key={request.id} className="group/row flex items-center gap-0.5">
              <button
                type="button"
                aria-current={request.id === openId ? 'true' : undefined}
                onClick={() => onOpen(request.id)}
                className={`flex min-w-0 flex-1 items-center gap-2 rounded-lg border-0 px-2.5 py-1.5 text-left text-[12px] transition ${
                  request.id === openId
                    ? 'wb-row-active font-medium'
                    : 'bg-transparent text-wb-muted hover:bg-wb-elevated/70 hover:text-wb-text'
                }`}
              >
                <span className={`inline-flex w-12 flex-none items-center justify-center rounded px-1 py-0.5 font-mono text-[9px] font-semibold leading-tight tracking-tight ${methodBadgeClass(request.method)}`}>
                  {request.method}
                </span>
                <span className={`min-w-0 truncate ${requestNameIncludesMethod(request.name, request.method) ? 'font-mono text-[11.5px]' : ''}`}>
                  {stripLeadingMethodPrefix(request.name, request.method)}
                </span>
              </button>
              <RowMenu label={`Actions for ${request.name}`}>
                <MenuItem icon={Pencil} onSelect={() => onAction({ kind: 'rename-request', request })}>Rename</MenuItem>
                <MenuItem icon={Copy} onSelect={() => onAction({ kind: 'duplicate-request', request })}>Duplicate</MenuItem>
                <MenuItem icon={FolderInput} onSelect={() => onAction({ kind: 'move-request', request })}>Move to…</MenuItem>
                <MenuSeparator />
                <MenuItem tone="danger" icon={Trash2} onSelect={() => onAction({ kind: 'delete-request', request })}>Delete</MenuItem>
              </RowMenu>
            </li>
          ))}
          {node.folders.length === 0 && node.requests.length === 0 && (
            <li className="px-3 py-1 text-[11px] text-wb-dim">Empty</li>
          )}
        </ul>
      )}
    </li>
  );
}

/** Sleek 260px left IDE sidebar: Collections / History segmented toggle, filter, folder tree & subtle footer. */
export function SavedRequestsPanel({ state, openId, onOpen, onNew, onAction, onOpenPalette, history = [], onSelectHistory }: {
  state: LoadState;
  openId: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onAction: (action: PanelAction) => void;
  onOpenPalette?: () => void;
  history?: RecentRunItem[];
  onSelectHistory?: (item: RecentRunItem) => void;
}) {
  const [tab, setTab] = useState<'collections' | 'history'>('collections');
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [filter, setFilter] = useState('');
  const toggle = (id: string) => setCollapsed((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const roots = useMemo(() => (state.data ? buildTree(state.data) : []), [state.data]);
  const query = filter.trim().toLowerCase();
  const visibleRoots = useMemo(() => filterNodes(roots, query), [roots, query]);

  return (
    <aside
      aria-labelledby="saved-requests-title"
      className="flex h-full w-full flex-none flex-col border-b border-wb-line bg-wb-panel/75 backdrop-blur-md min-[860px]:w-[260px] min-[860px]:border-b-0 min-[860px]:border-r"
    >
      <h2 id="saved-requests-title" className="sr-only">Saved requests</h2>

      {/* Segmented Control: Collections / History */}
      <div className="p-3 pb-2">
        <div className="grid grid-cols-2 rounded-lg border border-wb-line bg-wb-obsidian p-0.5 text-[12px] font-medium">
          <button
            type="button"
            aria-pressed={tab === 'collections'}
            onClick={() => setTab('collections')}
            className="rounded-md border-0 bg-transparent py-1.5 text-wb-muted transition hover:text-wb-text aria-[pressed=true]:bg-wb-elevated aria-[pressed=true]:text-wb-text aria-[pressed=true]:shadow-sm"
          >
            Collections
          </button>
          <button
            type="button"
            aria-pressed={tab === 'history'}
            onClick={() => setTab('history')}
            className="rounded-md border-0 bg-transparent py-1.5 text-wb-muted transition hover:text-wb-text aria-[pressed=true]:bg-wb-elevated aria-[pressed=true]:text-wb-text aria-[pressed=true]:shadow-sm"
          >
            Recent
          </button>
        </div>
      </div>

      {/* Filter Search */}
      <div className="px-3 pb-2">
        <div className="relative">
          <Search size={13} aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-wb-dim" />
          <input
            type="search"
            aria-label="Filter endpoints"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter endpoints..."
            className="w-full rounded-lg border border-wb-line bg-wb-obsidian/80 py-1.5 pl-8 pr-7 text-[12px] text-wb-text outline-none transition placeholder:text-wb-dim focus:border-wb-accent/55"
          />
          {filter && (
            <button
              type="button"
              aria-label="Clear filter"
              onClick={() => setFilter('')}
              className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded border-0 bg-transparent text-wb-dim hover:text-wb-text"
            >
              <X size={12} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {tab === 'collections' ? (
        <nav aria-label="Saved requests" className="wb-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-3">
          {!state.data && !state.error && <Loading>Loading saved requests…</Loading>}
          {state.error && <LoadError what="saved requests" error={state.error} stale={state.stale} onRetry={() => void state.reload()} />}
          {state.data && roots.length === 0 && (
            <p className="m-0 px-3 py-8 text-center text-[12px] leading-relaxed text-wb-dim">
              Nothing saved yet. Save the request you are drafting to keep it for the team.
            </p>
          )}
          {state.data && roots.length > 0 && visibleRoots.length === 0 && (
            <p className="m-0 px-3 py-6 text-center text-[12px] text-wb-dim">No matching endpoints.</p>
          )}
          {visibleRoots.length > 0 && (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {visibleRoots.map((node) => (
                <FolderItem
                  key={node.id}
                  node={node}
                  openId={openId}
                  collapsed={collapsed}
                  searching={Boolean(query)}
                  onToggle={toggle}
                  onOpen={onOpen}
                  onAction={onAction}
                />
              ))}
            </ul>
          )}
        </nav>
      ) : (
        <div className="wb-scroll flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-3">
          {history.length === 0 ? (
            <p className="m-0 px-3 py-8 text-center text-[12px] leading-relaxed text-wb-dim">
              No requests recorded yet.
              <br />
              Press{' '}
              <kbd className="rounded border border-wb-line bg-wb-elevated px-1.5 py-0.5 font-mono text-[10px] text-wb-muted">⌘↵</kbd>
              {' '}to send.
            </p>
          ) : (
            history.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectHistory?.(item)}
                className="flex w-full items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-2 text-left text-[12px] transition hover:bg-wb-elevated"
              >
                <span className={`inline-flex w-12 flex-none items-center justify-center rounded px-1.5 py-0.5 font-mono text-[9.5px] font-semibold leading-tight ${methodBadgeClass(item.method)}`}>
                  {item.method}
                </span>
                <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-wb-muted">
                  {item.url.replace(/^https?:\/\//, '')}
                </span>
                <span className="flex-none font-mono text-[10px] text-wb-dim">{item.time}</span>
              </button>
            ))
          )}
        </div>
      )}

      {/* Subtle Sidebar Footer */}
      <div className="flex flex-none items-center justify-between gap-2 border-t border-wb-line px-3 py-2 text-[11px] text-wb-dim">
        <span className="flex items-center gap-1.5 truncate">
          <span className="size-1.5 flex-none rounded-full bg-wb-method-get" aria-hidden="true" />
          Workspace sync
        </span>
        <span className="flex flex-none items-center gap-1">
          <button
            type="button"
            title="New collection"
            aria-label="New collection"
            onClick={() => onAction({ kind: 'new-collection' })}
            className="flex size-6 items-center justify-center rounded-md border-0 bg-transparent text-wb-dim transition hover:bg-wb-hover hover:text-wb-text"
          >
            <FolderPlus size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            title="New request"
            aria-label="New request"
            onClick={onNew}
            className="flex size-6 items-center justify-center rounded-md border-0 bg-transparent text-wb-dim transition hover:bg-wb-hover hover:text-wb-text"
          >
            <Plus size={14} aria-hidden="true" />
          </button>
          {onOpenPalette && (
            <button
              type="button"
              onClick={onOpenPalette}
              className="rounded border-0 bg-transparent px-1 py-0.5 font-mono text-[10px] text-wb-dim transition hover:text-wb-text"
            >
              ⌘K
            </button>
          )}
        </span>
      </div>
    </aside>
  );
}
