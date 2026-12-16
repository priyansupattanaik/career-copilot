import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/shared/ui/workbench";
import { useInterviewDevice } from "@/features/interview/use-interview-device";
import "@/features/interview/interview-phase-four.css";

const stateLabel = {
  disabled: "Disabled",
  requesting: "Requesting permission…",
  active: "Enabled",
  denied: "Permission denied",
  unavailable: "Device unavailable",
  disconnected: "Device disconnected",
  stopped: "Stopped",
};

function MicrophoneLevel({ stream }: { stream: MediaStream }) {
  const [paused, setPaused] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (paused) return;
    const view = canvas.current;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      if (view) view.hidden = true;
      return;
    }
    const paint = view?.getContext("2d");
    if (!view || !paint || !window.AudioContext || !window.MediaStream || !(stream instanceof MediaStream) || !stream.getAudioTracks().length) return;
    const context = new AudioContext();
    const source = context.createMediaStreamSource(stream);
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    let frame = 0;
    function draw() {
      if (!paint || !view) return;
      analyser.getByteTimeDomainData(samples);
      paint.clearRect(0, 0, view.width, view.height);
      paint.strokeStyle = getComputedStyle(view).color;
      paint.lineWidth = 2;
      paint.beginPath();
      samples.forEach((sample, x) => paint.lineTo(x, sample * view.height / 256));
      paint.stroke();
      frame = requestAnimationFrame(draw);
    }
    draw();
    return () => {
      cancelAnimationFrame(frame);
      source.disconnect();
      analyser.disconnect();
      void context.close();
    };
  }, [stream, paused]);
  return (
    <div className="mi-level">
      <canvas className="mi-wave" aria-label="Live microphone waveform" width={512} height={64} ref={canvas} />
      <Button type="button" variant="secondary" onClick={() => setPaused(!paused)}>
        {paused ? "Resume waveform" : "Pause waveform"}
      </Button>
    </div>
  );
}

export function InterviewDeviceCheck({ cameraOnly = false }: { cameraOnly?: boolean }) {
  const camera = useInterviewDevice("video");
  const microphone = useInterviewDevice("audio");
  const attachPreview = useCallback((element: HTMLVideoElement | null) => {
    if (element) element.srcObject = camera.stream;
  }, [camera.stream]);

  return (
    <section className="mi-card mi-device" aria-label={cameraOnly ? "Camera preview" : "Optional device check"}>
      <div className="mi-device-head">
        <div className="mi-card-head">
          <p className="mi-overline">Device</p>
          <h2>{cameraOnly ? "Camera preview" : "Optional device check"}</h2>
        </div>
        <span className="mi-device-state" role="status">
          Camera: {camera.state === "active" ? "Preview active" : stateLabel[camera.state]}
        </span>
      </div>
      <p className="mi-fine">
        The camera shows a preview on this page only. Practice works with typed answers, and nothing is recorded.
      </p>
      <div className="mi-device-actions">
        <Button type="button" variant="secondary" onClick={() => {
          if (camera.state === "active" || camera.state === "requesting") camera.stop();
          else void camera.enable();
        }}>
          {camera.state === "requesting" ? "Cancel camera request" : camera.state === "active" ? "Stop camera preview" : "Enable camera preview"}
        </Button>
      </div>
      {camera.stream ? <video ref={attachPreview} autoPlay muted playsInline className="mi-device-preview" aria-label="Local camera preview" /> : null}
      {!cameraOnly ? (
        <>
          <div className="mi-device-head">
            <span className="mi-device-state" role="status">Microphone: {stateLabel[microphone.state]}</span>
          </div>
          {microphone.stream && <MicrophoneLevel stream={microphone.stream} />}
          <div className="mi-device-actions">
            <Button type="button" variant="secondary" onClick={() => {
              if (microphone.state === "active" || microphone.state === "requesting") microphone.stop();
              else void microphone.enable();
            }}>
              {microphone.state === "requesting" ? "Cancel microphone request" : microphone.state === "active" ? "Stop microphone check" : "Enable microphone check"}
            </Button>
          </div>
        </>
      ) : null}
    </section>
  );
}
