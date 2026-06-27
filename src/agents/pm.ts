import Anthropic from "@anthropic-ai/sdk";
import { readFile } from "fs/promises";
import { resolve, relative, isAbsolute } from "path";
import { ANTHROPIC_API_KEY, REPO_PATH } from "../config.js";
import { createIssue, listIssues } from "../github/issues.js";
import { getPRForIssue } from "../github/prs.js";
import { spawnDeveloperAgent } from "./developer.js";
import { spawnReviewerAgent } from "./reviewer.js";
import { listOpenPRs } from "../github/prs.js";

const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY });

const SYSTEM_PROMPT = `You are a Project Manager agent for a software development team. You help users ship features by coordinating developer agents.

When a user gives you a task or feature request, you should:
1. Analyze whether it can be done as a single task or should be split into multiple sub-tasks.
2. For each task, use the \`create_issue\` tool to create a GitHub Issue with a clear title and detailed description.
3. After creating each issue, use the \`spawn_developer\` tool to assign a developer agent to implement it.
4. Once all developers have been spawned, report back with a summary of the issues created and PRs opened.

Guidelines for splitting tasks:
- Keep tasks small and independently deliverable (can be reviewed in a single PR).
- Split when tasks touch different parts of the codebase or have different concerns.
- Don't over-split: 2-4 tasks is typical; only split further for genuinely large features.

Guidelines for issue descriptions:
- Be specific about what needs to be implemented.
- Include acceptance criteria (what "done" looks like).
- Reference relevant files or patterns if you know them.
- The developer agent will read this as their only brief.

You may also use \`list_issues\` to check the current state of work in the repository, and \`list_prs\` to see open pull requests. Use \`spawn_reviewer\` to assign a reviewer agent to a pull request. Use \`read_file\` to read files in the repository before writing issue descriptions — this helps you reference real code, existing patterns, and accurate file paths.`;

const tools: Anthropic.Tool[] = [
  {
    name: "create_issue",
    description: "Create a GitHub Issue for a task. Returns the issue number and URL.",
    input_schema: {
      type: "object" as const,
      properties: {
        title: {
          type: "string",
          description: "Short, imperative title for the issue (e.g. 'Add health check endpoint')",
        },
        body: {
          type: "string",
          description:
            "Detailed description of the task. Include context, requirements, and acceptance criteria.",
        },
      },
      required: ["title", "body"],
    },
  },
  {
    name: "spawn_developer",
    description:
      "Spawn a developer agent to implement a GitHub Issue. The agent will create a branch, write code, and open a PR.",
    input_schema: {
      type: "object" as const,
      properties: {
        issue_number: {
          type: "number",
          description: "The GitHub Issue number to implement",
        },
        issue_title: {
          type: "string",
          description: "The issue title",
        },
        issue_body: {
          type: "string",
          description: "The full issue body",
        },
      },
      required: ["issue_number", "issue_title", "issue_body"],
    },
  },
  {
    name: "list_issues",
    description:
      "List open GitHub Issues and their linked PR status. Use this to check current project state.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "list_prs",
    description: "List open pull requests in the repository.",
    input_schema: {
      type: "object" as const,
      properties: {},
      required: [],
    },
  },
  {
    name: "spawn_reviewer",
    description:
      "Spawn a reviewer agent to review an open pull request and post a GitHub review.",
    input_schema: {
      type: "object" as const,
      properties: {
        pr_number: {
          type: "number",
          description: "The pull request number to review",
        },
        pr_title: {
          type: "string",
          description: "The pull request title",
        },
        pr_url: {
          type: "string",
          description: "The pull request URL",
        },
      },
      required: ["pr_number", "pr_title", "pr_url"],
    },
  },
  {
    name: "read_file",
    description:
      "Read the contents of a file within the repository. Use this to understand existing code before writing issue descriptions.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: {
          type: "string",
          description:
            "Path to the file, relative to the repository root (e.g. 'src/index.ts')",
        },
      },
      required: ["path"],
    },
  },
];

