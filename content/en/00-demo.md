---
layout: demo
title: How does OpenCode 2.x maintain LLM context?
tagline: Start with the 3-minute overview, try two hands-on demos, then explore the deep-dive chapters of the context module.
---
# How does OpenCode 2.x maintain LLM context?

## Remember 4 sentences

- Every step re-reads history instead of relying on a long in-memory array
- Compaction never deletes history; it only appends a new starting point
- Instruction changes are appended only, never rewrite the cached prefix
- Cache first: compaction reuses the existing prefix whenever possible

## Understand one request in five steps

:::widget pipeline

## Try it: window budget

:::widget budget

## Try it: compaction process

:::widget compaction

## Prefix and undo

:::widget prefix

## Subagents

:::widget subagent

## Find answers by question

:::widget scenarios

## Deep-dive chapters

The deep-dive chapters show card summaries by default, with source-level details behind "Details". Clicking a card or "Continue reading" in a demo jumps straight to the matching spot in the current page; you can also click "Side-by-side" to put the demo and chapters next to each other, each side remembering its own scroll position; each section footer can jump back to the demo.
