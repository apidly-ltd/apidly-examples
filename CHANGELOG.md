# Changelog

All notable changes to this project are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
This project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

- Example 07 (GitHub Actions): the cleanup step also cancels a launch that still waits for review, which could otherwise start a server after the job ended; it installs CLI 0.1.89.
- Added example 24 (chat command GPU bot): `/gpu start` and `/gpu stop` for Discord or Slack on a key with a monthly spending limit, with stop rules and a price lock on every server and offline tests.
- Added example 12 (agent spend governance): a Node agent that launches a GPU server through `apidly-mcp` under a spend policy (allowlist, dry-run price check, approval threshold, JSONL audit log, watchdog and cleanup) with Apidly-side limits (scoped key with a monthly spending limit, `--max-hourly-usd`, price lock, server auto-stop), an offline mock and tests run by `scripts/check.sh`.
- Added examples 09 (Ollama server) and 10 (ComfyUI with a volume), matching the Ollama and ComfyUI guides.

## [0.1.0] - 2026-12-04

- First tagged version: eight examples (CLI, JavaScript and Python SDKs, serverless endpoint, MCP server, Terraform, GitHub Actions, budget guard), Postman and Bruno collections, CI, CodeQL and OpenSSF Scorecard workflows.
- No security vulnerabilities fixed in this release.
