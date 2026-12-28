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
| Signing in never interrupts work. | The open project becomes the person's and keeps its id. Files, the tab's lock, app data and UI preferences are all keyed by project id, so nothing is closed or reloaded. |
| Signing in takes nothing from the shared projects. | A copy of the open project takes its place among them, in the same transaction. |
| A profile has one workspace per app. | Its id is computed from the profile. Two tabs signing in at once compute the same id. |
| Nobody lands in someone else's project. | The app opens on its home screen, a list of projects, and neither opens nor creates one by itself. Only a reload of the same tab brings a project back. |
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
3. The tab's own session record names the project that was open before a reload. It opens
   when it is in that workspace and no other tab has it. Otherwise the home screen shows.

A tab session record naming another workspace is ignored.

Home also shows, with a notice, when the open project is deleted in another tab. A project
that is open in another tab cannot be opened here, and a notice says so.

An app that always has a project open goes on instead to the workspace's last-opened
record, then to the first project not open in another tab, and creates one if there is
none. The last-opened record is stored under a key that carries the collection id.

## Signing in

With no project open, the person's workspace becomes the active one and nothing is
copied.

With a project open, the person gets a duplicate and goes on in it, whether sign-in
began at the profile chip or in the assistant panel. The original stays among the shared
projects. A notice says so.

The duplicate is an operation on the project manager:

1. Write pending file and app changes.
2. In one transaction, make sure the profile's collection exists, set the project's
   `projectCollectionId` to it, and add a copy under a new id to the collection it left,
   with the same name, contents and dates.
3. Take the new manifest and collection as the current ones, keeping the same
   file system object and lock.
4. Update the tab session record.
5. Tell this tab's listeners and the other tabs that both project lists changed.

So the project that is open is the person's, and the shared one is the copy. The
operation does not go through the host's project transition, which clears the brain
cache, rebuilds the environment, drops the bridge and closes the brain editor.
An open editor keeps its working copy, and a request waiting for sign-in
goes ahead on the same brain.

If the project cannot be saved, it stays open among the shared ones and the app says so.
The person's own projects show once it closes, or after a reload.

## Expired is not signed out

The profile outlives the token. When a token expires, the workspace, the open
project and the chip stay as they are, and only the assistant asks for a new
sign-in. If the person who then signs in is someone else, the open project is saved and
closed and stays with the first person. The home screen shows the second one's projects,
and the app says so.
Nothing moves between them, and nothing of the shared workspace moves either.

## Signing out

1. Stop a running assistant turn. Landed edits stay.
2. Write pending changes, close the project, and show the home screen with the shared
   projects.

The person's projects stay in their workspace, including any they brought in
when they signed in. They see them again after signing in.

Signing out reaches every open tab signed in as that profile, by the broadcast
the identity provider sends. Signing in affects only the tab it happens in; other open
tabs keep their project until they reload.

If the project cannot be saved, it stays open and the app says so, as with any change of
project. A reload then shows the shared projects.

The app says that the person is signed out, and that the browser is still signed in at the
provider, as "Identity" of `docs/specs/assistant.md` describes.

The chip's menu is unavailable while a brain editor is open in the same tab, and so is
"Sign out" in the assistant's providers dialog, which can stand over the editor and says
why. So a person does not sign out over their own open editor. An editor can still be
open when sign-out comes from another tab, or when a different person signs in
after a token expires. It then closes as it does on any project change, and
changes not yet saved from it are lost.

In-memory assistant conversations of that profile are dropped.

## Working across the two

While signed in, the home screen shows a last group, "On this computer",
with the shared projects. Choosing one copies it into the person's workspace and
opens the copy; the shared one stays. The group says that a copy is made. It is absent
when there are no shared projects, and offers no way to delete them.
`copyProjectToCollection` does the copying.

The app's examples, where it has any, stand between the person's projects and this group.
They belong to nobody and are shown signed in or not; choosing one makes a project in the
active workspace.

To give a project to someone else, export it and import it, as today.

Removing a profile's projects from a computer is deferred.

## The one set of projects

Without sign-in the app has the shared workspace alone. In a project, the header holds
Home, Settings and a menu, and the project's name. Nothing in it names a
workspace.

The IndexedDB database is `<keyPrefix>-project-store`, at version 1. Projects of the
earlier database, `<keyPrefix>-projects`, are neither read nor deleted, in any app that
uses the store.

## Other users of the code

- **microbit-sim** uses only the default collection and no workspace screen. Projects
  stored in it before start over with the new database. It gets profile workspaces when
  it gets sign-in.
- **An app that gets a home screen** takes the groups of projects and the introduction from
  `packages/ui`, the assistant's part of the introduction from `assistant-panel`, and
  opening, closing, duplicating and following the collection from `app-host`. It adds its own
  header and words, and sets `allowsNoProject`.
- **Folder mode** has one fixed collection holding one project, and no sign-in.
  That collection has the default id, which is the one the project manager opens.
  `WorkspaceFolderProjectStore` refuses any other, as it refuses creating a project.

## How it is built

- `ProjectManager.init` is told which collection to open at startup.
- `allowsNoProject` says that having no project open is an ordinary state of the app. ecosim
  sets it; folder mode and microbit-sim do not, and always have one open.
- `switchProjectCollection` serves signing out, a change of person, and signing in with
  nothing open. It runs in the project manager's queue, so the app's state follows it as it
  follows a switch.
- `moveLeavingCopy` is the duplicate. It holds its place in the same queue and is not a
  change of project: the host saves its state and neither unloads nor loads. The app writes
  a pending population count before it.
- Other tabs are told of every change to a project list, and refresh theirs. A deletion also
  closes the project where it is open.
- `followProjectCollection` keeps the active collection on the one the app names, one change
  at a time and by what is wanted when its turn comes, so quick changes end in the state of
  the last. ecosim names it from `CurrentIdentity`. A change that failed is tried again when
  the open project closes or another opens.

## Set by this draft

These follow from the design but have not been ruled on one by one.

- Signing out is unavailable while a brain editor is open in the same tab.
- Sign-out reaches every tab of that profile; sign-in affects one tab.
- Signing out from the chip signs out of every provider, not only the identity's.
- Shared projects are copied, not moved, when chosen from "On this computer".
- One person's two sign-ins are two profiles.

## Order of work

1. **Simplify.** Done: one shared workspace, the new database, and a last-opened record
   for each workspace.
2. **Link profiles.** Done, with Hugging Face sign-in: profile workspaces,
   sign-out across tabs, and copying in.
3. **Home screen.** Done, with the duplicate at sign-in.
