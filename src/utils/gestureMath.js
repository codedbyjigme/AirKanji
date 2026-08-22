/**
 * Euclidean distance between two 2D points.
 */
export function getDistance(point1, point2) {
  const dx = point1.x - point2.x;
  const dy = point1.y - point2.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Calculates a rotation-invariant dual-axis palm scale.
 */
export function getPalmScale(landmarks) {
  const wrist = landmarks[0];
  const middleBase = landmarks[9];
  const indexBase = landmarks[5];
  const pinkyBase = landmarks[17];

  const length = getDistance(wrist, middleBase);
  const width = getDistance(indexBase, pinkyBase) * 1.15;

  const scale = Math.sqrt(length * length + width * width * 0.6);
  return Math.max(0.02, scale);
}

/**
 * Checks whether a finger is extended by comparing fingertip-to-wrist
 * with PIP-joint-to-wrist distance.
 */
export function isFingerExtended(landmarks, tipIndex, pipIndex, multiplier = 1.02) {
  const wrist = landmarks[0];
  const fingertip = landmarks[tipIndex];
  const pip = landmarks[pipIndex];

  const tipDistance = getDistance(wrist, fingertip);
  const pipDistance = getDistance(wrist, pip);

  return tipDistance > pipDistance * multiplier;
}

/**
 * Calculates the center of the palm from wrist and base knuckles.
 */
export function getPalmCenter(landmarks) {
  const wrist = landmarks[0];
  const indexBase = landmarks[5];
  const pinkyBase = landmarks[17];

  return {
    x: (wrist.x + indexBase.x + pinkyBase.x) / 3,
    y: (wrist.y + indexBase.y + pinkyBase.y) / 3,
  };
}

/**
 * Smoothly blends between index fingertip and pinch midpoint.
 */
export function getStablePenPoint(landmarks, pinchRatio) {
  const thumb = landmarks[4];
  const index = landmarks[8];

  const clamp = (val) => Math.max(0.01, Math.min(0.99, val));

  const t = Math.max(0, Math.min(1, (0.35 - pinchRatio) / (0.35 - 0.18)));
  const blend = t * 0.5;

  return {
    x: clamp(index.x * (1 - blend) + thumb.x * blend),
    y: clamp(index.y * (1 - blend) + thumb.y * blend),
  };
}

/**
 * Low Pass Filter component for 1€ Filter.
 */
class LowPassFilter {
  constructor(alpha = 1) {
    this.alpha = alpha;
    this.hatXPrev = null;
  }

  filter(x, alpha = this.alpha) {
    if (this.hatXPrev === null) {
      this.hatXPrev = x;
      return x;
    }
    const hatX = alpha * x + (1 - alpha) * this.hatXPrev;
    this.hatXPrev = hatX;
    return hatX;
  }

  reset() {
    this.hatXPrev = null;
  }
}

/**
 * 1€ (One Euro) Filter for reducing jitter in human motion tracking.
 */
export class OneEuroFilter {
  constructor({ minCutoff = 1.0, beta = 0.05, dCutoff = 1.0 } = {}) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xFilter = new LowPassFilter();
    this.dxFilter = new LowPassFilter();
    this.lastTime = null;
  }

  alpha(cutoff, dt) {
    const tau = 1.0 / (2 * Math.PI * cutoff);
    return 1.0 / (1.0 + tau / dt);
  }

  filter(value, timestamp) {
    if (this.lastTime === null || timestamp === undefined) {
      this.lastTime = timestamp;
      return this.xFilter.filter(value);
    }

    const dt = Math.max((timestamp - this.lastTime) / 1000.0, 1e-4);
    this.lastTime = timestamp;

    const prevX = this.xFilter.hatXPrev !== null ? this.xFilter.hatXPrev : value;
    const dx = (value - prevX) / dt;
    const edx = this.dxFilter.filter(dx, this.alpha(this.dCutoff, dt));

    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    return this.xFilter.filter(value, this.alpha(cutoff, dt));
  }

  reset() {
    this.xFilter.reset();
    this.dxFilter.reset();
    this.lastTime = null;
  }
}

/**
 * 2D point wrapper for 1€ Filter.
 */
export class Point2DOneEuroFilter {
  constructor(config = {}) {
    this.xFilter = new OneEuroFilter(config);
    this.yFilter = new OneEuroFilter(config);
  }

