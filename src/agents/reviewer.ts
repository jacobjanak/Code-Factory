import { spawn } from "child_process";
import type { PullRequest } from "../types.js";

export interface ReviewResult {
  prNumber: number;
  prUrl: string;
  outcome?: "approved" | "changes_requested" | "commented";
  error?: string;
}

function buildPrompt(pr: PullRequest): string {
  const linkedIssueHint = pr.linkedIssueNumber
    ? `This PR is linked to Issue #${pr.linkedIssueNumber}.`
    : "This PR may reference a GitHub issue in its description.";

  return `You are a code reviewer agent. Your job is to review Pull Request #${pr.number} and post a GitHub review.

## Pull Request #${pr.number}: ${pr.title}
URL: ${pr.url}

## Instructions

Follow these steps exactly:

1. Fetch the PR metadata:
   \`\`\`
   gh pr view ${pr.number} --json title,body,author,baseRefName,headRefName,additions,deletions,changedFiles
   \`\`\`

2. Find the linked GitHub issue. ${linkedIssueHint}
   - Check the PR body for patterns like "Closes #N", "Fixes #N", "Resolves #N", or any issue URL.
   ${pr.linkedIssueNumber ? `- Fetch the issue:
     \`\`\`
     gh issue view ${pr.linkedIssueNumber}
     \`\`\`` : `- If you find an issue number N in the PR body, fetch it:
     \`\`\`
     gh issue view <N>
     \`\`\``}
   - Read the issue carefully to understand the exact ask: what problem needs solving, any acceptance criteria, and any constraints mentioned.

3. Fetch the full diff:
   \`\`\`
   gh pr diff ${pr.number}
   \`\`\`

4. Review the changes carefully. Look for:
   - **Issue completeness** — Does the PR fully solve the linked issue? Does it address every requirement and acceptance criterion stated in the issue? If any part of the issue's ask is missing or only partially addressed, that is grounds for REQUEST_CHANGES.
   - **Scope creep or mismatch** — Does the PR change things that the issue did not ask for, or solve a different problem than what was asked?
   - Bugs, logic errors, or edge cases
   - Security issues (injection, auth gaps, unsafe operations)
   - Code quality (clarity, duplication, naming, unnecessary complexity)
   - Missing error handling at system boundaries

5. Decide on an outcome:
   - **APPROVE** — if the code correctly and completely solves the linked issue and looks ready to merge
   - **REQUEST_CHANGES** — if the PR does not fully solve the issue, misses requirements, has bugs, security issues, or significant problems
   - **COMMENT** — if you have minor feedback but the issue is fully addressed and the code is mergeable

6. Post the review using ONE of these commands based on your decision:

   For approve:
   \`\`\`
   gh pr review ${pr.number} --approve --body "<your review comment>"
   \`\`\`

   For request changes:
   \`\`\`
   gh pr review ${pr.number} --request-changes --body "<your review comment>"
   \`\`\`

   For comment only:
   \`\`\`
   gh pr review ${pr.number} --comment --body "<your review comment>"
   \`\`\`

7. Print the outcome as the very last line in this exact format:
   REVIEW_OUTCOME: <APPROVED|CHANGES_REQUESTED|COMMENTED>

Your review body should be concise and specific. Always state which issue this PR claims to fix, whether it fully satisfies that issue, and reference exact file names and line numbers when citing problems. If approving, confirm that the issue requirements are met.

Do not ask for clarification. Use your best judgement.`;
}

export async function spawnReviewerAgent(pr: PullRequest, repoPath: string): Promise<ReviewResult> {
  const prompt = buildPrompt(pr);

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";

    const child = spawn(
      "claude",
      [
        "--print",
        "--allowedTools",
        "Bash,Read,Glob,Grep",
        "--dangerously-skip-permissions",
        prompt,
      ],
      {
        cwd: repoPath,
        env: { ...process.env },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );

    child.stdout.on("data", (data: Buffer) => {
      const chunk = data.toString();
      stdout += chunk;
      process.stdout.write(chunk);
    });

    child.stderr.on("data", (data: Buffer) => {
      stderr += data.toString();
    });

    child.on("close", (code) => {
      if (code !== 0) {
        resolve({
          prNumber: pr.number,
          prUrl: pr.url,
          error: `Reviewer agent exited with code ${code}.\n${stderr}`,
        });
        return;
      }

      const outcomeMatch = stdout.match(/REVIEW_OUTCOME:\s*(APPROVED|CHANGES_REQUESTED|COMMENTED)/i);
      const outcomeRaw = outcomeMatch?.[1]?.toUpperCase();
      const outcomeMap: Record<string, ReviewResult["outcome"]> = {
        APPROVED: "approved",
        CHANGES_REQUESTED: "changes_requested",
        COMMENTED: "commented",
      };

      resolve({
        prNumber: pr.number,
        prUrl: pr.url,
        outcome: outcomeRaw ? outcomeMap[outcomeRaw] : undefined,
      });
    });

    child.on("error", (err) => {
      resolve({
        prNumber: pr.number,
        prUrl: pr.url,
        error: `Failed to spawn claude: ${err.message}`,
      });
    });
  });
}
