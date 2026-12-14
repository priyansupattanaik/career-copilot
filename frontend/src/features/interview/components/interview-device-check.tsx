import { useCallback } from "react";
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