  filter(point, timestamp) {
    if (!point) return null;
    return {
      x: this.xFilter.filter(point.x, timestamp),
      y: this.yFilter.filter(point.y, timestamp),
    };
  }

  reset() {
    this.xFilter.reset();
    this.yFilter.reset();
  }
}

/**
 * Computes calligraphic brush stroke thickness based on velocity.
 * Slower movement = fuller, deliberate ink width.
 * Fast flick movement = tapered, dynamic Japanese brush finish (Harai/Hane).
 */
export function calculateBrushWidth(baseWidth, speedPxPerMs, currentWidth = baseWidth) {
  // speed: 0.1 px/ms (slow) to 1.5+ px/ms (fast flick)
  const speedFactor = Math.max(0.40, Math.min(1.25, 1.15 - speedPxPerMs * 0.55));
  const targetWidth = baseWidth * speedFactor;
  // Smooth width transition (exponential smoothing)
  return currentWidth + (targetWidth - currentWidth) * 0.35;
}

/**
 * Scale-Invariant Gesture Thresholds.
 */
export const GESTURE_CONFIG = {
  // Dual-threshold Pinch (Drawing)
  PINCH_START_RATIO: 0.26,     // Start drawing when pinch < 26% of dual-axis scale
  PINCH_RELEASE_RATIO: 0.40,   // Stop drawing when pinch > 40% of dual-axis scale
  ABSOLUTE_PINCH_MAX: 0.042,   // Raw distance override

  // Eraser Timing & Settings
  ERASER_COOLDOWN_MS: 180,     // 180ms pen-lift lockout prevents accidental erasure
  ERASER_CONFIRM_FRAMES: 2,    // 2 frames to activate open-palm eraser

  // Stroke Start/Stop Debounce
  START_DRAW_FRAMES: 2,        // 2 frames to confirm pinch start
  STOP_DRAW_FRAMES: 1,         // Instant release (1 frame)

  // Dropped-Frame Tolerance
  LOST_FRAME_GRACE_LIMIT: 4,

  // Geometry & Anti-Teleport
  MAX_SINGLE_FRAME_JUMP: 38,   // Max allowable pixel jump per frame during fast flicks
  ERASER_RADIUS: 45,
  MIN_STROKE_DISTANCE: 1.0,
};

/**
 * Robust scale-invariant gesture analyzer.
 */
export function analyzeHandGestures(landmarks, isCurrentlyWriting, isCurrentlyErasing) {
  if (!landmarks || landmarks.length < 21) {
    return {
      isValid: false,
      isDrawGesture: false,
      isEraserGesture: false,
      pinchRatio: 1,
      penPoint: null,
      palmCenter: null,
    };
  }

  const palmScale = getPalmScale(landmarks);

  const thumbTip = landmarks[4];
  const indexTip = landmarks[8];
  const rawThumbIndexDist = getDistance(thumbTip, indexTip);
  const pinchRatio = rawThumbIndexDist / palmScale;

  // 4 finger extensions
  const indexExt = isFingerExtended(landmarks, 8, 6, 1.02);
  const middleExt = isFingerExtended(landmarks, 12, 10, 1.02);
  const ringExt = isFingerExtended(landmarks, 16, 14, 1.02);
  const pinkyExt = isFingerExtended(landmarks, 20, 18, 1.02);

  const extendedCount = [indexExt, middleExt, ringExt, pinkyExt].filter(Boolean).length;

  // Open Palm: at least 3 of 4 fingers extended + thumb separated from index
  const isOpenPalm = extendedCount >= 3 && pinchRatio > 0.44;

  // Drawing evaluation with raw override & hysteresis
  const isDirectPinch = rawThumbIndexDist < GESTURE_CONFIG.ABSOLUTE_PINCH_MAX;
  const drawRatioThreshold = isCurrentlyWriting
    ? GESTURE_CONFIG.PINCH_RELEASE_RATIO
    : GESTURE_CONFIG.PINCH_START_RATIO;

  const isDrawGesture = isDirectPinch || (pinchRatio < drawRatioThreshold);
  const isEraserGesture = isOpenPalm && !isCurrentlyWriting;

  const penPoint = getStablePenPoint(landmarks, pinchRatio);
  const palmCenter = getPalmCenter(landmarks);

  return {
    isValid: true,
    isDrawGesture,
    isEraserGesture,
    pinchRatio,
    penPoint,
    palmCenter,
  };
}
