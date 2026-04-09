import { HandLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";
import { HAND_STYLES } from "./hand-styles.js";

// ─── Element References ────────────────────────────────────────────────────
const video = document.getElementById("webcam");
const canvasElement = document.getElementById("output_canvas");
const canvasCtx = canvasElement.getContext("2d");
const statusDot = document.getElementById("camera-status-dot");
const statusText = document.getElementById("camera-status-text");
const buttons = document.querySelectorAll(".tool-btn");
const clearBtn = document.getElementById("clear-btn");
const configToggleBtn = document.getElementById("config-toggle-btn");
const configPanel = document.getElementById("config-panel");

// ─── String Physics Config ─────────────────────────────────────────────────
const CFG = {
    segments: 20,        // Number of particles per string
    gravity: 0.5,        // Gravity pulling down per frame
    damping: 0.98,       // Velocity loss per frame (1 = no loss, 0 = freeze)
    stiffness: 0.15,     // Constraint correction per sub-step
    restLen: 30,         // Natural rest length between segments in px
    thickness: 2,        // Line width
    glow: 15,            // Shadow blur
    color: "#ff00ff",    // String color when between 2 hands
};

// Config panel sliders
function bindCfgSlider(id, valId, cfgKey, transform) {
    const el = document.getElementById(id);
    const valEl = document.getElementById(valId);
    el.addEventListener("input", () => {
        CFG[cfgKey] = transform(el.value);
        valEl.textContent = CFG[cfgKey];
        rebuildStrings();
    });
}
bindCfgSlider("cfg-segments", "val-segments", "segments", v => parseInt(v));
bindCfgSlider("cfg-gravity", "val-gravity", "gravity", v => parseFloat(v));
bindCfgSlider("cfg-damping", "val-damping", "damping", v => parseFloat(v));
bindCfgSlider("cfg-stiffness", "val-stiffness", "stiffness", v => parseFloat(v));
bindCfgSlider("cfg-restlen", "val-restlen", "restLen", v => parseInt(v));
bindCfgSlider("cfg-thickness", "val-thickness", "thickness", v => parseFloat(v));
bindCfgSlider("cfg-glow", "val-glow", "glow", v => parseInt(v));
document.getElementById("cfg-color").addEventListener("input", e => { CFG.color = e.target.value; });
configToggleBtn.addEventListener("click", () => configPanel.classList.toggle("visible"));

// ─── App State ─────────────────────────────────────────────────────────────
let handLandmarker;
let webcamRunning = false;
let lastVideoTime = -1;
let currentTool = "draw";
let rafId = null;

// Hand style state
let currentStyleId = "cyber";
let frameTime = 0;

// Drawing state
let strokes = [];
let currentStroke = null;
const DRAW_COLOR = "#6b4cff";

// Move state
let isDragging = false;
let pinchStartPos = null;
let selectedStroke = null;

// ─── Tracking Stabilization ────────────────────────────────────────────────
// MediaPipe can briefly drop detections for 1–2 frames (motion blur, lighting).
// We keep the last landmarks for a few frames and smooth positions to avoid
// rapid present/absent flicker and jittery UI.
const TRACKING = {
    smoothing: 0.65,     // 0..1, higher = more smoothing (less jitter)
    graceFrames: 6,      // tolerate this many missing frames
};
let smoothedLandmarks = null; // Array<hand<Array<{x,y,z}>>>
let missingFrames = 0;

function smoothLandmarks(prev, next, alpha) {
    if (!prev || !next) return next;
    const out = [];
    const hands = Math.min(prev.length, next.length);
    for (let h = 0; h < hands; h++) {
        const pHand = prev[h];
        const nHand = next[h];
        if (!pHand || !nHand || pHand.length !== nHand.length) {
            out.push(nHand);
            continue;
        }
        const pts = [];
        for (let i = 0; i < nHand.length; i++) {
            const p = pHand[i];
            const n = nHand[i];
            pts.push({
                x: p.x + (n.x - p.x) * (1 - alpha),
                y: p.y + (n.y - p.y) * (1 - alpha),
                z: (p.z ?? 0) + ((n.z ?? 0) - (p.z ?? 0)) * (1 - alpha),
            });
        }
        out.push(pts);
    }
    // If number of hands changed, just take latest to avoid mismatched indexing.
    return next.length === prev.length ? out : next;
}

// ─── Verlet String Simulation ──────────────────────────────────────────────
// Each "wire" is an array of particles {x, y, oldX, oldY, pinned}
// Pinned particles are fixed at anchor positions.

const NUM_WIRE_PAIRS = 5; // One wire per finger pair (thumb, index, middle, ring, pinky)
let wires = []; // Array of wire-particle-arrays

function createWire(ax, ay, bx, by) {
    const particles = [];
    const n = CFG.segments;
    for (let i = 0; i <= n; i++) {
        const t = i / n;
        const x = ax + (bx - ax) * t;
        const y = ay + (by - ay) * t;
        particles.push({ x, y, oldX: x, oldY: y, pinned: (i === 0 || i === n) });
    }
    return particles;
}

function rebuildStrings() {
    // Called when config changes; just wipe existing wires so they re-init next frame
    wires = [];
}

function stepWire(wire, ax, ay, bx, by) {
    const n = wire.length;
    const segLen = CFG.restLen;

    // 1. Verlet Integration (move particles based on velocity)
    for (let i = 1; i < n - 1; i++) {
        const p = wire[i];
        const vx = (p.x - p.oldX) * CFG.damping;
        const vy = (p.y - p.oldY) * CFG.damping;
        p.oldX = p.x;
        p.oldY = p.y;
        p.x += vx;
        p.y += vy + CFG.gravity;
    }

    // 2. Pin endpoints to finger tips
    wire[0].x = ax; wire[0].y = ay;
    wire[n - 1].x = bx; wire[n - 1].y = by;

    // 3. Solve distance constraints (several iterations for stability)
    const ITERS = 8;
    for (let iter = 0; iter < ITERS; iter++) {
        for (let i = 0; i < n - 1; i++) {
            const a = wire[i];
            const b = wire[i + 1];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const dist = Math.sqrt(dx * dx + dy * dy) || 0.001;
            const diff = (dist - segLen) / dist * CFG.stiffness;
            const offsetX = dx * diff;
            const offsetY = dy * diff;
            if (i !== 0) { a.x += offsetX; a.y += offsetY; }
            if (i + 1 !== n - 1) { b.x -= offsetX; b.y -= offsetY; }
        }
    }

    // 4. Re-pin endpoints after constraint solving
    wire[0].x = ax; wire[0].y = ay;
    wire[n - 1].x = bx; wire[n - 1].y = by;
}

function drawWire(wire) {
    if (!wire || wire.length < 2) return;
    canvasCtx.beginPath();
    canvasCtx.moveTo(wire[0].x, wire[0].y);
    for (let i = 1; i < wire.length; i++) {
        canvasCtx.lineTo(wire[i].x, wire[i].y);
    }
    // Color driven by tension of first segment (distance vs rest length)
    const dx = wire[1].x - wire[0].x;
    const dy = wire[1].y - wire[0].y;
    const tension = Math.min(Math.hypot(dx, dy) / (CFG.restLen * 2), 1);
    const color = lerpColor(CFG.color, "#ffffff", tension * 0.5);

    canvasCtx.lineWidth = Math.max(0.5, CFG.thickness - tension * 1.5);
    canvasCtx.strokeStyle = color;
    canvasCtx.shadowBlur = CFG.glow;
    canvasCtx.shadowColor = CFG.color;
    canvasCtx.lineCap = "round";
    canvasCtx.lineJoin = "round";
    canvasCtx.stroke();
    canvasCtx.shadowBlur = 0;
}

function lerpColor(hex1, hex2, t) {
    const r1 = parseInt(hex1.slice(1, 3), 16);
    const g1 = parseInt(hex1.slice(3, 5), 16);
    const b1 = parseInt(hex1.slice(5, 7), 16);
    const r2 = parseInt(hex2.slice(1, 3), 16);
    const g2 = parseInt(hex2.slice(3, 5), 16);
    const b2 = parseInt(hex2.slice(5, 7), 16);
    const r = Math.round(r1 + (r2 - r1) * t);
    const g = Math.round(g1 + (g2 - g1) * t);
    const b = Math.round(b1 + (b2 - b1) * t);
    return `rgb(${r},${g},${b})`;
}

// ─── MediaPipe Setup ───────────────────────────────────────────────────────
async function initializeHandLandmarker() {
    try {
        const vision = await FilesetResolver.forVisionTasks(
            "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/wasm"
        );
        handLandmarker = await HandLandmarker.createFromOptions(vision, {
            baseOptions: {
                modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
                delegate: "GPU"
            },
            runningMode: "VIDEO",
            numHands: 2,
            minHandDetectionConfidence: 0.5,
            minHandPresenceConfidence: 0.5,
            minTrackingConfidence: 0.5,
        });
        enableCam();
    } catch (error) {
        statusText.innerText = "Error loading models.";
        statusDot.style.background = "var(--danger)";
        console.error(error);
    }
}

function enableCam() {
    if (!handLandmarker) return;
    navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720, facingMode: "user" } })
        .then(stream => {
            video.srcObject = stream;
            video.addEventListener("loadeddata", () => {
                webcamRunning = true;
                canvasElement.width = video.videoWidth;
                canvasElement.height = video.videoHeight;
                statusDot.classList.add("ready");
                statusText.innerText = "System Ready";
                // Ensure we never run multiple render loops.
                if (rafId != null) window.cancelAnimationFrame(rafId);
                rafId = window.requestAnimationFrame(predictWebcam);
            }, { once: true });
        }).catch(err => {
            statusText.innerText = "Camera access denied.";
            statusDot.style.background = "var(--danger)";
            console.error(err);
        });
}

