import { HandLandmarker, FilesetResolver } from "@mediapipe/tasks-vision";

// ─── Canvas Setup ─────────────────────────────────────────────────────────
const graphCanvas = document.getElementById("graph-canvas");
const gc = graphCanvas.getContext("2d");
const camCanvas = document.getElementById("cam-canvas");
const cc = camCanvas.getContext("2d");
const video = document.getElementById("webcam");
const camDot = document.getElementById("cam-dot");

// ─── Popup / Editor Elements ───────────────────────────────────────────────
const popup = document.getElementById("node-popup");
const popupCloseBtn = document.getElementById("popup-close-btn");
const popupDot = document.getElementById("popup-dot");
const popupName = document.getElementById("popup-name");
const popupDepth = document.getElementById("popup-depth");
const popupChildren = document.getElementById("popup-children");
const popupId = document.getElementById("popup-id");
const popupValueStat = document.getElementById("popup-value-stat");

const popupLabelInput = document.getElementById("popup-label-input");
const popupValueInput = document.getElementById("popup-value-input");
const popupColorInput = document.getElementById("popup-color-input");
const popupAddChildBtn = document.getElementById("popup-add-child");
const popupDeleteBtn = document.getElementById("popup-delete-btn");
const colorSwatches = document.getElementById("color-swatches");

const selectedLabel = document.getElementById("selected-label");
const exportBtn = document.getElementById("export-graph-btn");
const importBtn = document.getElementById("import-graph-btn");
const resetBtn = document.getElementById("reset-graph-btn");
const importFile = document.getElementById("import-graph-file");

// ─── Tree Data ────────────────────────────────────────────────────────────
const DEFAULT_TREE_DATA = {
    id: 1, label: "CORE", value: "System Root", color: "#00c8ff",
    children: [
        {
            id: 2, label: "NEURAL", value: "AI Layer", color: "#7b2fff",
            children: [
                { id: 5, label: "VISION", value: "98.4%", color: "#00ff9a", children: [] },
                { id: 6, label: "LANG", value: "λ-12B", color: "#00ff9a", children: [] },
            ]
        },
        {
            id: 3, label: "DATA", value: "3.2 TB", color: "#00c8ff",
            children: [
                { id: 7, label: "INDEX", value: "12M rows", color: "#7b2fff", children: [] },
                { id: 8, label: "CACHE", value: "512 MB", color: "#7b2fff", children: [] },
                { id: 9, label: "STREAM", value: "Live", color: "#ff4455", children: [] },
            ]
        },
        {
            id: 4, label: "I/O", value: "Sensor Hub", color: "#ff4455",
            children: [
                { id: 10, label: "CAM", value: "4K 60fps", color: "#00c8ff", children: [] },
                { id: 11, label: "HAND", value: "AR Track", color: "#00ff9a", children: [] },
            ]
        }
    ]
};

const STORAGE_KEY = "ar-hand-flow.graph.v1";

function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
}

function safeParseJson(str) {
    try { return JSON.parse(str); } catch { return null; }
}

function validateTree(node) {
    if (!node || typeof node !== "object") return false;
    if (typeof node.id !== "number") return false;
    if (typeof node.label !== "string") return false;
    if (typeof node.color !== "string") return false;
    if ("value" in node && node.value != null && typeof node.value !== "string") return false;
    if (!("children" in node)) node.children = [];
    if (!Array.isArray(node.children)) return false;
    return node.children.every(validateTree);
}

function getMaxId(node) {
    let max = node.id || 0;
    if (node.children) {
        node.children.forEach(c => { max = Math.max(max, getMaxId(c)); });
    }
    return max;
}

let treeData = deepClone(DEFAULT_TREE_DATA);
let nodeIdCounter = getMaxId(treeData);

function loadGraph() {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = safeParseJson(raw);
    if (!parsed) return;
    const candidate = parsed?.treeData;
    if (!validateTree(candidate)) return;
    treeData = candidate;
    nodeIdCounter = getMaxId(treeData);
}

let saveTimer = null;
function scheduleSave() {
    if (saveTimer) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ treeData }));
        saveTimer = null;
    }, 250);
}

// ─── Graph State ──────────────────────────────────────────────────────────
let graphRotation = 0;   // radians
let graphZoom = 1.0;
let targetRotation = 0;
let targetZoom = 1.0;
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 3.0;

let selectedNode = null;
let nodes = [];          // Flat layout array {id, x, y, depth, node}

