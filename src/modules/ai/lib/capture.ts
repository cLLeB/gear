// One frame of a window or screen the user picks in the system's own dialog.

export const canCapture = () => typeof navigator !== "undefined" && typeof navigator.mediaDevices?.getDisplayMedia === "function";

/** Null when the user closes the dialog without choosing. */
export async function captureScreen(): Promise<File | null> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  } catch (e) {
    if (e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "AbortError")) return null;
    throw e;
  }
  try {
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    // The first frame can be blank while the picker closes.
    await new Promise((r) => setTimeout(r, 350));
    const canvas = document.createElement("canvas");
    // Models scale images down anyway; this keeps text readable.
    const scale = Math.min(1, 2000 / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/png"));
    if (!blob) throw new Error("the picture couldn't be read");
    return new File([blob], `screenshot ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.png`, { type: "image/png" });
  } finally {
    for (const t of stream.getTracks()) t.stop();
  }
}
