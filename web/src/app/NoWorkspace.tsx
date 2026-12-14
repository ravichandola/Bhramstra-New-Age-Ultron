import { Button, Card } from '@bhramastra/ui';
import { useServices } from '../application/services';
import { ROLE_LABEL, type Me, type Workspace } from '../domain/workspace';
import { Centered } from '../shared/layout';

export function NoWorkspace({ workspaces, me, error, onOpenCases }: {
  workspaces: Workspace[];
  me: Me;
  error: string | null;
  onOpenCases: () => void;
}) {
  const { auth } = useServices();
  return (
    <Centered>
      <Card className="w-full max-w-[400px]">
        <h1 className="m-0 text-[24px] font-bold leading-[1.1]">No workspace to manage</h1>
        <p className="m-0 text-muted">
          {error ?? (workspaces.length
            ? `You are a ${workspaces.map((w) => `${ROLE_LABEL[w.role].toLowerCase()} in ${w.name}`).join(', ')}. The Admin Console is for owners and admins; ask yours to change your role.`
            : 'You are not in a workspace yet. Open the Bhramastra extension and choose Create a team workspace from the account menu, or ask an admin to invite you.')}
        </p>
        <div className="flex flex-wrap gap-2">
          {workspaces.length > 0 && (
            <Button variant="primary" onClick={onOpenCases}>Open Test cases</Button>
          )}
          <Button onClick={() => void auth.signOut()}>Sign out ({me.email})</Button>
        </div>
      </Card>
    </Centered>
  );
}