// Pan state (mouse)
let panX = 0;
let panY = 0;
let isPanning = false;
let lastPanClientX = 0;
let lastPanClientY = 0;

// ─── Hand Gesture State ───────────────────────────────────────────────────
let lastIndexX = null;
let prevPalmSpan = null;
let handPresent = false;

const gMode = document.getElementById("g-mode");
const gZoom = document.getElementById("g-zoom");
const gRot = document.getElementById("g-rot");
const gHand = document.getElementById("g-hand");

// ─── Layout Engine ────────────────────────────────────────────────────────
function computeRadialLayout(node, depth, angleStart, angleEnd, cx, cy, radBase) {
    const angleSpan = angleEnd - angleStart;
    const angle = angleStart + angleSpan / 2;
    const r = depth === 0 ? 0 : radBase * depth;
    node._x = cx + Math.cos(angle) * r;
    node._y = cy + Math.sin(angle) * r;
    node._angle = angle;
    node._depth = depth;

    if (node.children && node.children.length > 0) {
        const anglePerChild = angleSpan / node.children.length;
        node.children.forEach((child, i) => {
            computeRadialLayout(
                child, depth + 1,
                angleStart + i * anglePerChild,
                angleStart + (i + 1) * anglePerChild,
                cx, cy, radBase
            );
        });
    }
}

function collectNodes(node, arr) {
    arr.push(node);
    if (node.children) node.children.forEach(c => collectNodes(c, arr));
}

function findParent(root, targetId) {
    if (!root?.children) return null;
    for (const child of root.children) {
        if (child.id === targetId) return root;
        const p = findParent(child, targetId);
        if (p) return p;
    }
    return null;
}

function uiSetPopupVisible(visible) {
    popup.classList.toggle("visible", !!visible);
}

function uiSyncPopupFromNode(node) {
    if (!node) return;
    popupDot.style.background = node.color || "#00c8ff";
    popupName.textContent = node.label || "NODE";
    popupDepth.textContent = String(node._depth ?? "—");
    popupChildren.textContent = String(node.children ? node.children.length : 0);
    popupId.textContent = String(node.id ?? "—");
    popupValueStat.textContent = node.value || "—";

    popupLabelInput.value = node.label || "";
    popupValueInput.value = node.value || "";
    popupColorInput.value = node.color || "#00c8ff";

    selectedLabel.textContent = `Selected: ${node.label}`;
    selectedLabel.style.color = node.color || "";
}

function clampPopupToPanel(clientX, clientY) {
    const panel = document.getElementById("graph-panel");
    const panelRect = panel.getBoundingClientRect();

    // Temporarily show for accurate measuring
    const wasVisible = popup.classList.contains("visible");
    if (!wasVisible) popup.classList.add("visible");
    const pw = popup.offsetWidth || 280;
    const ph = popup.offsetHeight || 240;
    if (!wasVisible) popup.classList.remove("visible");

    const pad = 10;
    const x = Math.max(panelRect.left + pad, Math.min(panelRect.right - pw - pad, clientX));
    const y = Math.max(panelRect.top + pad, Math.min(panelRect.bottom - ph - pad, clientY));
    return { x, y };
}

function uiOpenPopupAt(clientX, clientY) {
    const pos = clampPopupToPanel(clientX, clientY);
    popup.style.left = `${pos.x}px`;
    popup.style.top = `${pos.y}px`;
    uiSetPopupVisible(true);
}

// ─── Drawing ──────────────────────────────────────────────────────────────
let time = 0;
function drawGraph() {
    time++;
    const W = graphCanvas.width;
    const H = graphCanvas.height;
    gc.clearRect(0, 0, W, H);

    // Smoothly interpolate zoom and rotation
    graphZoom += (targetZoom - graphZoom) * 0.08;
    graphRotation += (targetRotation - graphRotation) * 0.06;

    // Update HUD
    gZoom.textContent = graphZoom.toFixed(2) + "×";
    gRot.textContent = ((graphRotation * 180 / Math.PI) | 0) + "°";

    const cx = W / 2 + panX;
    const cy = H / 2 + panY;
    const radBase = Math.min(W, H) * 0.18 * graphZoom;

    // Compute layout from root
    computeRadialLayout(treeData, 0, graphRotation, graphRotation + Math.PI * 2, cx, cy, radBase);

    // Collect all nodes
    nodes = [];
    collectNodes(treeData, nodes);

    // Keep popup stats accurate while visible (depth/children/value)
    if (popup.classList.contains("visible") && selectedNode) {
        uiSyncPopupFromNode(selectedNode);
    }

    // ── Draw edges first ──
    gc.save();
    drawEdgesRec(treeData, gc, time);
    gc.restore();

    // ── Draw nodes ──
    nodes.forEach(n => drawNode(n, gc, time));

    // ── Draw background grid ──
    drawGrid(gc, W, H, time);
}

