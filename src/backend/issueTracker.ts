import { createIssueTracker } from '../issues/tracker';
import { supabase } from './supabase';

export const supabaseJiraTracker = createIssueTracker((body) => supabase().functions.invoke('jira', { body }));
