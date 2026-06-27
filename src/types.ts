export interface Task {
  title: string;
  body: string;
  issueNumber?: number;
}

export interface Issue {
  number: number;
  title: string;
  body: string;
  url: string;
  state: "open" | "closed";
}

export interface PullRequest {
  number: number;
  title: string;
  url: string;
  state: "open" | "closed" | "merged";
  linkedIssueNumber?: number;
}

export interface AgentResult {
  issueNumber: number;
  prUrl?: string;
  error?: string;
}
