import { config } from "dotenv";
import { resolve } from "path";
import { fileURLToPath } from "url";
import { dirname } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(__dirname, "../.env") });

function require_env(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const ANTHROPIC_API_KEY = require_env("ANTHROPIC_API_KEY");
export const GITHUB_TOKEN = require_env("GITHUB_TOKEN");
export const GITHUB_OWNER = require_env("GITHUB_OWNER");
export const GITHUB_REPO = require_env("GITHUB_REPO");
export const REPO_PATH = require_env("REPO_PATH");
