---
title: Home screen
status: Draft
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-12-26
updated: 2026-12-26
---

# Home Screen

An app opens on a home screen that lists projects. A project opens when a person chooses
one, and the app never opens or creates one by itself. So nobody lands in someone else's
project, and most people sign in before any project is open. ecosim is the first app to
have it, and microbit-sim follows.

The projects a person sees, and what a profile and a workspace are, are in
`docs/specs/profile-workspaces.md`. "What this replaces" lists what changes there.

## What a person sees

### Home

| State | What stands there |
| --- | --- |
| Nobody signed in | "On this computer": New project, then the shared projects. A line says that everyone who uses this browser sees them, and that signing in gives projects of one's own |
| Signed in | "Your projects": New project, then theirs. Below, "On this computer" with the shared ones, which open as copies; absent when there are none |

- Import stands beside the title of the person's group, or of the shared one while nobody
  is signed in. With no projects yet, New project is the only card.
- Projects stand as cards with their name and when they were last used, the most recent
  first.
- The header holds the Wendoo logo, which opens `https://wendoo.com` in a new tab, the app's
  name, the profile chip, documentation, about and Settings. The assistant's
  providers are reached from Settings.
- New project creates one at once, named "Project" and the next free number, and opens it.
  There is no dialog: the name is changed in the project's header.
- A project is deleted from its card, with the confirmation it has today. The shared ones
  offer that only while nobody is signed in.
- A project that is open in another tab stays closed here, and a notice says so.

### The introduction

ecosim is the demo app of Wendoo, so home says what a person is looking at. The introduction
stands above the projects, always and the same for everyone, and is short enough for someone
who comes back. It has two parts.

**What this is**, with a rule beside it: when it sees a carnivore, it moves away from it. The
rule is drawn with the app's own tiles, and is left out at phone width.

> **Program the creatures of a small world**
>
> Carnivores, herbivores and plants share this world, and each kind follows a brain you can
> change.
>
> Brains are written in Wendoo, a language you build from tiles instead of typing. A rule says
> when something happens, and what to do.
>
> How it works | Wendoo on a micro:bit

"How it works" opens the About page in the documentation panel, over home. "Wendoo on a
micro:bit" opens `https://microbit.playwendoo.com` in a new tab.

**The assistant**, in a panel of its own:

> **Or ask the assistant**
>
> Open a brain and say what you want, such as "make it run from carnivores". The assistant
> can change the rules, explain what a brain does, or suggest what to add next. It runs on an
> AI provider you choose.
>
> [Set up the assistant]

The button opens the providers dialog over home. It is there while no provider is in use.

### In a project

A Home button stands at the left of the project menu. It saves the project, closes it and
shows the home screen. The menu holds Libraries, Export and Settings: creating and importing
a project are done from home. The sidebar's toolbar keeps the profile chip, about and
documentation. In folder mode there is no Home button, and the menu holds Libraries alone.
Everything else is as it is today.

### Which comes first

| What happens | What shows |
| --- | --- |
| The app opens in a new tab | home |
| The page reloads | the project that was open in this tab, when it is still among those of whoever is signed in and no other tab has it; otherwise home |
| The open project is deleted in another tab | home, with a notice |
| The person signs out, in this tab or another | home |
| Another person signs in after a sign-in expired | home, with that person's projects |

## Signing in

**From home** no project is open, so nothing is copied. The list becomes the person's.

**From inside a project**, by the profile chip or the assistant panel, the person always
gets a duplicate and goes on in it. The original stays among the shared projects with its
name, contents and dates. A notice says that a copy is now in "Your projects".

Nothing on the screen changes: an open brain editor stays open, the simulation runs on, and
a request that waited for the sign-in is sent. To make that so, the project that is open
keeps its id and becomes the person's, and the duplicate, under a new id, takes its place
among the shared ones. Files, the tab's lock, the assistant's conversation and the pairing
with VS Code all follow the open project's id.

What was changed before signing in was saved to the shared project as it was made, so it is
in both.

## Signing out

A running assistant turn stops, the project is saved and closed, and home shows the shared
projects. A project that cannot be saved stays open, and the app says so. Signing out stays
unavailable while a brain editor is open in the same tab.

## How it is built

- **No project open is an ordinary state.** `ProjectManager` can start without opening
  anything and can close the open project. The app says at the start which it wants:
  microbit-sim always has a project open until it gets its home screen, and folder mode
  always does.
- **What another app takes.** The groups of projects, with their cards, New project, Import
  and the copying of shared ones, are a component of `packages/ui` that knows neither
  identity nor storage. Opening, closing and duplicating are `app-host`'s, and so is
  following a changing collection, which the app names from who is signed in. ecosim adds
  its header, its words and what stands around them.
- **The introduction** comes in two components, so that microbit-sim can use both: the layout
  of "What this is" in `packages/ui`, which is given its headline, text, links and rule, and the
  assistant's panel in `assistant-panel`, which is given the example request.
- **Two views.** The app shows home or the project, by whether one is open. The simulation,
  the dashboard and the brain editor exist only in the project's view, so none of them has
  to work without a project. The header's chip, documentation and Settings serve both.
- **`AppEnvironmentHost`** holds no compiler, brains or bridge while nothing is open, as it
  already does between two projects.
- **The duplicate** is made in the project manager's queue, after the open project's pending
  changes are written, in one transaction: the copy goes into the shared collection, and
  the open project changes its collection.
- **The documentation page** (`/docs`) opens no project. It shows the documentation of the
  app itself, without a project's own tiles.

## What this replaces

In `docs/specs/profile-workspaces.md`:

- the move at sign-in, which left nothing behind, becomes the duplicate;
- "An untouched project stays" and the `automatic` mark go, with every place that clears it;
- "What the shared workspace opens" goes, and in ecosim the last-opened record. Apps that
  always have a project open keep the record;
- the picker's two groups move to the home screen, and the picker dialog goes, from
  `packages/ui` too. microbit-sim has a dialog of its own until it has its home screen.

## Left out

- A picture of each project on its card. Cards keep their colors.
- A live simulation behind the home screen.
- The browser's Back button leading home, and addresses for projects.
- microbit-sim's home screen, which comes when that app takes these changes.
- A screen of its own for a first visit, and a way to hide the introduction.

## Done when

- A new tab shows home and creates nothing, signed in or not.
- Someone who signs in from the panel with a brain editor open keeps their place, and the
  shared list still holds the original.
- Signing out never shows a project.
- microbit-sim and folder mode start as before.
