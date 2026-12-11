import { analyzeKanjiCanvas } from "../utils/analyzeKanji";
import { useEffect, useRef, useState, useCallback } from "react";
import { FilesetResolver, HandLandmarker } from "@mediapipe/tasks-vision";
import {
  analyzeHandGestures,
  Point2DOneEuroFilter,
  calculateBrushWidth,
  GESTURE_CONFIG,
} from "../utils/gestureMath";

const BRUSH_COLORS = [
  { name: "Cyan", value: "#00f0ff" },
  { name: "Coral", value: "#ff4d6d" },
  { name: "Emerald", value: "#10b981" },
  { name: "Gold", value: "#fbbf24" },
  { name: "White", value: "#ffffff" },
];

const BRUSH_SIZES = [
  { label: "Fine", size: 3 },
  { label: "Medium", size: 6 },
  { label: "Bold", size: 12 },
];

function HandTracker() {
  // DOM Refs
  const videoRef = useRef(null);
  const drawingCanvasRef = useRef(null);
  const cursorCanvasRef = useRef(null);

  // Customization State & Refs
  const [selectedColor, setSelectedColor] = useState(BRUSH_COLORS[0].value);
  const [selectedSize, setSelectedSize] = useState(BRUSH_SIZES[1].size);
  const brushColorRef = useRef(BRUSH_COLORS[0].value);
  const brushSizeRef = useRef(BRUSH_SIZES[1].size);

  // Status & Telemetry
  const [status, setStatus] = useState("loading");
  const [errorMessage, setErrorMessage] = useState("");
  const [handDetected, setHandDetected] = useState(false);
  const [isWriting, setIsWriting] = useState(false);
  const [isErasing, setIsErasing] = useState(false);
  const [fps, setFps] = useState(0);
  const [inferenceTime, setInferenceTime] = useState(0);

  // Gemini Kanji Recognition & Translation Screen State
  const [kanjiResult, setKanjiResult] = useState(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [showTranslationScreen, setShowTranslationScreen] = useState(false);
  const analyzeTimerRef = useRef(null);

  // State mirrors in refs for 60fps loop
  const handDetectedRef = useRef(false);
  const isWritingRef = useRef(false);
  const isErasingRef = useRef(false);

  const handleColorChange = (color) => {
    setSelectedColor(color);
    brushColorRef.current = color;
  };

  const handleSizeChange = (size) => {
    setSelectedSize(size);
    brushSizeRef.current = size;
  };

  const clearCanvas = useCallback(() => {
    if (analyzeTimerRef.current) {
      clearTimeout(analyzeTimerRef.current);
      analyzeTimerRef.current = null;
    }
    setKanjiResult(null);

    const drawingCanvas = drawingCanvasRef.current;
    if (drawingCanvas) {
      const ctx = drawingCanvas.getContext("2d");
      ctx.clearRect(0, 0, drawingCanvas.width, drawingCanvas.height);
    }
  }, []);

  const handleOpenTranslationScreen = async () => {
    setShowTranslationScreen(true);

    if (!kanjiResult && !isAnalyzing && drawingCanvasRef.current) {
      if (analyzeTimerRef.current) {
        clearTimeout(analyzeTimerRef.current);
        analyzeTimerRef.current = null;
      }
      setIsAnalyzing(true);
      try {
        const result = await analyzeKanjiCanvas(drawingCanvasRef.current);
        if (result && result.kanji !== "?") {
          setKanjiResult(result);
        }
      } catch (err) {
        console.error("Kanji translation error:", err);
      } finally {
        setIsAnalyzing(false);
      }
    }
  };

  useEffect(() => {
    let animationId;
    let stream;
    let handLandmarker;

    // Filters for smoothing
    const drawPointFilter = new Point2DOneEuroFilter({ minCutoff: 1.0, beta: 0.06 });
    const eraserPointFilter = new Point2DOneEuroFilter({ minCutoff: 1.0, beta: 0.04 });

    // Bézier stroke tracking
    let lastPoint = null;
    let lastMidPoint = null;
    let lastPointTime = null;
    let currentStrokeWidth = brushSizeRef.current;
    let isStrokeActive = false;
    let lastRawPen = null;

    // Timing & cooldowns
    let lastStrokeEndTime = 0;

    // Frame counters
    let drawConfirmFrames = 0;
    let releaseConfirmFrames = 0;
    let eraseConfirmFrames = 0;
    let missedFramesCount = 0;

    // Last known coordinates
    let lastFilteredPen = null;
    let lastFilteredEraser = null;

    // FPS & Latency Counter
    let frameCount = 0;
    let lastFpsTime = performance.now();
    let totalInferenceTime = 0;

    function triggerKanjiAnalysis() {
      if (analyzeTimerRef.current) {
        clearTimeout(analyzeTimerRef.current);
      }
      analyzeTimerRef.current = setTimeout(async () => {
        setIsAnalyzing(true);
        try {
          const result = await analyzeKanjiCanvas(drawingCanvasRef.current);
          if (result && result.kanji !== "?") {
            setKanjiResult(result);
          }
        } catch (err) {
          console.error("Kanji recognition error:", err);
        } finally {
          setIsAnalyzing(false);
        }
      }, 1500);
    }

    async function init() {
      try {
        setStatus("loading");

        // 1. Camera Setup - Hardware-friendly 640x480 for fast 30-60 FPS inference
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 640, max: 640 },
            height: { ideal: 480, max: 480 },
            frameRate: { ideal: 60, min: 30 },
          },
          audio: false,
        });

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await new Promise((resolve) => {
            videoRef.current.onloadedmetadata = () => {
              videoRef.current.play();
              resolve();
            };
          });
        }

        // 2. MediaPipe Vision Tasks Setup
        const vision = await FilesetResolver.forVisionTasks(
          "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm"
        );

        handLandmarker = await HandLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath:
              "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
          },
          runningMode: "VIDEO",
          numHands: 1,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.4,
          minTrackingConfidence: 0.4,
        });

        // 3. Canvas Sizing
        syncCanvasDimensions();

        setStatus("ready");
        detectHand();
      } catch (err) {
        console.error("AirKanji Initialization Error:", err);
        setErrorMessage(
          err.name === "NotAllowedError"
            ? "Camera access was denied. Please allow camera permissions and reload."
            : "Failed to initialize hand tracker. Please check your connection."
        );
        setStatus("error");
      }
    }

    function syncCanvasDimensions() {
      if (!videoRef.current) return;
      const width = videoRef.current.videoWidth || 640;
      const height = videoRef.current.videoHeight || 480;

      [drawingCanvasRef.current, cursorCanvasRef.current].forEach((canvas) => {
        if (canvas) {
          canvas.width = width;
          canvas.height = height;
        }
      });
    }

    function endStroke(drawCtx) {
      if (isStrokeActive && lastPoint && lastMidPoint && drawCtx) {
        drawCtx.save();
        drawCtx.globalCompositeOperation = "source-over";
        drawCtx.strokeStyle = brushColorRef.current;
        drawCtx.lineWidth = currentStrokeWidth;
        drawCtx.lineCap = "round";
        drawCtx.lineJoin = "round";

        drawCtx.beginPath();
        drawCtx.moveTo(lastMidPoint.x, lastMidPoint.y);
        drawCtx.lineTo(lastPoint.x, lastPoint.y);
        drawCtx.stroke();
        drawCtx.restore();
      }

      lastPoint = null;
      lastMidPoint = null;
      lastPointTime = null;
      isStrokeActive = false;
      lastRawPen = null;
      lastStrokeEndTime = performance.now();
      drawPointFilter.reset();
    }

    function detectHand() {
      const now = performance.now();

      // FPS and Latency measurement
      frameCount++;
      if (now - lastFpsTime >= 1000) {
        setFps(frameCount);
        setInferenceTime(Math.round(totalInferenceTime / Math.max(1, frameCount)));
        frameCount = 0;
        totalInferenceTime = 0;
        lastFpsTime = now;
      }

      const video = videoRef.current;
      const drawingCanvas = drawingCanvasRef.current;
      const cursorCanvas = cursorCanvasRef.current;

      if (video && video.readyState >= 2 && handLandmarker && drawingCanvas && cursorCanvas) {
        const drawCtx = drawingCanvas.getContext("2d");
        const cursorCtx = cursorCanvas.getContext("2d");

        cursorCtx.clearRect(0, 0, cursorCanvas.width, cursorCanvas.height);

        // Measure vision inference time
        const inferenceStart = performance.now();
        const results = handLandmarker.detectForVideo(video, now);
        totalInferenceTime += performance.now() - inferenceStart;

        const hasHandLandmarks = results.landmarks && results.landmarks.length > 0;

        if (hasHandLandmarks) {
          missedFramesCount = 0;

          if (!handDetectedRef.current) {
            handDetectedRef.current = true;
            setHandDetected(true);
          }

          const landmarks = results.landmarks[0];
          const gesture = analyzeHandGestures(
            landmarks,
            isWritingRef.current,
            isErasingRef.current
          );

          // === GESTURE STATE MACHINE ===

          // 1. Draw Gesture (Pinch)
          if (gesture.isDrawGesture) {
            drawConfirmFrames++;
            releaseConfirmFrames = 0;

            if (drawConfirmFrames >= GESTURE_CONFIG.START_DRAW_FRAMES && !isWritingRef.current) {
              isWritingRef.current = true;
              setIsWriting(true);

              // Cancel pending AI analysis while user adds more strokes
              if (analyzeTimerRef.current) {
                clearTimeout(analyzeTimerRef.current);
                analyzeTimerRef.current = null;
              }

              if (isErasingRef.current) {
                isErasingRef.current = false;
                setIsErasing(false);
                eraserPointFilter.reset();
              }
            }
          } else {
            releaseConfirmFrames++;
            drawConfirmFrames = 0;

            if (releaseConfirmFrames >= GESTURE_CONFIG.STOP_DRAW_FRAMES && isWritingRef.current) {
              isWritingRef.current = false;
              setIsWriting(false);
              endStroke(drawCtx);
              triggerKanjiAnalysis();
            }
          }

          // 2. Eraser Gesture
          const inCooldown = now - lastStrokeEndTime < GESTURE_CONFIG.ERASER_COOLDOWN_MS;

          if (gesture.isEraserGesture && !isWritingRef.current && !inCooldown) {
            eraseConfirmFrames++;
            if (eraseConfirmFrames >= GESTURE_CONFIG.ERASER_CONFIRM_FRAMES && !isErasingRef.current) {
              isErasingRef.current = true;
              setIsErasing(true);
              setKanjiResult(null);
            }
          } else {
            eraseConfirmFrames = 0;
            if (isErasingRef.current) {
              isErasingRef.current = false;
              setIsErasing(false);
              eraserPointFilter.reset();
            }
          }

          // === RAW COORDINATES WITH ANTI-TELEPORT OCCLUSION CLAMP ===
          const targetRawX = gesture.penPoint.x * drawingCanvas.width;
          const targetRawY = gesture.penPoint.y * drawingCanvas.height;

          let rawPenPixel = { x: targetRawX, y: targetRawY };

          if (isWritingRef.current && isStrokeActive && lastRawPen) {
            const dx = targetRawX - lastRawPen.x;
            const dy = targetRawY - lastRawPen.y;
            const jumpDist = Math.sqrt(dx * dx + dy * dy);

            if (jumpDist > GESTURE_CONFIG.MAX_SINGLE_FRAME_JUMP) {
              rawPenPixel = {
                x: lastRawPen.x + (dx / jumpDist) * GESTURE_CONFIG.MAX_SINGLE_FRAME_JUMP,
                y: lastRawPen.y + (dy / jumpDist) * GESTURE_CONFIG.MAX_SINGLE_FRAME_JUMP,
              };
            }
          }

          lastRawPen = { x: rawPenPixel.x, y: rawPenPixel.y };

          const filteredPen = drawPointFilter.filter(rawPenPixel, now);
          lastFilteredPen = filteredPen;

          // === 1. SMOOTH BÉZIER CURVE DRAWING WITH VELOCITY TAPER ===
          if (isWritingRef.current && filteredPen) {
            if (!isStrokeActive) {
              lastPoint = filteredPen;
              lastMidPoint = filteredPen;
              lastPointTime = now;
              currentStrokeWidth = brushSizeRef.current;
              isStrokeActive = true;

              // Initial dot
              drawCtx.save();
              drawCtx.globalCompositeOperation = "source-over";
              drawCtx.beginPath();
              drawCtx.arc(filteredPen.x, filteredPen.y, brushSizeRef.current / 3, 0, Math.PI * 2);
              drawCtx.fillStyle = brushColorRef.current;
              drawCtx.fill();
              drawCtx.restore();
            } else {
              const dx = filteredPen.x - lastPoint.x;
              const dy = filteredPen.y - lastPoint.y;
              const dist = Math.sqrt(dx * dx + dy * dy);
              const dt = Math.max(1, now - (lastPointTime || now));

              if (dist >= GESTURE_CONFIG.MIN_STROKE_DISTANCE) {
                // Calculate dynamic brush width based on speed
                const speed = dist / dt; // px per ms
                currentStrokeWidth = calculateBrushWidth(brushSizeRef.current, speed, currentStrokeWidth);

                const currentMidPoint = {
                  x: (lastPoint.x + filteredPen.x) / 2,
                  y: (lastPoint.y + filteredPen.y) / 2,
                };

                drawCtx.save();
                drawCtx.globalCompositeOperation = "source-over";
                drawCtx.strokeStyle = brushColorRef.current;
                drawCtx.lineWidth = currentStrokeWidth;
                drawCtx.lineCap = "round";
                drawCtx.lineJoin = "round";

                drawCtx.beginPath();
                drawCtx.moveTo(lastMidPoint.x, lastMidPoint.y);
                drawCtx.quadraticCurveTo(
                  lastPoint.x,
                  lastPoint.y,
                  currentMidPoint.x,
                  currentMidPoint.y
                );
                drawCtx.stroke();
                drawCtx.restore();

                lastPoint = filteredPen;
                lastMidPoint = currentMidPoint;
                lastPointTime = now;
              }
            }
          }

          // === 2. ERASER EXECUTION ===
          let filteredEraserPoint = null;
          if (isErasingRef.current && gesture.palmCenter) {
            const rawPalm = {
              x: gesture.palmCenter.x * drawingCanvas.width,
              y: gesture.palmCenter.y * drawingCanvas.height,
            };
            filteredEraserPoint = eraserPointFilter.filter(rawPalm, now);
            lastFilteredEraser = filteredEraserPoint;

            if (filteredEraserPoint) {
              drawCtx.save();
              drawCtx.globalCompositeOperation = "destination-out";
              drawCtx.beginPath();
              drawCtx.arc(
                filteredEraserPoint.x,
                filteredEraserPoint.y,
                GESTURE_CONFIG.ERASER_RADIUS,
                0,
                Math.PI * 2
              );
              drawCtx.fill();
              drawCtx.restore();
            }
          }

          // === 3. REAL-TIME CURSOR / OVERLAY ===
          cursorCtx.save();
          if (isErasingRef.current && filteredEraserPoint) {
            cursorCtx.strokeStyle = "rgba(239, 68, 68, 0.9)";
            cursorCtx.lineWidth = 2;
            cursorCtx.fillStyle = "rgba(239, 68, 68, 0.15)";
            cursorCtx.beginPath();
            cursorCtx.arc(
              filteredEraserPoint.x,
              filteredEraserPoint.y,
              GESTURE_CONFIG.ERASER_RADIUS,
              0,
              Math.PI * 2
            );
            cursorCtx.fill();
            cursorCtx.stroke();
          } else if (filteredPen) {
            const isPinching = isWritingRef.current;
            cursorCtx.fillStyle = isPinching ? brushColorRef.current : "rgba(255, 255, 255, 0.9)";
            cursorCtx.strokeStyle = isPinching ? "#ffffff" : "rgba(0, 0, 0, 0.7)";
            cursorCtx.lineWidth = 2;

            cursorCtx.beginPath();
            cursorCtx.arc(
              filteredPen.x,
              filteredPen.y,
              isPinching ? currentStrokeWidth / 2 + 2 : 5,
              0,
              Math.PI * 2
            );
            cursorCtx.fill();
            cursorCtx.stroke();

            // Hover indicator ring
            if (!isPinching) {
              cursorCtx.strokeStyle = "rgba(255, 255, 255, 0.45)";
              cursorCtx.beginPath();
              cursorCtx.arc(filteredPen.x, filteredPen.y, 12, 0, Math.PI * 2);
              cursorCtx.stroke();
            }
          }
          cursorCtx.restore();
        } else {
          missedFramesCount++;

          if (missedFramesCount <= GESTURE_CONFIG.LOST_FRAME_GRACE_LIMIT && lastFilteredPen) {
            cursorCtx.save();
            if (isWritingRef.current) {
              cursorCtx.fillStyle = brushColorRef.current;
              cursorCtx.strokeStyle = "#ffffff";
              cursorCtx.lineWidth = 2;
              cursorCtx.beginPath();
              cursorCtx.arc(lastFilteredPen.x, lastFilteredPen.y, currentStrokeWidth / 2 + 2, 0, Math.PI * 2);
              cursorCtx.fill();
              cursorCtx.stroke();
            }
            cursorCtx.restore();
          } else if (missedFramesCount > GESTURE_CONFIG.LOST_FRAME_GRACE_LIMIT) {
            if (handDetectedRef.current) {
              handDetectedRef.current = false;
              setHandDetected(false);
            }
            if (isWritingRef.current) {
              isWritingRef.current = false;
              setIsWriting(false);
              endStroke(drawCtx);
              triggerKanjiAnalysis();
            }
            if (isErasingRef.current) {
              isErasingRef.current = false;
              setIsErasing(false);
            }

            drawConfirmFrames = 0;
            releaseConfirmFrames = 0;
            eraseConfirmFrames = 0;
            lastFilteredPen = null;
            lastFilteredEraser = null;
            drawPointFilter.reset();
            eraserPointFilter.reset();
          }
        }
      }

      animationId = requestAnimationFrame(detectHand);
    }

    init();

    return () => {
      cancelAnimationFrame(animationId);
      if (analyzeTimerRef.current) {
        clearTimeout(analyzeTimerRef.current);
      }
      if (stream) {
        stream.getTracks().forEach((track) => track.stop());
      }
      if (handLandmarker) {
        handLandmarker.close();
      }
    };
  }, []);

  return (
    <div className="hand-tracker-container">
      {/* Top Toolbar */}
      <div className="toolbar">
        {/* Colors */}
        <div className="tool-group">
          <span className="tool-label">Color</span>
          <div className="color-palette">
            {BRUSH_COLORS.map((c) => (
              <button
                key={c.value}
                type="button"
                className={`color-btn ${selectedColor === c.value ? "active" : ""}`}
                style={{ backgroundColor: c.value }}
                onClick={() => handleColorChange(c.value)}
                title={c.name}
              />
            ))}
          </div>
        </div>

        {/* Sizes */}
        <div className="tool-group">
          <span className="tool-label">Size</span>
          <div className="size-selector">
            {BRUSH_SIZES.map((s) => (
              <button
                key={s.size}
                type="button"
                className={`size-btn ${selectedSize === s.size ? "active" : ""}`}
                onClick={() => handleSizeChange(s.size)}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="tool-group">
          <button
            type="button"
            className="translate-btn"
            onClick={
              showTranslationScreen
                ? () => setShowTranslationScreen(false)
                : handleOpenTranslationScreen
            }
          >
            {showTranslationScreen ? "← Back to Canvas" : "Translate 漢"}
          </button>

          <button type="button" className="clear-btn" onClick={clearCanvas}>
            Clear Canvas
          </button>
        </div>
      </div>

      {/* Viewport Area (kept mounted so webcam & drawn strokes stay intact) */}
      <div
        className="viewport"
        style={{ display: showTranslationScreen ? "none" : "block" }}
      >
        {status === "loading" && (
          <div className="viewport-overlay">
            <div className="spinner" />
            <p>Loading AI Hand Tracking Model...</p>
          </div>
        )}

        {status === "error" && (
          <div className="viewport-overlay error">
            <p>{errorMessage}</p>
          </div>
        )}

        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="webcam-feed"
        />

        {/* Layer 1: Persistent drawing */}
        <canvas ref={drawingCanvasRef} className="overlay-canvas drawing-layer" />

        {/* Layer 2: Real-time pointer & eraser feedback */}
        <canvas ref={cursorCanvasRef} className="overlay-canvas cursor-layer" />

        {/* Layer 3: Glassy AI Kanji Result Card */}
        {(isAnalyzing || kanjiResult) && (
          <div
            className="kanji-result-card"
            onClick={() => !isAnalyzing && setShowTranslationScreen(true)}
            title="Click to open full translation screen"
          >
            {isAnalyzing ? (
              <div className="kanji-analyzing">
                <span className="mini-spinner" />
                <span>Reading Kanji...</span>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  className="kanji-close-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    setKanjiResult(null);
                  }}
                  aria-label="Close result"
                >
                  ×
                </button>
                <div className="kanji-char">{kanjiResult.kanji}</div>
                <div className="kanji-details">
                  <div className="kanji-meaning">{kanjiResult.meaning}</div>
                  <div className="kanji-reading">{kanjiResult.reading}</div>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Second Screen: Matching Glassy Translation & Meaning View */}
      {showTranslationScreen && (
        <div className="translation-screen">
          {isAnalyzing ? (
            <div className="translation-empty">
              <div className="spinner" />
              <p>Analyzing your handwritten Kanji with Gemini AI...</p>
            </div>
          ) : kanjiResult ? (
            <div className="translation-content">
              <div className="translation-hero">
                <div className="translation-kanji-box">
                  <span className="translation-kanji-char">{kanjiResult.kanji}</span>
                  <span className="translation-strokes">
                    {kanjiResult.strokeCount} strokes &bull; {kanjiResult.confidence} match
                  </span>
                </div>

                <div className="translation-primary">
                  <span className="translation-tag">English Translation</span>
                  <h2 className="translation-meaning">{kanjiResult.meaning}</h2>
                  <p className="translation-description">{kanjiResult.detailedMeaning}</p>
                </div>
              </div>

              <div className="translation-grid">
                <div className="translation-info-card">
                  <span className="info-card-label">On&apos;yomi (Chinese Reading)</span>
                  <span className="info-card-value">{kanjiResult.onyomi}</span>
                </div>

                <div className="translation-info-card">
                  <span className="info-card-label">Kun&apos;yomi (Japanese Reading)</span>
                  <span className="info-card-value">{kanjiResult.kunyomi}</span>
                </div>

                <div className="translation-info-card translation-info-wide">
                  <span className="info-card-label">Common Example Word</span>
                  <span className="info-card-value">{kanjiResult.exampleWord}</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="translation-empty">
              <span className="empty-kanji-icon">空字</span>
              <h3>No Kanji Drawn Yet</h3>
              <p>
                Go back to the canvas, pinch your thumb and index finger to draw a Kanji in the air,
                then click <strong>Translate 漢</strong> to see its meaning and readings.
              </p>
              <button
                type="button"
                className="translate-btn"
                onClick={() => setShowTranslationScreen(false)}
              >
                Start Drawing
              </button>
            </div>
          )}
        </div>
      )}

      {/* Status Bar */}
      <div className="status-bar">
        <div className={`status-badge ${handDetected ? "badge-success" : "badge-neutral"}`}>
          Hand: {handDetected ? "Detected ☝️" : "Searching..."}
        </div>

        <div className={`status-badge ${isWriting ? "badge-active" : "badge-neutral"}`}>
          Action: {isWriting ? "Drawing ✍️" : isErasing ? "Erasing 🧹" : "Hovering 👁️"}
        </div>

        <div className="status-badge badge-neutral">
          FPS: {fps} {inferenceTime > 0 && <span style={{ opacity: 0.7, fontSize: "0.75rem" }}>({inferenceTime}ms)</span>}
        </div>
      </div>
    </div>
  );
}

export default HandTracker;