import { Badge, Button, Card } from '@bhramastra/ui';
import { ChevronDown, ChevronRight, Folder } from 'lucide-react';
import { useState } from 'react';
import { buildTree, type FolderNode, type SavedTree } from '../../domain/savedRequests';
import { H2, LoadError, Loading } from '../../shared/layout';

interface LoadState {
  data: SavedTree | null;
  error: string | null;
  stale: boolean;
  reload: () => void | Promise<void>;
}

function FolderItem({ node, openId, collapsed, onToggle, onOpen }: {
  node: FolderNode;
  openId: string | null;
  collapsed: ReadonlySet<string>;
  onToggle: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  const expanded = !collapsed.has(node.id);
  const Chevron = expanded ? ChevronDown : ChevronRight;
  return (
    <li>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => onToggle(node.id)}
        className="flex w-full min-w-0 items-center gap-1.5 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left text-[13.5px] font-semibold text-text hover:bg-text/8"
      >
        <Chevron size={15} aria-hidden="true" className="flex-none" />
        <Folder size={15} aria-hidden="true" className="flex-none text-muted" />
        <span className="min-w-0 truncate">{node.name}</span>
      </button>
      {expanded && (
        <ul className="m-0 ml-3 flex list-none flex-col gap-0.5 border-l border-line p-0 pl-2">
          {node.folders.map((child) => (
            <FolderItem key={child.id} node={child} openId={openId} collapsed={collapsed} onToggle={onToggle} onOpen={onOpen} />
          ))}
          {node.requests.map((request) => (
            <li key={request.id}>
              <button
                type="button"
                aria-current={request.id === openId ? 'true' : undefined}
                onClick={() => onOpen(request.id)}
                className="flex w-full min-w-0 items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left text-[13.5px] text-text hover:bg-text/8 aria-[current=true]:bg-accent/14"
              >
                <Badge size="small" mono>{request.method}</Badge>
                <span className="min-w-0 truncate">{request.name}</span>
              </button>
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
export function SavedRequestsPanel({ state, openId, onOpen, onNew }: {
  state: LoadState;
  openId: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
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
      <nav aria-label="Saved requests" className="flex flex-col gap-3">
      {!state.data && !state.error && <Loading>Loading saved requests…</Loading>}
      {state.error && <LoadError what="saved requests" error={state.error} stale={state.stale} onRetry={() => void state.reload()} />}
      {state.data && roots.length === 0 && (
        <p className="m-0 text-[13px] text-muted">Nothing saved yet. Save the request you are drafting to keep it for the team.</p>
      )}
      {roots.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
          {roots.map((node) => (
            <FolderItem key={node.id} node={node} openId={openId} collapsed={collapsed} onToggle={toggle} onOpen={onOpen} />
          ))}
        </ul>
      )}
      </nav>
    </Card>
  );
}