function drawEdgesRec(node, ctx, t) {
    if (!node.children) return;
    node.children.forEach(child => {
        const pulse = 0.5 + 0.3 * Math.sin(t * 0.03 + child.id);
        ctx.beginPath();
        ctx.moveTo(node._x, node._y);

        // Curved bezier edge
        const mx = (node._x + child._x) / 2 - (child._y - node._y) * 0.15;
        const my = (node._y + child._y) / 2 + (child._x - node._x) * 0.15;
        ctx.quadraticCurveTo(mx, my, child._x, child._y);

        ctx.strokeStyle = `rgba(0, 200, 255, ${pulse * 0.5})`;
        ctx.lineWidth = 1.5;
        ctx.shadowBlur = 5;
        ctx.shadowColor = "#00c8ff";
        ctx.stroke();
        ctx.shadowBlur = 0;

        // Draw animated dot traveling along edge
        const p = ((t * 0.8 + child.id * 20) % 100) / 100;
        const dotX = bezierPoint(node._x, mx, child._x, p);
        const dotY = bezierPoint(node._y, my, child._y, p);
        ctx.beginPath();
        ctx.arc(dotX, dotY, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = child.color || "#00c8ff";
        ctx.shadowBlur = 8;
        ctx.shadowColor = child.color;
        ctx.fill();
        ctx.shadowBlur = 0;

        drawEdgesRec(child, ctx, t);
    });
}

function bezierPoint(p0, p1, p2, t) {
    return (1 - t) * (1 - t) * p0 + 2 * (1 - t) * t * p1 + t * t * p2;
}

function drawNode(node, ctx, t) {
    const x = node._x;
    const y = node._y;
    const isRoot = node._depth === 0;
    const isSelected = selectedNode && selectedNode.id === node.id;
    const baseR = isRoot ? 28 : 16;
    const pulse = baseR + Math.sin(t * 0.05 + node.id * 0.7) * 2;
    const color = node.color || "#00c8ff";

    // Outer ring (spinning if selected or root)
    ctx.save();
    ctx.translate(x, y);
    if (isRoot || isSelected) ctx.rotate(t * 0.02);

    ctx.beginPath();
    ctx.arc(0, 0, pulse + 8, 0, Math.PI * 2);
    ctx.strokeStyle = `${color}55`;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 6]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Target bracket corners
    const bs = pulse + 6;
    const bl = 8;
    ctx.strokeStyle = isSelected ? "#fff" : color;
    ctx.lineWidth = isSelected ? 2.5 : 1.5;
    ctx.shadowBlur = isSelected ? 15 : 6;
    ctx.shadowColor = isSelected ? "#fff" : color;
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => {
        ctx.beginPath();
        ctx.moveTo(sx * bs, sy * (bs - bl));
        ctx.lineTo(sx * bs, sy * bs);
        ctx.lineTo(sx * (bs - bl), sy * bs);
        ctx.stroke();
    });
    ctx.shadowBlur = 0;

    // Core glow fill
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, pulse);
    grad.addColorStop(0, `${color}cc`);
    grad.addColorStop(0.5, `${color}55`);
    grad.addColorStop(1, `${color}00`);
    ctx.beginPath();
    ctx.arc(0, 0, pulse, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Node center dot
    ctx.beginPath();
    ctx.arc(0, 0, 5, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.shadowBlur = 10;
    ctx.shadowColor = color;
    ctx.fill();
    ctx.shadowBlur = 0;

    ctx.restore();

    // Label
    ctx.save();
    ctx.font = `bold ${isRoot ? 12 : 10}px Inter, monospace`;
    ctx.textAlign = "center";
    ctx.fillStyle = "#fff";
    ctx.shadowBlur = 8;
    ctx.shadowColor = color;
    ctx.fillText(node.label, x, y - pulse - 10);
    ctx.shadowBlur = 0;

    // Value
    ctx.font = `9px monospace`;
    ctx.fillStyle = color;
    ctx.fillText(node.value || "", x, y - pulse - 0);
    ctx.restore();
}

function drawGrid(ctx, W, H, t) {
    ctx.save();
    ctx.globalAlpha = 0.05;
    ctx.strokeStyle = "#00c8ff";
    ctx.lineWidth = 0.5;
    const spacing = 50;
    for (let x = 0; x < W; x += spacing) {
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
    }
    for (let y = 0; y < H; y += spacing) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
    }
    ctx.restore();
}

