---
description: Independent semantic review of the change's new/changed source and spec comments against the project comment guidelines.
argument-hint: "[optional paths to scope; default = all changed source and spec files]"
allowed-tools: Agent, Bash(git diff:*), Read
---

Run an explicit, end-of-change comment-guideline review.

Dispatch a fresh general-purpose subagent (Agent tool) with the task below, so
the reviewer is independent of whoever wrote the comments. Then relay the
reviewer's verdict and, only if it reports failures, ask whether to apply the
fixes.

Subagent task:

----
You are an independent comment reviewer. Do NOT edit any files; only read and report.

1. Collect the change's diff (changed lines only), working tree vs HEAD:
   `git diff -U0 HEAD -- '*.ts' '*.tsx'`
   If the invoker scoped paths, restrict the pathspecs to those: $ARGUMENTS

2. Read `.github/instructions/global.instructions.md`, BOTH sections
   "Comments in Source Files" and "Comments in Spec Files". Treat them as the
   authority.

3. For every ADDED or CHANGED comment in the diff (added `+` lines inside `//`
   or `/* */`), judge it by MEANING, never by keyword matching -- a comment
   reworded to dodge a banned phrase still fails if its meaning is unchanged.
   Judge it by the kind of file it is in.

   SOURCE file (any file that is not a spec file or a test fixture). A comment
   FAILS if it: (a) explains WHY -- design rationale, history, or a constraint
   that drove the current shape; (b) justifies the chosen design or contrasts
   it with an alternative; (c) merely restates what the code literally does;
   (d) carries a plan-only or work-item marker (a phase name, a locked decision
   number, a ticket id); (e) describes what a DIFFERENT symbol does, what this
   symbol is NOT, or redirects the reader to another API; or (f) runs long: a
   JSDoc block is a short paragraph of about ten lines at most, so for every
   block the diff adds or changes, read the WHOLE block in the file (the diff
   shows changed lines only) and fail one that exceeds that, however accurate
   it is. A comment PASSES if it states only what the symbol is (purpose,
   inputs, outputs, invariants, errors) or a genuine non-obvious intent or
   constraint, within that length.

   SPEC file (`*.spec.ts`, `*.spec.tsx`, and the test-support modules only
   tests import: `test-only-*.ts` and source files under a `__fixtures__/`
   directory). Rules
   (a), (b), (e) and (f) do not apply: a comment may give the reason an
   expectation is right, contrast it with a plausible wrong reading, and define
   the model under test at whatever length that needs. A comment FAILS if it:
   (c) restates the assertion beside it or narrates each assertion; (d) carries
   a plan, phase, run, review or ticket identifier, or refers to anything a
   fresh clone cannot open; (g) narrates history or the change (what the code
   or the test did before, why a test was rewritten); or (h) is not true of the
   test beside it. For every added or changed comment in a spec file, read the
   test's setup and assertions in the file and fail a comment they contradict.
   The same rules apply to explanatory strings the spec keeps for its reader,
   such as an allowlist entry's reason.

4. Report each failing comment as `file:line` with the offending text, which
   rule (a-h) it breaks, and a corrected version (for a source file, one that
   states what the symbol is). For rule (f), the corrected version is the short
   paragraph plus one clause naming the docs page the moved narrative belongs
   in, and the report says which sentences move there. For rule (h), also quote
   the setup or assertion that contradicts the comment. End with a single line:
   `VERDICT: PASS` (no violations) or `VERDICT: FAIL`.
----
