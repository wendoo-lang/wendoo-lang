# @wendoo/identity

Who is signed in to a Wendoo app. An app works without anybody signed in; this
package is for the app that offers it.

| Entry | Holds |
| --- | --- |
| `@wendoo/identity` | what an identity provider is, and the app's one current identity |
| `@wendoo/identity/hugging-face` | sign-in with Hugging Face, entirely in the browser |
| `@wendoo/identity/testing` | a fake identity, to put an app in any state of signing in |

## In a page

```ts
import { createCurrentIdentity } from "@wendoo/identity";
import { browserEnvironment, createHuggingFaceSession } from "@wendoo/identity/hugging-face";

const session = createHuggingFaceSession({
  clientId, // of a public app registered at Hugging Face; not a secret
  redirectUri: new URL("/sign-in.html", location.origin).href,
  scopes: ["openid", "profile", "inference-api"],
  storageKey: "my-app:hugging-face",
  environment: browserEnvironment(),
});
const identity = createCurrentIdentity([session]);

button.onclick = async () => {
  const result = await identity.signInWith(session, controller.signal);
};
identity.subscribe(() => show(identity.profile()));
```

Create the session once and share it. A sign-in opens a window, so call
`signInWith`, `signIn` and `request` directly from a click.

A page cannot see that window close. What it can see is the focus coming back:
when no answer follows within a second and a half, `isWaiting()` turns false and
the subscribers are called. Show a sign-in as waiting while `isWaiting()` is true,
with a way to abort its signal, and show the page as signed out after that. The
promise stays open, because the window may still be: finishing there signs the
person in. Calling again replaces the attempt.

The window comes back to a small page of the app's own, at `redirectUri`:

```ts
import { returnFromSignIn } from "@wendoo/identity/hugging-face";

if (!returnFromSignIn()) show("There is nothing to do here.");
```

`token()` gives a token to call Hugging Face with. Ask for one before each call
and do not keep it.

## Whose account

Signing out ends the sign-in here and its tokens at Hugging Face. The browser stays
signed in at huggingface.co, and Hugging Face keeps its approval of the app. A page
can end neither, so on a shared computer Hugging Face could pass the next person
through as the last one. Two things stand against that:

- A sign-in window asks Hugging Face to show its approval screen, which names the
  account. The one that does not is opened while the session's `state()` is
  `expired`: the app still shows whose sign-in it was, and that person is coming
  back. Hugging Face does not document the setting (`prompt=consent`), so do not
  rely on the screen being shown.
- A provider's `website` is where its own sign-out is. When someone signs out, say
  that the browser is still signed in there, and link to it.

## Where a sign-in is kept

With "stay signed in" off, a sign-in is in `sessionStorage` and ends with the tab.
On, it is in `localStorage` until the person signs out, and tabs opened later start
with it. After a sign-out the setting is what the app created the session with.
Where the browser refuses the page its storage, a sign-in lasts until the page is
left.

## Several tabs

- Tabs that share a sign-in on the device renew it one at a time, under a Web
  Lock, and each reads the store again before it does. What a renewal brings
  counts only if the sign-in it began from still stands; otherwise it is revoked.
- When one tab renews the shared sign-in, or signs the same person in again, the
  others take that over. When it is gone from the device, or is another person's,
  they are signed out.
- Signing out reaches every tab of that person, whichever store each keeps its
  sign-in in, and leaves the tabs of anybody else alone.
- Signing in affects only the tab it happens in. A signed-out tab stays signed out
  until it is loaded again.
- Turning "stay signed in" off makes the sign-in that one tab's own.

## In Node

Everything the session takes from the browser is in its `environment`, so tests
hand in their own. An app's tests can use `createFakeIdentity` instead.

## License

MIT
