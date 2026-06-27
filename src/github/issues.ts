import { Octokit } from "@octokit/rest";
import { GITHUB_TOKEN, GITHUB_OWNER, GITHUB_REPO } from "../config.js";
import type { Issue } from "../types.js";

const octokit = new Octokit({ auth: GITHUB_TOKEN });

export async function createIssue(title: string, body: string): Promise<Issue> {
  const { data } = await octokit.issues.create({
    owner: GITHUB_OWNER,
    repo: GITHUB_REPO,
    title,
    body,
  });

  return {
    number: data.number,
    title: data.title,
    body: data.body ?? "",
    url: data.html_url,
    state: data.state as "open" | "closed",
  };
}

export async function listIssues(state: "open" | "closed" | "all" = "open"): Promise<Issue[]> {
  const { data } = await octokit.issues.listForRepo({
    owner: GITHUB_OWNER,
    repo: GITHUB_REPO,
    state,
    per_page: 50,
  });

  // Filter out pull requests (GitHub API returns PRs in issues endpoint)
  return data
    .filter((item) => !item.pull_request)
    .map((item) => ({
      number: item.number,
      title: item.title,
      body: item.body ?? "",
      url: item.html_url,
      state: item.state as "open" | "closed",
    }));
}

export async function closeIssue(issueNumber: number): Promise<void> {
  await octokit.issues.update({
    owner: GITHUB_OWNER,
    repo: GITHUB_REPO,
    issue_number: issueNumber,
    state: "closed",
  });
}
