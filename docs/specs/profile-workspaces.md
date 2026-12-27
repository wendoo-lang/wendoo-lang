---
title: Profile workspaces
status: Draft
# Active status:   Draft -> Review -> Accepted -> Committed -> In-Progress -> Shipped
# Terminal status: Rejected | Withdrawn | Superseded (set superseded-by)
created: 2026-12-25
updated: 2026-12-26
---

# Profile Workspaces

A workspace is the set of projects a person sees in an app on one machine. The
app has one shared workspace, and one for each profile that has signed in on
that machine. Signing in or out chooses between them. A person never creates,
names, picks or locks one, and the word "workspace" does not appear in the app.

| State | Projects shown | Called in the app |
| --- | --- | --- |
| Signed out | the shared workspace | "On this computer" |
| Signed in | the profile's own workspace | "Your projects" |

ecosim is the first app. How a person signs in, and the `CurrentIdentity` and
`Profile` this document refers to, are in "Identity" of `docs/specs/assistant.md`.
In code a workspace is a `ProjectCollection` of `@wendoo/app-host`.

The app acts and says what it did. Nothing in this design asks the person a
question.

## What is promised

| Promise | What guarantees it |
| --- | --- |
| Signing in never interrupts work. | The open project moves with the person and keeps its id. Files, the tab's lock, app data and UI preferences are all keyed by project id, so nothing is closed or reloaded. |
| A profile has one workspace per app. | Its id is computed from the profile. Two tabs signing in at once compute the same id. |
| A signed-out visitor does not land in someone's project. | The workspace opened at startup comes from the signed-in profile alone, and the last-opened record is kept per workspace. |
| Signing out saves the project first. | Pending changes are written before the switch. Unsaved changes in a brain editor open in another tab are the exception; see "Signing out". |

Workspaces keep projects out of each other's way. They do not protect them:
projects are stored unencrypted in the browser, and anyone who can use the
browser's own tools can read them. Nothing syncs between machines. The profile
menu says that projects stay on this computer.

## Which workspace

The shared workspace is the existing default collection (`"default"`). A
profile's collection id is `profile:<providerId>:<userId>`, for example
`profile:huggingface:<sub>`, from the two fields of `Profile`. The user id is the
provider's permanent one. Names and email addresses change, so neither is used.

`app-host` does not know about identity. The app passes it the provider id and
the user id, and `app-host` forms the collection id from them.

The store's `getOrCreateProjectCollection` returns the collection with a given id and
creates it if absent, in one transaction. A collection is its id and when it was
created; it has no name, and the app words what it is called.

Hugging Face is the only sign-in at first. Once there is a second, two sign-ins
of one person are two profiles with two workspaces, and connecting Hugging Face
for the assistant while signed in another way does not change the
`CurrentIdentity`, so it changes no workspace.

### At startup

1. The app reads `CurrentIdentity.profile()` before it initializes the project
   manager. It comes from the browser's storage, so it needs no network, and it
   is known even when its token has expired.
2. The profile gives the workspace; no profile gives the shared one.
3. Within that workspace the tab's own session record picks the project, then
   the workspace's last-opened record, then the first project not open in
   another tab. If there is none, the app creates one.

A tab session record naming another workspace is ignored. The last-opened
record is stored under a key that carries the collection id.

## Signing in

The open project goes along, whether sign-in began at the profile chip or in the
assistant panel. A notice says that it is now in "Your projects".

The move is an operation on the project manager:

1. Write pending file and app changes.
2. In one transaction, make sure the profile's collection exists and set the
   project's `projectCollectionId` to it.
3. Take the new manifest and collection as the current ones, keeping the same
   file system object and lock.
4. Update the tab session and the last-opened records, and clear the shared
   workspace's last-opened record if it named this project.
5. Tell this tab's listeners and the other tabs that both project lists changed.

It does not go through the host's project transition, which clears the brain
cache, rebuilds the environment, drops the bridge and closes the brain editor.
So an open editor keeps its working copy, and a request waiting for sign-in
goes ahead on the same brain.

### An untouched project stays

The app creates a project by itself when a workspace has none to open. If
nobody has done anything in it and the person has projects of their own, it stays,
and the person's own last project opens. A person who has none yet takes it along, so
that a first sign-in changes nothing they see.