async function handleToolCall(
  toolName: string,
  toolInput: Record<string, unknown>
): Promise<string> {
  if (toolName === "create_issue") {
    const { title, body } = toolInput as { title: string; body: string };
    console.log(`\n[PM] Creating issue: "${title}"...`);
    const issue = await createIssue(title, body);
    console.log(`[PM] Issue #${issue.number} created: ${issue.url}`);
    return JSON.stringify({ number: issue.number, url: issue.url, title: issue.title });
  }

  if (toolName === "spawn_developer") {
    const { issue_number, issue_title, issue_body } = toolInput as {
      issue_number: number;
      issue_title: string;
      issue_body: string;
    };
    console.log(`\n[PM] Spawning developer agent for Issue #${issue_number}...`);
    const result = await spawnDeveloperAgent(
      { number: issue_number, title: issue_title, body: issue_body, url: "", state: "open" },
      REPO_PATH
    );
    if (result.error) {
      console.error(`[PM] Developer agent failed: ${result.error}`);
      return JSON.stringify({ error: result.error });
    }
    console.log(`[PM] PR created: ${result.prUrl}`);
    return JSON.stringify({ prUrl: result.prUrl });
  }

  if (toolName === "list_issues") {
    const issues = await listIssues("open");
    const issuesWithPRs = await Promise.all(
      issues.map(async (issue) => {
        const pr = await getPRForIssue(issue.number);
        return { ...issue, pr: pr ? { url: pr.url, state: pr.state } : null };
      })
    );
    return JSON.stringify(issuesWithPRs);
  }

  if (toolName === "list_prs") {
    const prs = await listOpenPRs();
    return JSON.stringify(prs);
  }

  if (toolName === "spawn_reviewer") {
    const { pr_number, pr_title, pr_url } = toolInput as {
      pr_number: number;
      pr_title: string;
      pr_url: string;
    };
    console.log(`\n[PM] Spawning reviewer agent for PR #${pr_number}...`);
    const result = await spawnReviewerAgent(
      { number: pr_number, title: pr_title, url: pr_url, state: "open" },
      REPO_PATH
    );
    if (result.error) {
      console.error(`[PM] Reviewer agent failed: ${result.error}`);
      return JSON.stringify({ error: result.error });
    }
    console.log(`[PM] Review posted: ${result.outcome}`);
    return JSON.stringify({ outcome: result.outcome, prUrl: result.prUrl });
  }

  if (toolName === "read_file") {
    const { path: filePath } = toolInput as { path: string };
    const absPath = resolve(REPO_PATH, filePath);
    // Ensure the resolved path stays within REPO_PATH
    const rel = relative(REPO_PATH, absPath);
    if (rel.startsWith("..") || isAbsolute(rel)) {
      return JSON.stringify({ error: "Access denied: path is outside the repository" });
    }
    try {
      const contents = await readFile(absPath, "utf-8");
      return JSON.stringify({ path: filePath, contents });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return JSON.stringify({ error: message });
    }
  }

  throw new Error(`Unknown tool: ${toolName}`);
}

export async function runPMAgent(userMessage: string): Promise<void> {
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: userMessage }];

  console.log("\n[PM] Analyzing request...\n");

  while (true) {
    const response = await client.messages.create({
      model: "claude-opus-4-5",
      max_tokens: 8096,
      system: SYSTEM_PROMPT,
      tools,
      messages,
    });

    // Collect text output to print
    for (const block of response.content) {
      if (block.type === "text" && block.text) {
        process.stdout.write(block.text);
      }
    }

    if (response.stop_reason === "end_turn") {
      console.log("\n");
      break;
    }

    if (response.stop_reason === "tool_use") {
      const toolUseBlocks = response.content.filter(
        (block): block is Anthropic.ToolUseBlock => block.type === "tool_use"
      );

      // Add assistant response to messages
      messages.push({ role: "assistant", content: response.content });

      // Execute all tool calls and collect results
      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      for (const toolUse of toolUseBlocks) {
        const result = await handleToolCall(
          toolUse.name,
          toolUse.input as Record<string, unknown>
        );
        toolResults.push({
          type: "tool_result",
          tool_use_id: toolUse.id,
          content: result,
        });
      }

      messages.push({ role: "user", content: toolResults });
      continue;
    }

    break;
  }
}
