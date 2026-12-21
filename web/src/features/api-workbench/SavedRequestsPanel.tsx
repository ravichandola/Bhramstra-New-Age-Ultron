import { Badge, Button, Card, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from '@bhramastra/ui';
import { ChevronDown, ChevronRight, Copy, Folder, FolderInput, FolderPlus, MoreVertical, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { buildTree, type FolderNode, type SavedRequestSummary, type SavedTree } from '../../domain/savedRequests';
import { H2, LoadError, Loading } from '../../shared/layout';

/** What a row's menu asks for. The page decides how each one is done. */
export type PanelAction =
  | { kind: 'new-collection' }
  | { kind: 'new-folder'; folder: FolderNode }
  | { kind: 'rename-folder'; folder: FolderNode }
  | { kind: 'delete-folder'; folder: FolderNode }
  | { kind: 'rename-request'; request: SavedRequestSummary }
  | { kind: 'duplicate-request'; request: SavedRequestSummary }
  | { kind: 'move-request'; request: SavedRequestSummary }
  | { kind: 'delete-request'; request: SavedRequestSummary };

const MENU_BUTTON =
  'flex size-8 flex-none items-center justify-center rounded-lg border-0 bg-transparent text-muted hover:bg-text/8 hover:text-text';

function RowMenu({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Menu>
      <MenuTrigger asChild>
        <button type="button" aria-label={label} className={MENU_BUTTON}><MoreVertical size={16} aria-hidden="true" /></button>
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

function FolderItem({ node, openId, collapsed, onToggle, onOpen, onAction }: {
  node: FolderNode;
  openId: string | null;
  collapsed: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onOpen: (id: string) => void;
  onAction: (action: PanelAction) => void;
}) {
  const expanded = !collapsed.has(node.id);
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <li>
      <div className="flex items-center">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => onToggle(node.id)}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left text-[13.5px] font-semibold text-text hover:bg-text/8"
        >
          <Chevron size={15} aria-hidden="true" className="flex-none" />
          <Folder size={15} aria-hidden="true" className="flex-none text-muted" />
          <span className="min-w-0 truncate">{node.name}</span>
        </button>
        <RowMenu label={`Actions for ${node.name}`}>
          {node.depth < 6 && <MenuItem icon={FolderPlus} onSelect={() => onAction({ kind: 'new-folder', folder: node })}>New folder inside</MenuItem>}
          <MenuItem icon={Pencil} onSelect={() => onAction({ kind: 'rename-folder', folder: node })}>Rename</MenuItem>
          <MenuSeparator />
          <MenuItem tone="danger" icon={Trash2} onSelect={() => onAction({ kind: 'delete-folder', folder: node })}>Delete</MenuItem>
        </RowMenu>
      </div>
      {expanded && (
        <ul className="m-0 ml-3 flex list-none flex-col gap-0.5 border-l border-line p-0 pl-2">
          {node.folders.map((child) => (
            <FolderItem key={child.id} node={child} openId={openId} collapsed={collapsed} onToggle={onToggle} onOpen={onOpen} onAction={onAction} />
          ))}
          {node.requests.map((request) => (
            <li key={request.id} className="flex items-center">
              <button
                type="button"
                aria-current={request.id === openId ? 'true' : undefined}
                onClick={() => onOpen(request.id)}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left text-[13.5px] text-text hover:bg-text/8 aria-[current=true]:bg-accent/14"
              >
                <Badge size="small" mono>{request.method}</Badge>
                <span className="min-w-0 truncate">{request.name}</span>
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
            <li className="px-2 py-1 text-[12.5px] text-muted">Empty</li>
          )}
        </ul>
      )}
    </li>
  );
}

/** The saved requests of the workspace, by collection and folder. Picking one opens it in the editor. */
export function SavedRequestsPanel({ state, openId, onOpen, onNew, onAction }: {
  state: LoadState;
  openId: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  onAction: (action: PanelAction) => void;
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string) => setCollapsed((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const roots = state.data ? buildTree(state.data) : [];

  return (
    <Card as="section" aria-labelledby="saved-requests-title" className="!gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 id="saved-requests-title" className={H2}>Saved requests</h2>
        <Button size="small" onClick={onNew}>New request</Button>
      </div>
      <Button size="small" onClick={() => onAction({ kind: 'new-collection' })}>New collection</Button>
      <nav aria-label="Saved requests" className="flex flex-col gap-3">
      {!state.data && !state.error && <Loading>Loading saved requests…</Loading>}
      {state.error && <LoadError what="saved requests" error={state.error} stale={state.stale} onRetry={() => void state.reload()} />}
      {state.data && roots.length === 0 && (
        <p className="m-0 text-[13px] text-muted">Nothing saved yet. Save the request you are drafting to keep it for the team.</p>
      )}
      {roots.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {roots.map((node) => (
            <FolderItem key={node.id} node={node} openId={openId} collapsed={collapsed} onToggle={toggle} onOpen={onOpen} onAction={onAction} />
          ))}
        </ul>
      )}
      </nav>
    </Card>
  );
}