// ─── Main Prediction Loop ──────────────────────────────────────────────────
async function predictWebcam() {
    frameTime++;
    canvasCtx.save();
    canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);
    renderStrokes();

    if (webcamRunning && lastVideoTime !== video.currentTime) {
        lastVideoTime = video.currentTime;
        const results = handLandmarker.detectForVideo(video, performance.now());

        if (results.landmarks && results.landmarks.length > 0) {
            missingFrames = 0;
            smoothedLandmarks = smoothLandmarks(smoothedLandmarks, results.landmarks, TRACKING.smoothing);
            processHandGestures(smoothedLandmarks, results.handedness);
        } else {
            missingFrames++;
            // Use last known landmarks briefly to avoid rapid flicker.
            if (smoothedLandmarks && missingFrames <= TRACKING.graceFrames) {
                processHandGestures(smoothedLandmarks);
            } else {
                smoothedLandmarks = null;
                stopCurrentStroke();
                isDragging = false;
                pinchStartPos = null;
            }
        }
    }

    canvasCtx.restore();
    rafId = window.requestAnimationFrame(predictWebcam);
}

// ─── Gesture Processing ────────────────────────────────────────────────────
function processHandGestures(landmarksArr) {
    // Draw hand style for all detected hands (skip in draw mode to avoid visual clutter)
    if (currentTool !== "draw") {
        const styleDef = HAND_STYLES.find(s => s.id === currentStyleId);
        if (styleDef) {
            landmarksArr.forEach(hand => {
                styleDef.fn(canvasCtx, hand, canvasElement.width, canvasElement.height, frameTime);
            });
        }
    }

    if (currentTool === "connect") {
        drawConnectionWireframe(landmarksArr);
    }

    if (landmarksArr.length > 0) {
        const hand = landmarksArr[0];
        const indexTip = { x: hand[8].x * canvasElement.width, y: hand[8].y * canvasElement.height };
        const thumbTip = { x: hand[4].x * canvasElement.width, y: hand[4].y * canvasElement.height };
        const palmCenter = { x: hand[9].x * canvasElement.width, y: hand[9].y * canvasElement.height };

        const pinchDist = Math.hypot(indexTip.x - thumbTip.x, indexTip.y - thumbTip.y);
        const isPinching = pinchDist < (0.05 * canvasElement.width);

        const isIndexUp = hand[8].y < hand[6].y;
        const isMiddleUp = hand[12].y < hand[10].y;
        const isRingUp = hand[16].y < hand[14].y;
        const isPinkyUp = hand[20].y < hand[18].y;
        const isPalmOpen = isIndexUp && isMiddleUp && isRingUp && isPinkyUp;

        // AR UI button hit-testing
        updateARButtons(indexTip, isPinching);

        // Palm Erase
        if (isPalmOpen) {
            drawGlowPoint(palmCenter.x, palmCenter.y, "var(--danger)");
            strokes = strokes.filter(stroke =>
                !stroke.points.some(p => Math.hypot(p.x - palmCenter.x, p.y - palmCenter.y) < 80)
            );
            stopCurrentStroke();
            return;
        }

        if (currentTool === "draw") {
            if (isPinching) {
                drawGlowPoint(indexTip.x, indexTip.y, DRAW_COLOR);
                if (!currentStroke) {
                    currentStroke = { points: [], color: DRAW_COLOR, active: true };
                    strokes.push(currentStroke);
                }
                currentStroke.points.push({ x: indexTip.x, y: indexTip.y });
            } else {
                if (isIndexUp && !isMiddleUp && !isRingUp && !isPinkyUp) {
                    drawGlowPoint(indexTip.x, indexTip.y, "rgba(255,255,255,0.35)");
                }
                stopCurrentStroke();
            }
        } else if (currentTool === "move") {
            drawGlowPoint(indexTip.x, indexTip.y, "var(--success)");
            if (isPinching) {
                if (!isDragging) {
                    isDragging = true;
                    pinchStartPos = { x: indexTip.x, y: indexTip.y };
                    let minDist = Infinity;
                    selectedStroke = null;
                    strokes.forEach(stroke => {
                        stroke.points.forEach(p => {
                            const d = Math.hypot(p.x - indexTip.x, p.y - indexTip.y);
                            if (d < 50 && d < minDist) { minDist = d; selectedStroke = stroke; }
                        });
                    });
                } else if (selectedStroke) {
                    const dx = indexTip.x - pinchStartPos.x;
                    const dy = indexTip.y - pinchStartPos.y;
                    selectedStroke.points.forEach(p => { p.x += dx; p.y += dy; });
                    pinchStartPos = { x: indexTip.x, y: indexTip.y };
                    canvasCtx.beginPath();
                    canvasCtx.arc(indexTip.x, indexTip.y, 25, 0, 2 * Math.PI);
                    canvasCtx.fillStyle = "rgba(74,222,128,0.4)";
                    canvasCtx.fill();
                }
            } else {
                isDragging = false;
                pinchStartPos = null;
                selectedStroke = null;
            }
        }
    }
}

