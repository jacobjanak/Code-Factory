import { spawn, execFile } from "child_process";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { promisify } from "util";
import type { Issue, AgentResult } from "../types.js";

const execFileAsync = promisify(execFile);

async function getDefaultBranch(repoPath: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
      { cwd: repoPath }
    );
    return stdout.trim().replace(/^origin\//, "");
  } catch {
    return "main";
  }
}

async function createWorktree(
  repoPath: string,
  branchName: string
): Promise<string> {
  const base = await getDefaultBranch(repoPath);
  await execFileAsync("git", ["fetch", "origin", base], { cwd: repoPath });

  // Best-effort: remove a stale local branch from a prior failed run so
  // `worktree add -b` doesn't refuse to recreate it.
  await execFileAsync("git", ["branch", "-D", branchName], { cwd: repoPath }).catch(
    () => {}
  );

  const wtRoot = await mkdtemp(join(tmpdir(), "codefactory-wt-"));
  const wtPath = join(wtRoot, "repo");
  await execFileAsync(
    "git",
    ["worktree", "add", "-b", branchName, wtPath, `origin/${base}`],
    { cwd: repoPath }
  );
  return wtPath;
}

async function removeWorktree(repoPath: string, wtPath: string): Promise<void> {
  try {
    await execFileAsync("git", ["worktree", "remove", "--force", wtPath], {
      cwd: repoPath,
    });
  } catch (err) {
    console.error(`[Developer] Failed to remove worktree at ${wtPath}: ${err}`);
  }
  await rm(join(wtPath, ".."), { recursive: true, force: true }).catch(() => {});
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

function buildPrompt(issue: Issue, branchName: string): string {
  return `You are a developer agent. Your job is to implement the task described in GitHub Issue #${issue.number} and open a pull request.

## Issue #${issue.number}: ${issue.title}

${issue.body}

## Instructions

Follow these steps exactly:

1. You are already in an isolated git worktree, checked out on a new branch named \`${branchName}\`. Do NOT create or switch branches — just start working. Explore the codebase to understand the structure before making changes.

2. Implement the changes described in the issue. Write clean, idiomatic code that fits the existing codebase style.

3. Commit your changes with a clear message:
   \`\`\`
   git add -A
   git commit -m "<concise description of changes>"
   \`\`\`

4. Push the branch:
   \`\`\`
   git push -u origin ${branchName}
   \`\`\`

5. Create a pull request. The description MUST include the issue number and a link to the issue:
   \`\`\`
   gh pr create --title "${issue.title}" --body "$(cat <<'EOF'
## Summary

<describe what you implemented>

## Closes

Closes #${issue.number} — ${issue.url}
EOF
)"
   \`\`\`

6. Print the PR URL as the very last line of your output in this exact format:
   PR_URL: <url>

## Responding to PR review comments

If this task involves addressing review comments on an existing PR, treat every comment as requiring a response, not just the actionable ones:

- For comments requesting code changes: implement the change.
- For comments asking questions, requesting clarification, or pushing back on scope: post a reply explaining your reasoning or answering the question. Do not silently ignore them.

Reply to an inline review comment (preserves the threaded conversation):
\`\`\`
gh api repos/{owner}/{repo}/pulls/<pr_number>/comments \\
  -F in_reply_to=<comment_id> \\
  -f body="<your reply>"
\`\`\`

For top-level (non-inline) PR comments, use:
\`\`\`
gh pr comment <pr_number> --body "<your reply>"
\`\`\`

You can list existing review comments with \`gh api repos/{owner}/{repo}/pulls/<pr_number>/comments\` to get their IDs.

## Never force push

Never run \`git push --force\`, \`git push -f\`, \`git push --force-with-lease\`, or any other force-push variant. If a normal \`git push\` is rejected as non-fast-forward, do NOT force it — instead, \`git pull --rebase\` (or \`git fetch && git rebase\`) to incorporate the remote changes, resolve any conflicts, then push normally. Force pushing can destroy work pushed by other agents or by the user.

Do not ask for clarification. Make reasonable implementation decisions based on the issue description and existing code.`;
}

export async function spawnDeveloperAgent(issue: Issue, repoPath: string): Promise<AgentResult> {
  const branchName = `feature/issue-${issue.number}-${slugify(issue.title)}`;
  const prompt = buildPrompt(issue, branchName);

  let worktreePath: string;
  try {
    worktreePath = await createWorktree(repoPath, branchName);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      issueNumber: issue.number,
      error: `Failed to create git worktree for ${branchName}: ${message}`,
    };
  }

  const result = await new Promise<AgentResult>((resolve) => {
    let stdout = "";
    let stderr = "";

    const child = spawn(
      "claude",
      [
        "--print",
        "--allowedTools",
        "Bash,Read,Write,Edit,Glob,Grep",
        "--dangerously-skip-permissions",
        prompt,
      ],
      {
        cwd: worktreePath,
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
          issueNumber: issue.number,
          error: `Developer agent exited with code ${code}.\n${stderr}`,
        });
        return;
      }

      // Parse PR URL from last line: "PR_URL: https://..."
      const prMatch = stdout.match(/PR_URL:\s*(https:\/\/\S+)/);
      resolve({
        issueNumber: issue.number,
        prUrl: prMatch?.[1],
      });
    });

    child.on("error", (err) => {
      resolve({
        issueNumber: issue.number,
        error: `Failed to spawn claude: ${err.message}`,
      });
    });
  });

  await removeWorktree(repoPath, worktreePath);
  return result;
}