// ─── Hand Gesture Processing ──────────────────────────────────────────────
function processGestures(landmarks) {
    handPresent = true;
    gHand.textContent = "Yes";
    gHand.classList.add("active");

    const hand = landmarks[0];
    const W = camCanvas.width;
    const H = camCanvas.height;

    // Draw skeleton on cam canvas
    cc.clearRect(0, 0, W, H);
    drawHandOverlay(hand, W, H, cc);

    // ── Landmark shortcuts ──
    const wrist = hand[0];
    const indexTip = hand[8];
    const thumbTip = hand[4];
    const middleTip = hand[12];
    const ringTip = hand[16];
    const pinkyTip = hand[20];

    const fingers = [
        hand[8].y < hand[6].y,   // index up
        hand[12].y < hand[10].y, // middle up
        hand[16].y < hand[14].y, // ring up
        hand[20].y < hand[18].y, // pinky up
    ];
    const upCount = fingers.filter(Boolean).length;
    const isPalmOpen = upCount >= 4;
    const isFist = upCount === 0;
    const isIndexOnly = fingers[0] && !fingers[1] && !fingers[2] && !fingers[3];

    // ── Palm span for zoom ──
    const fingerTips = [thumbTip, indexTip, middleTip, ringTip, pinkyTip];
    const palmSpan = Math.hypot(
        (Math.max(...fingerTips.map(p => p.x)) - Math.min(...fingerTips.map(p => p.x))) * W,
        (Math.max(...fingerTips.map(p => p.y)) - Math.min(...fingerTips.map(p => p.y))) * H,
    );

    if (isPalmOpen) {
        // Zoom in proportional to palm openness
        gMode.textContent = "ZOOM IN";
        gMode.classList.add("active");
        if (prevPalmSpan !== null) {
            const delta = (palmSpan - prevPalmSpan) / H;
            targetZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, targetZoom + delta * 5));
        }
        prevPalmSpan = palmSpan;
        lastIndexX = null;
    } else if (isFist) {
        // Zoom out on fist
        gMode.textContent = "ZOOM OUT";
        gMode.classList.add("active");
        targetZoom = Math.max(MIN_ZOOM, targetZoom - 0.015);
        prevPalmSpan = null;
        lastIndexX = null;
    } else if (isIndexOnly) {
        // Rotate graph by sweeping index finger left/right
        gMode.textContent = "ROTATE";
        gMode.classList.add("active");
        const currentX = indexTip.x;
        if (lastIndexX !== null) {
            const dx = currentX - lastIndexX;
            targetRotation += dx * 6; // scale sensitivity
        }
        lastIndexX = currentX;
        prevPalmSpan = null;
    } else {
        gMode.textContent = "IDLE";
        gMode.classList.remove("active");
        lastIndexX = null;
        prevPalmSpan = null;
    }
}

function drawHandOverlay(hand, W, H, ctx) {
    const connections = [
        [0, 1], [1, 2], [2, 3], [3, 4],
        [0, 5], [5, 6], [6, 7], [7, 8],
        [0, 9], [9, 10], [10, 11], [11, 12],
        [0, 13], [13, 14], [14, 15], [15, 16],
        [0, 17], [17, 18], [18, 19], [19, 20],
        [5, 9], [9, 13], [13, 17],
    ];
    ctx.strokeStyle = "rgba(0, 200, 255, 0.5)";
    ctx.lineWidth = 1;
    connections.forEach(([a, b]) => {
        ctx.beginPath();
        ctx.moveTo(hand[a].x * W, hand[a].y * H);
        ctx.lineTo(hand[b].x * W, hand[b].y * H);
        ctx.stroke();
    });
    [4, 8, 12, 16, 20].forEach(i => {
        ctx.beginPath();
        ctx.arc(hand[i].x * W, hand[i].y * H, 5, 0, Math.PI * 2);
        ctx.fillStyle = "#00ff9a";
        ctx.fill();
    });
}

// ─── Node Click Handling ──────────────────────────────────────────────────
function hitTestNode(canvasX, canvasY) {
    let hit = null;
    let hitDist = Infinity;
    nodes.forEach(n => {
        const d = Math.hypot(n._x - canvasX, n._y - canvasY);
        if (d < 26 && d < hitDist) { hitDist = d; hit = n; }
    });
    return hit;
}

