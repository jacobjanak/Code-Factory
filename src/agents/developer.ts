import { spawn } from "child_process";
import type { Issue, AgentResult } from "../types.js";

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

1. You are already in the correct repository directory. Explore the codebase to understand the structure before making changes.

2. Create a new branch:
   \`\`\`
   git checkout -b ${branchName}
   \`\`\`

3. Implement the changes described in the issue. Write clean, idiomatic code that fits the existing codebase style.

4. Commit your changes with a clear message:
   \`\`\`
   git add -A
   git commit -m "<concise description of changes>"
   \`\`\`

5. Push the branch:
   \`\`\`
   git push -u origin ${branchName}
   \`\`\`

6. Create a pull request. The description MUST include the issue number and a link to the issue:
   \`\`\`
   gh pr create --title "${issue.title}" --body "$(cat <<'EOF'
## Summary

<describe what you implemented>

## Closes

Closes #${issue.number} — ${issue.url}
EOF
)"
   \`\`\`

7. Print the PR URL as the very last line of your output in this exact format:
   PR_URL: <url>

Do not ask for clarification. Make reasonable implementation decisions based on the issue description and existing code.`;
}

export async function spawnDeveloperAgent(issue: Issue, repoPath: string): Promise<AgentResult> {
  const branchName = `feature/issue-${issue.number}-${slugify(issue.title)}`;
  const prompt = buildPrompt(issue, branchName);

  return new Promise((resolve) => {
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
}
