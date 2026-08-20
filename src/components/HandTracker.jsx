import { useEffect, useRef, useState } from "react";
import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";

// Calculate the distance between two hand landmarks
function getDistance(point1, point2) {
  const x = point1.x - point2.x;
  const y = point1.y - point2.y;

  return Math.sqrt(x * x + y * y);
}

function HandTracker() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);

  const [handDetected, setHandDetected] = useState(false);
  const [isWriting, setIsWriting] = useState(false);

  useEffect(() => {
    let animationId;
    let stream;
    let previousPoint = null;

    async function setup() {
      // --------------------------------
      // 1. Start the camera
      // --------------------------------

      stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });

      videoRef.current.srcObject = stream;

      // --------------------------------
      // 2. Load MediaPipe
      // --------------------------------

      const vision = await FilesetResolver.forVisionTasks(
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm",
      );

      // --------------------------------
      // 3. Create the hand detector
      // --------------------------------

      const handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetPath:
            "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
        },

        runningMode: "VIDEO",

        numHands: 1,
      });

      // --------------------------------
      // 4. Set canvas size
      // --------------------------------

      videoRef.current.addEventListener("loadedmetadata", () => {
        canvasRef.current.width = videoRef.current.videoWidth;
        canvasRef.current.height = videoRef.current.videoHeight;

        const ctx = canvasRef.current.getContext("2d");

        ctx.lineWidth = 5;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
      });

      // --------------------------------
      // 5. Detect hand continuously
      // --------------------------------

      function detectHand() {
        if (videoRef.current.readyState >= 2) {
          const results = handLandmarker.detectForVideo(
            videoRef.current,
            performance.now(),
          );

          const canvas = canvasRef.current;
          const ctx = canvas.getContext("2d");

          // --------------------------------
          // Hand found
          // --------------------------------

          if (results.landmarks.length > 0) {
            setHandDetected(true);

            const landmarks = results.landmarks[0];

            // Index fingertip = landmark 8
            const indexTip = landmarks[8];

            // Thumb fingertip = landmark 4
            const thumbTip = landmarks[4];

            // --------------------------------
            // Check pinch
            // --------------------------------

            const distance = getDistance(indexTip, thumbTip);

            const isPinching = distance < 0.08;

            setIsWriting(isPinching);

            // --------------------------------
            // Draw while pinching
            // --------------------------------

            if (isPinching) {
              const x = indexTip.x * canvas.width;
              const y = indexTip.y * canvas.height;

              if (previousPoint) {
                ctx.beginPath();

                ctx.moveTo(previousPoint.x, previousPoint.y);

                ctx.lineTo(x, y);

                ctx.stroke();
              }

              previousPoint = { x, y };
            } else {
              // Pinch released → start a new stroke
              previousPoint = null;
            }
          }

          // --------------------------------
          // No hand
          // --------------------------------
          else {
            setHandDetected(false);
            setIsWriting(false);

            // Don't connect the next stroke
            previousPoint = null;
          }
        }

        animationId = requestAnimationFrame(detectHand);
      }

      detectHand();
    }

    setup();

    // --------------------------------
    // Cleanup
    // --------------------------------

    return () => {
      cancelAnimationFrame(animationId);

      if (stream) {
        stream.getTracks().forEach((track) => {
          track.stop();
        });
      }
    };
  }, []);

  return (
    <div>
      {/* Camera + drawing canvas */}

      <div
        style={{
          position: "relative",
          width: "640px",
          height: "480px",
        }}
      >
        {/* Camera */}

        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          width="640"
          height="480"
          style={{
            transform: "scaleX(-1)",
          }}
        />

        {/* Drawing canvas */}

        <canvas
          ref={canvasRef}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: "640px",
            height: "480px",
            transform: "scaleX(-1)",
          }}
        />
      </div>

      {/* Status */}

      <p>Hand detected: {handDetected ? "Yes ☝️" : "No"}</p>

      <p>Writing: {isWriting ? "Yes ✍️" : "No"}</p>
    </div>
  );
}

export default HandTracker;
