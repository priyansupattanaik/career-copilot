import { useCallback, useEffect, useRef, useState } from "react";

type DeviceState = "disabled" | "requesting" | "active" | "denied" | "unavailable" | "disconnected" | "stopped";

export function useInterviewDevice(kind: "video" | "audio") {
  const [state, setState] = useState<DeviceState>("disabled");
  const [stream, setStream] = useState<MediaStream | null>(null);
  const request = useRef<AbortController | null>(null);
  const activeStream = useRef<MediaStream | null>(null);

  const release = useCallback(() => {
    request.current?.abort();
    request.current = null;
    activeStream.current?.getTracks().forEach((track) => track.stop());
    activeStream.current = null;
  }, []);

  const stop = useCallback((next: DeviceState = "stopped") => {
    release();
    setStream(null);
    setState(next);
  }, [release]);

  useEffect(() => {
    const hide = () => stop();
    window.addEventListener("pagehide", hide);
    return () => {
      window.removeEventListener("pagehide", hide);
      release();
    };
  }, [release, stop]);

  async function enable() {
    if (request.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setState("unavailable");
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setState("requesting");
    try {
      const opened = await navigator.mediaDevices.getUserMedia({
        video: kind === "video",
        audio:
          kind === "audio"
            ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
            : false,
      });
      const tracks = kind === "video" ? opened.getVideoTracks() : opened.getAudioTracks();
      if (controller.signal.aborted || !tracks.some((track) => track.readyState === "live")) {
        opened.getTracks().forEach((track) => track.stop());
        if (!controller.signal.aborted) stop("unavailable");
        return;
      }
      activeStream.current = opened;
      for (const track of tracks) {
        track.addEventListener("ended", () => stop("disconnected"), { signal: controller.signal, once: true });
      }
      setStream(opened);
      setState("active");
    } catch (error) {
      if (!controller.signal.aborted) {
        stop(error instanceof DOMException && error.name === "NotAllowedError" ? "denied" : "unavailable");
      }
    }
  }

  return { state, stream, enable, stop };
}
