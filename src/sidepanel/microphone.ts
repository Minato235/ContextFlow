import "./styles.css";
import { microphoneError } from "../services/audio/diagnostics";

const button = document.querySelector<HTMLButtonElement>("#allow")!;
const result = document.querySelector<HTMLElement>("#result")!;

button.addEventListener("click", async () => {
  button.disabled = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    result.textContent = "Microphone access is ready. Close this tab and return to CueFlick to start a session.";
  } catch (error) {
    result.textContent = microphoneError(error);
    button.disabled = false;
  }
});
