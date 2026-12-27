import { browserEnvironment } from "@wendoo/identity/hugging-face";
import { huggingFaceClientId } from "./hugging-face-app";
import { createAppIdentity } from "./identity";

/** The one identity of the page this runs in; `undefined` in a build that offers no sign-in. */
export const pageIdentity = createAppIdentity(huggingFaceClientId, window.location.origin, browserEnvironment);
