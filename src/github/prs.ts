import { Octokit } from "@octokit/rest";
import { GITHUB_TOKEN, GITHUB_OWNER, GITHUB_REPO } from "../config.js";
import type { PullRequest } from "../types.js";

const octokit = new Octokit({ auth: GITHUB_TOKEN });

export async function getPRForIssue(issueNumber: number): Promise<PullRequest | null> {
  const { data } = await octokit.pulls.list({
    owner: GITHUB_OWNER,
    repo: GITHUB_REPO,
    state: "all",
    per_page: 100,
  });

  const pattern = new RegExp(`(closes|fixes|resolves)\\s+#${issueNumber}\\b`, "i");

  for (const pr of data) {
    if (pr.body && pattern.test(pr.body)) {
      return {
        number: pr.number,
        title: pr.title,
        url: pr.html_url,
        state: pr.merged_at ? "merged" : (pr.state as "open" | "closed"),
        linkedIssueNumber: issueNumber,
      };
    }
  }

  return null;
}

export async function listOpenPRs(): Promise<PullRequest[]> {
  const { data } = await octokit.pulls.list({
    owner: GITHUB_OWNER,
    repo: GITHUB_REPO,
    state: "open",
    per_page: 50,
  });

  return data.map((pr) => ({
    number: pr.number,
    title: pr.title,
    url: pr.html_url,
    state: "open" as const,
  }));
}
