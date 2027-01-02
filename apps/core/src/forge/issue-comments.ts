import type { ForgeIssue } from '@emberline/protocol';
import type { ImportedIssue } from '../tickets/issue-mapping.js';
import { type ForgeTarget, type IssuesClient, RateLimitError } from './issues.js';

/**
 * The issue with the comments below it. `trusted`: only those of people it accepts, for an issue whose
 * task may start before anybody has read it. Comments that cannot be read do not keep the issue away.
 */
export async function withComments(
  client: IssuesClient,
  target: ForgeTarget,
  issue: ForgeIssue,
  trusted?: (author: string | null) => boolean,
): Promise<ImportedIssue> {
  if (issue.commentCount === 0) return issue;
  try {
    const all = await client.comments(target, issue.number);
    const comments = trusted ? all.filter((comment) => trusted(comment.author)) : all;
    return { ...issue, comments, leftOut: all.length - comments.length };
  } catch (error) {
    if (error instanceof RateLimitError) throw error;
    return { ...issue, comments: null };
  }
}
