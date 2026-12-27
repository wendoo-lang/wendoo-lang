import { returnFromSignIn } from "@wendoo/identity/hugging-face";

const message = document.getElementById("message");
if (message) {
  message.textContent = returnFromSignIn()
    ? "You can close this window and go back to the simulator."
    : "There is nothing to do on this page. To sign in, open the simulator and use its Sign in button.";
}