Timestamps and stored data cannot tell this: loading a project writes obstacles
and brains to it. The manifest therefore carries a mark, `automatic`, set when
the project manager creates a project on its own. The first change by a person
clears it: saving a brain from the editor, changing a population count, renaming
the project, adding or removing a library, or editing its files. The app clears
it where it handles the person's action, not where data is stored, since loading
stores data too. A project a person created, imported or copied never has the
mark. A project without the mark always moves.

The project also moves while a brain editor is open on it, marked or not, so sign-in
never closes one. A copy never carries the mark.

## Expired is not signed out

The profile outlives the token. When a token expires, the workspace, the open
project and the chip stay as they are, and only the assistant asks for a new
sign-in. If the person who then signs in is someone else, the open project is saved and
stays with the first person, the second one's workspace opens, and the app says so.
Nothing moves between them, and nothing of the shared workspace moves either.

## Signing out

1. Stop a running assistant turn. Landed edits stay.
2. Write pending changes, close the project, and open the shared workspace.

The person's projects stay in their workspace, including any that moved in when
they signed in. They see them again after signing in.

Signing out reaches every open tab signed in as that profile, by the broadcast
the identity provider sends. Signing in affects only the tab it happens in; other open
tabs keep their project until they reload.

If the project cannot be saved, it stays open and the app says so, as with any change of
project. A reload then opens the shared workspace.

The app says that the person is signed out and which project is now open.

The chip's menu is unavailable while a brain editor is open in the same tab, and so is
"Sign out" in the assistant's providers dialog, which can stand over the editor and says
why. So a person does not sign out over their own open editor. An editor can still be
open when sign-out comes from another tab, or when a different person signs in
after a token expires. It then closes as it does on any project change, and
changes not yet saved from it are lost.

In-memory assistant conversations of that profile are dropped.

### What the shared workspace opens

Its last-opened project if it still has one there, otherwise the first project
not open in another tab, otherwise a new automatic project. When the only shared
project has left with someone, the next signed-out visitor starts fresh.

## Working across the two

While signed in, the project picker shows a second group, "On this computer",
with the shared projects. Choosing one copies it into the person's workspace and
opens the copy; the shared one stays. The group says that a copy is made. It is absent
when there are no shared projects, and offers no way to delete them.
`copyProjectToCollection` does the copying.

To give a project to someone else, export it and import it, as today.

Removing a profile's projects from a computer is deferred.

## The one set of projects

Without sign-in the app has the shared workspace alone. The header holds one project
menu -- new, browse, export, import -- and the project's name. Nothing in it names a
workspace.

The IndexedDB database is `<keyPrefix>-project-store`, at version 1. Projects of the
earlier database, `<keyPrefix>-projects`, are neither read nor deleted, in any app that
uses the store.

## Other users of the code

- **microbit-sim** uses only the default collection and no workspace screen. Projects
  stored in it before start over with the new database. It gets profile workspaces when
  it gets sign-in.
- **Folder mode** has one fixed collection holding one project, and no sign-in.
  That collection has the default id, which is the one the project manager opens.
  `WorkspaceFolderProjectStore` refuses any other, as it refuses creating a project.

## How it is built

- `ProjectManager.init` is told which collection to open at startup.
- `switchProjectCollection` serves signing out and a change of person. It runs in the
  project manager's queue, so the app's state follows it as it follows a switch. Signing
  out has a `ProjectChangeReason` of its own, so the app can say why the project changed.
- `moveToProjectCollection` is the move. It holds its place in the same queue and is not a
  change of project: the host saves its state and neither unloads nor loads. The app writes
  a pending population count before it.
- Other tabs are told of a move, as of a deletion, and refresh the lists of both
  collections.
- ecosim's `followIdentity` turns each change of `CurrentIdentity` into one of the two, one
  at a time and by who is signed in when its turn comes, so quick changes end in the state
  of the last.

## Set by this draft

These follow from the design but have not been ruled on one by one.

- A project the app created and nobody touched stays behind at sign-in.
- Signing out is unavailable while a brain editor is open in the same tab.
- Sign-out reaches every tab of that profile; sign-in affects one tab.
- Signing out from the chip signs out of every provider, not only the identity's.
- Shared projects are copied, not moved, when chosen from "On this computer".
- One person's two sign-ins are two profiles.

## Order of work

1. **Simplify.** Done: one shared workspace, the new database, and a last-opened record
   for each workspace.
2. **Link profiles.** Done, with Hugging Face sign-in: profile workspaces, the move,
   sign-out across tabs, and copying in.
