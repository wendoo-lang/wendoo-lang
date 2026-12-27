/**
 * The public client id of this app at Hugging Face, or `undefined` for a build
 * that offers no Hugging Face sign-in. It is no secret: the app is registered as
 * a public one, under the settings of a Hugging Face account, "Connected Apps".
 *
 * Hugging Face returns a sign-in only to an address registered for the id. This
 * id is for development and has `http://localhost/sign-in.html`, which matches
 * any port. Before a release, the published site's own `/sign-in.html` has to be
 * registered.
 */
export const huggingFaceClientId: string | undefined = "9212fe95-7b8a-45d1-8268-cd0cfdf3ee44";
