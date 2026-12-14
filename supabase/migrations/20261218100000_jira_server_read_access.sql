-- The jira and mcp functions read these two tables with the service role. The project does not grant that by
-- itself, so without this every person looked like a non-member.
-- Run this after 20261218090000_jira_app_credentials.sql.

grant select on public.workspace_members, public.jira_issue_links to service_role;