function stopCurrentStroke() {
    if (currentStroke) { currentStroke.active = false; currentStroke = null; }
}

function updateARButtons(indexTip, isPinching) {
    const screenX = window.innerWidth - indexTip.x;
    const screenY = indexTip.y;
    const interactiveElements = [clearBtn, ...buttons];
    interactiveElements.forEach(el => {
        const rect = el.getBoundingClientRect();
        if (screenX >= rect.left - 20 && screenX <= rect.right + 20 &&
            screenY >= rect.top - 20 && screenY <= rect.bottom + 20) {
            el.style.transform = "scale(1.15)";
            el.style.boxShadow = "0 8px 25px var(--accent)";
            if (isPinching && !window.lastPinchState) el.click();
        } else {
            el.style.transform = "none";
            el.style.boxShadow = "none";
        }
    });
    window.lastPinchState = isPinching;
}

// ─── Connect Mode: Wireframe + Physics Strings ─────────────────────────────
function drawConnectionWireframe(landmarksArr) {
    // Draw rigid structural lines for each single hand
    landmarksArr.forEach(hand => {
        const tips = [4, 8, 12, 16, 20].map(idx => ({
            x: hand[idx].x * canvasElement.width,
            y: hand[idx].y * canvasElement.height
        }));
        canvasCtx.beginPath();
        canvasCtx.moveTo(tips[0].x, tips[0].y);
        tips.forEach(pt => canvasCtx.lineTo(pt.x, pt.y));
        canvasCtx.closePath();
        canvasCtx.lineWidth = 2;
        canvasCtx.strokeStyle = "rgba(0,255,255,0.7)";
        canvasCtx.shadowBlur = 10;
        canvasCtx.shadowColor = "cyan";
        canvasCtx.stroke();
        canvasCtx.shadowBlur = 0;

        tips.forEach(pt => {
            canvasCtx.beginPath();
            canvasCtx.arc(pt.x, pt.y, 6, 0, 2 * Math.PI);
            canvasCtx.fillStyle = "#fff";
            canvasCtx.fill();
        });
    });

    // If both hands present, simulate physics strings between corresponding finger tips
    if (landmarksArr.length >= 2) {
        const hand1 = landmarksArr[0];
        const hand2 = landmarksArr[1];
        const tipIndices = [4, 8, 12, 16, 20];

        // Ensure wires array is filled  
        while (wires.length < NUM_WIRE_PAIRS) {
            const idx = wires.length;
            const i = tipIndices[idx];
            const ax = hand1[i].x * canvasElement.width;
            const ay = hand1[i].y * canvasElement.height;
            const bx = hand2[i].x * canvasElement.width;
            const by = hand2[i].y * canvasElement.height;
            wires.push(createWire(ax, ay, bx, by));
        }

        // Step and draw each wire
        tipIndices.forEach((tipIdx, wireIdx) => {
            const ax = hand1[tipIdx].x * canvasElement.width;
            const ay = hand1[tipIdx].y * canvasElement.height;
            const bx = hand2[tipIdx].x * canvasElement.width;
            const by = hand2[tipIdx].y * canvasElement.height;
            stepWire(wires[wireIdx], ax, ay, bx, by);
            drawWire(wires[wireIdx]);
        });
    } else {
        // Reset wires when hands go away so they rebuild cleanly
        wires = [];
    }
}

