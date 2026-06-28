#!/usr/bin/env tsx
import { Command } from "commander";
import * as readline from "readline";
import type Anthropic from "@anthropic-ai/sdk";
import { runPMAgent } from "./agents/pm.js";
import { spawnReviewerAgent } from "./agents/reviewer.js";
import { listOpenPRs } from "./github/prs.js";

const program = new Command();

program
  .name("codefactory")
  .description("Claude orchestration framework — describe a task, get a PR")
  .version("0.1.0");

program.action(async () => {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  console.log(
    "CodeFactory — describe a task for the project manager agent and press Enter. /clear to reset context, Ctrl+C to exit.\n"
  );

  let messages: Anthropic.MessageParam[] = [];

  const ask = () => {
    rl.question("> ", async (input) => {
      const task = input.trim();
      if (!task) {
        ask();
        return;
      }
      if (task === "/clear") {
        messages = [];
        console.log("[PM] Context cleared.\n");
        ask();
        return;
      }
      await runPMAgent(task, messages);
      ask();
    });
  };

  ask();
});

program
  .command("review [pr-number]")
  .description("Spawn a reviewer agent for a pull request (or pick from open PRs)")
  .action(async (prNumberArg?: string) => {
    const { REPO_PATH } = await import("./config.js");

    let prNumber: number;

    if (prNumberArg) {
      prNumber = parseInt(prNumberArg, 10);
      if (isNaN(prNumber)) {
        console.error("Invalid PR number.");
        process.exit(1);
      }
    } else {
      const openPRs = await listOpenPRs();
      if (openPRs.length === 0) {
        console.log("No open pull requests found.");
        return;
      }
      console.log("\nOpen pull requests:");
      openPRs.forEach((pr) => console.log(`  #${pr.number}  ${pr.title}  ${pr.url}`));
      console.log();

      if (openPRs.length === 1) {
        prNumber = openPRs[0].number;
        console.log(`Reviewing the only open PR: #${prNumber}`);
      } else {
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        prNumber = await new Promise<number>((res) => {
          rl.question("Enter PR number to review: ", (input) => {
            rl.close();
            res(parseInt(input.trim(), 10));
          });
        });
        if (isNaN(prNumber)) {
          console.error("Invalid PR number.");
          process.exit(1);
        }
      }
    }

    const openPRs = await listOpenPRs();
    const pr = openPRs.find((p) => p.number === prNumber);
    if (!pr) {
      console.error(`PR #${prNumber} not found in open pull requests.`);
      process.exit(1);
    }

    console.log(`\n[Reviewer] Reviewing PR #${pr.number}: ${pr.title}\n`);
    const result = await spawnReviewerAgent(pr, REPO_PATH);

    if (result.error) {
      console.error(`\n[Reviewer] Error: ${result.error}`);
      process.exit(1);
    }

    console.log(`\n[Reviewer] Done. Outcome: ${result.outcome}`);
  });

program.parse();