function canvasCoordsFromClient(e) {
    const rect = graphCanvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * (graphCanvas.width / rect.width);
    const y = (e.clientY - rect.top) * (graphCanvas.height / rect.height);
    return { x, y };
}

graphCanvas.addEventListener("click", e => {
    // Ignore click if we were panning
    if (isPanning) return;
    const { x, y } = canvasCoordsFromClient(e);
    const hit = hitTestNode(x, y);
    selectedNode = hit;
    if (hit) {
        uiSyncPopupFromNode(hit);
        uiOpenPopupAt(e.clientX, e.clientY);
    } else {
        selectedLabel.textContent = "Click a node to select";
        selectedLabel.style.color = "";
        uiSetPopupVisible(false);
    }
});

popupCloseBtn.addEventListener("click", () => uiSetPopupVisible(false));

// Click outside popup closes it (only within graph panel)
document.addEventListener("pointerdown", (e) => {
    if (!popup.classList.contains("visible")) return;
    const panel = document.getElementById("graph-panel");
    if (!panel.contains(e.target)) return;
    if (popup.contains(e.target)) return;
    uiSetPopupVisible(false);
});

popupLabelInput.addEventListener("input", (e) => {
    if (!selectedNode) return;
    selectedNode.label = e.target.value;
    uiSyncPopupFromNode(selectedNode);
    scheduleSave();
});

popupValueInput.addEventListener("input", (e) => {
    if (!selectedNode) return;
    selectedNode.value = e.target.value;
    uiSyncPopupFromNode(selectedNode);
    scheduleSave();
});

popupColorInput.addEventListener("input", (e) => {
    if (!selectedNode) return;
    selectedNode.color = e.target.value;
    uiSyncPopupFromNode(selectedNode);
    scheduleSave();
});

colorSwatches?.addEventListener("click", (e) => {
    const sw = e.target.closest(".swatch");
    if (!sw || !selectedNode) return;
    const c = sw.dataset.color;
    if (!c) return;
    selectedNode.color = c;
    popupColorInput.value = c;
    colorSwatches.querySelectorAll(".swatch").forEach(x => x.classList.toggle("selected", x === sw));
    uiSyncPopupFromNode(selectedNode);
    scheduleSave();
});

popupAddChildBtn.addEventListener("click", () => {
    if (!selectedNode) return;
    const colors = ["#00c8ff", "#7b2fff", "#00ff9a", "#ff4455", "#ffcc00", "#ff00ff"];
    const newId = ++nodeIdCounter;
    const newNode = {
        id: newId,
        label: `NODE ${newId}`,
        value: "—",
        color: colors[newId % colors.length],
        children: []
    };
    if (!selectedNode.children) selectedNode.children = [];
    selectedNode.children.push(newNode);
    uiSyncPopupFromNode(selectedNode);
    scheduleSave();
});

popupDeleteBtn.addEventListener("click", () => {
    if (!selectedNode) return;
    if (selectedNode.id === treeData.id) return; // don't delete root
    const parent = findParent(treeData, selectedNode.id);
    if (!parent?.children) return;
    parent.children = parent.children.filter(c => c.id !== selectedNode.id);
    selectedNode = null;
    selectedLabel.textContent = "Click a node to select";
    selectedLabel.style.color = "";
    uiSetPopupVisible(false);
    scheduleSave();
});

// ─── Mouse Controls (Pan / Zoom) ───────────────────────────────────────────
graphCanvas.addEventListener("contextmenu", (e) => e.preventDefault());

graphCanvas.addEventListener("pointerdown", (e) => {
    if (e.button === 2 || e.button === 1) { // right or middle
        isPanning = true;
        lastPanClientX = e.clientX;
        lastPanClientY = e.clientY;
        graphCanvas.setPointerCapture(e.pointerId);
    }
});

graphCanvas.addEventListener("pointermove", (e) => {
    if (!isPanning) return;
    const dx = e.clientX - lastPanClientX;
    const dy = e.clientY - lastPanClientY;
    lastPanClientX = e.clientX;
    lastPanClientY = e.clientY;
    // Convert CSS pixels to canvas pixels
    const rect = graphCanvas.getBoundingClientRect();
    panX += dx * (graphCanvas.width / rect.width);
    panY += dy * (graphCanvas.height / rect.height);
});