// ─── Rendering ─────────────────────────────────────────────────────────────
function renderStrokes() {
    canvasCtx.save();
    strokes.forEach(stroke => {
        if (!stroke.points || stroke.points.length === 0) return;
        canvasCtx.beginPath();
        canvasCtx.moveTo(stroke.points[0].x, stroke.points[0].y);
        for (let i = 1; i < stroke.points.length; i++) {
            canvasCtx.lineTo(stroke.points[i].x, stroke.points[i].y);
        }
        canvasCtx.strokeStyle = stroke.color;
        canvasCtx.lineWidth = 8;
        canvasCtx.lineCap = "round";
        canvasCtx.lineJoin = "round";
        canvasCtx.shadowBlur = 12;
        canvasCtx.shadowColor = stroke.color;
        canvasCtx.stroke();
    });
    canvasCtx.restore();
}

function drawGlowPoint(x, y, color) {
    canvasCtx.beginPath();
    canvasCtx.arc(x, y, 8, 0, 2 * Math.PI);
    canvasCtx.fillStyle = color;
    canvasCtx.shadowBlur = 15;
    canvasCtx.shadowColor = color;
    canvasCtx.fill();
    canvasCtx.shadowBlur = 0;
}

// ─── UI Events ─────────────────────────────────────────────────────────────
buttons.forEach(btn => {
    btn.addEventListener("click", () => {
        buttons.forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        currentTool = btn.dataset.tool;
        stopCurrentStroke();
        if (currentTool !== "connect") wires = [];
    });
});

// Hand style buttons
document.querySelectorAll(".style-btn").forEach(btn => {
    btn.addEventListener("click", () => {
        document.querySelectorAll(".style-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        currentStyleId = btn.dataset.style;
    });
});

clearBtn.addEventListener("click", () => { strokes = []; });

// ─── Start ─────────────────────────────────────────────────────────────────
window.addEventListener("DOMContentLoaded", () => {
    initializeHandLandmarker();
});