graphCanvas.addEventListener("pointerup", (e) => {
    if (!isPanning) return;
    isPanning = false;
    try { graphCanvas.releasePointerCapture(e.pointerId); } catch { }
});

graphCanvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const delta = Math.sign(e.deltaY);
    const factor = delta > 0 ? 0.93 : 1.07;
    targetZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, targetZoom * factor));
}, { passive: false });

// ─── Import / Export / Reset ───────────────────────────────────────────────
exportBtn.addEventListener("click", () => {
    const blob = new Blob([JSON.stringify({ treeData }, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ar-hand-flow-graph.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
});

importBtn.addEventListener("click", () => importFile.click());
importFile.addEventListener("change", async () => {
    const file = importFile.files?.[0];
    importFile.value = "";
    if (!file) return;
    const text = await file.text();
    const parsed = safeParseJson(text);
    const candidate = parsed?.treeData ?? parsed;
    if (!validateTree(candidate)) return;
    treeData = candidate;
    nodeIdCounter = getMaxId(treeData);
    selectedNode = null;
    uiSetPopupVisible(false);
    selectedLabel.textContent = "Click a node to select";
    selectedLabel.style.color = "";
    scheduleSave();
});

resetBtn.addEventListener("click", () => {
    treeData = deepClone(DEFAULT_TREE_DATA);
    nodeIdCounter = getMaxId(treeData);
    panX = 0; panY = 0;
    targetZoom = 1.0; targetRotation = 0;
    selectedNode = null;
    uiSetPopupVisible(false);
    selectedLabel.textContent = "Click a node to select";
    selectedLabel.style.color = "";
    localStorage.removeItem(STORAGE_KEY);
});

// ─── MediaPipe Setup ──────────────────────────────────────────────────────
let handLandmarker;
let lastVideoTime = -1;
let rafId = null;

// ─── Tracking Stabilization ────────────────────────────────────────────────
const TRACKING = {
    smoothing: 0.65,
    graceFrames: 6,
};
let smoothedLandmarks = null;
let missingFrames = 0;

function smoothLandmarks(prev, next, alpha) {
    if (!prev || !next) return next;
    if (prev.length !== next.length) return next;
    const out = [];
    for (let h = 0; h < next.length; h++) {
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
    return out;
}

async function initHands() {
    const vision = await FilesetResolver.forVisionTasks(
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.3/wasm"
    );
    handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
            modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task",
            delegate: "GPU"
        },
        runningMode: "VIDEO",
        numHands: 1,
        minHandDetectionConfidence: 0.5,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5,
    });

    navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: "user" } })
        .then(stream => {
            video.srcObject = stream;
            video.addEventListener("loadeddata", () => {
                camCanvas.width = video.videoWidth;
                camCanvas.height = video.videoHeight;
                camDot.classList.add("ready");
                if (rafId != null) cancelAnimationFrame(rafId);
                rafId = requestAnimationFrame(loop);
            }, { once: true });
        }).catch(err => {
            console.error("Camera error:", err);
            camDot.style.background = "#ff4455";
        });
}

// ─── Main Loop ────────────────────────────────────────────────────────────
function resizeGraph() {
    const panel = document.getElementById("graph-panel");
    graphCanvas.width = panel.clientWidth;
    graphCanvas.height = panel.clientHeight;
}

function loop() {
    // Graph render
    drawGraph();

    // Hand detection
    if (lastVideoTime !== video.currentTime) {
        lastVideoTime = video.currentTime;
        const results = handLandmarker.detectForVideo(video, performance.now());
        if (results.landmarks && results.landmarks.length > 0) {
            missingFrames = 0;
            smoothedLandmarks = smoothLandmarks(smoothedLandmarks, results.landmarks, TRACKING.smoothing);
            processGestures(smoothedLandmarks);
        } else {
            missingFrames++;
            if (smoothedLandmarks && missingFrames <= TRACKING.graceFrames) {
                processGestures(smoothedLandmarks);
            } else {
                smoothedLandmarks = null;
                handPresent = false;
                gHand.textContent = "No";
                gHand.classList.remove("active");
                gMode.textContent = "—";
                gMode.classList.remove("active");
                cc.clearRect(0, 0, camCanvas.width, camCanvas.height);
                lastIndexX = null;
                prevPalmSpan = null;
            }
        }
    }

    rafId = requestAnimationFrame(loop);
}

window.addEventListener("resize", resizeGraph);
resizeGraph();
loadGraph();
initHands();
