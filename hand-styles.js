// ─── Hand Style Renderers ──────────────────────────────────────────────────
// All styles receive: (ctx, landmarks, canvasWidth, canvasHeight, time)
// landmarks: array of 21 {x,y,z} in [0,1] space

// ─── Landmark indices ─────────────────────────────────────────────────────
//  0=Wrist  4=Thumb  8=Index  12=Middle  16=Ring  20=Pinky
//  Connections for full hand skeleton
export const HAND_CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4],        // Thumb
    [0, 5], [5, 6], [6, 7], [7, 8],        // Index
    [0, 9], [9, 10], [10, 11], [11, 12],   // Middle
    [0, 13], [13, 14], [14, 15], [15, 16], // Ring
    [0, 17], [17, 18], [18, 19], [19, 20], // Pinky
    [5, 9], [9, 13], [13, 17],           // Palm knuckle bar
];

export const FINGERTIP_INDICES = [4, 8, 12, 16, 20];

// --- Helper: scale landmark to canvas px
export function lm(hand, idx, w, h) {
    return { x: hand[idx].x * w, y: hand[idx].y * h };
}

// ─── STYLE 1: Cyber ───────────────────────────────────────────────────────
export function drawStyleCyber(ctx, hand, w, h, t) {
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "rgba(0, 255, 255, 0.8)";
    ctx.shadowBlur = 8;
    ctx.shadowColor = "cyan";

    HAND_CONNECTIONS.forEach(([a, b]) => {
        const pa = lm(hand, a, w, h);
        const pb = lm(hand, b, w, h);
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
    });

    // Dots at joints
    for (let i = 0; i < 21; i++) {
        const p = lm(hand, i, w, h);
        ctx.beginPath();
        ctx.arc(p.x, p.y, FINGERTIP_INDICES.includes(i) ? 7 : 4, 0, Math.PI * 2);
        ctx.fillStyle = FINGERTIP_INDICES.includes(i) ? "#00ffff" : "rgba(0,255,255,0.5)";
        ctx.fill();
    }
    ctx.shadowBlur = 0;
}

// ─── STYLE 2: Doctor Strange / Magic Mandala ───────────────────────────────
export function drawStyleStrange(ctx, hand, w, h, t) {
    const palm = lm(hand, 9, w, h);
    const wrist = lm(hand, 0, w, h);

    // Glowing skeleton in orange/gold
    ctx.lineWidth = 1.5;
    ctx.shadowBlur = 12;
    ctx.shadowColor = "#ff8800";
    HAND_CONNECTIONS.forEach(([a, b]) => {
        const pa = lm(hand, a, w, h);
        const pb = lm(hand, b, w, h);
        const grad = ctx.createLinearGradient(pa.x, pa.y, pb.x, pb.y);
        grad.addColorStop(0, "#ffaa00");
        grad.addColorStop(1, "#ff4400");
        ctx.beginPath();
        ctx.strokeStyle = grad;
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
    });
    ctx.shadowBlur = 0;

    // Rotating magic circles at palm
    const handScale = Math.hypot(
        lm(hand, 0, w, h).x - lm(hand, 9, w, h).x,
        lm(hand, 0, w, h).y - lm(hand, 9, w, h).y
    );
    const R = handScale * 0.9;

    // Inner spinning rune ring
    ctx.save();
    ctx.translate(palm.x, palm.y);
    ctx.rotate(t * 0.003);
    _drawRuneRing(ctx, R * 0.55, 8, "#ff8800", t);
    ctx.restore();

    // Outer counter-spinning ring
    ctx.save();
    ctx.translate(palm.x, palm.y);
    ctx.rotate(-t * 0.002);
    _drawRuneRing(ctx, R * 0.85, 12, "#ffcc00", t);
    ctx.restore();

    // Sparkles at fingertips
    FINGERTIP_INDICES.forEach((idx, fi) => {
        const p = lm(hand, idx, w, h);
        _drawSparkle(ctx, p.x, p.y, 10 + Math.sin(t * 0.005 + fi) * 4, "#ff8800", "#ffff00");
    });

    // Energy beams from palm to fingertips
    FINGERTIP_INDICES.forEach(idx => {
        const tip = lm(hand, idx, w, h);
        const grad = ctx.createLinearGradient(palm.x, palm.y, tip.x, tip.y);
        grad.addColorStop(0, "rgba(255,140,0,0.8)");
        grad.addColorStop(1, "rgba(255,220,0,0)");
        ctx.beginPath();
        ctx.moveTo(palm.x, palm.y);
        ctx.lineTo(tip.x, tip.y);
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2;
        ctx.shadowBlur = 18;
        ctx.shadowColor = "#ff8800";
        ctx.stroke();
    });
    ctx.shadowBlur = 0;
}

function _drawRuneRing(ctx, r, segments, color, t) {
    ctx.shadowBlur = 15;
    ctx.shadowColor = color;
    // Outer circle
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.strokeStyle = color.replace(")", ", 0.7)").replace("rgb", "rgba");
    ctx.lineWidth = 1;
    ctx.stroke();

    // Tick marks / rune lines around ring
    for (let i = 0; i < segments; i++) {
        const angle = (i / segments) * Math.PI * 2;
        const innerR = r * 0.82;
        ctx.beginPath();
        ctx.moveTo(Math.cos(angle) * innerR, Math.sin(angle) * innerR);
        ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.stroke();
    }

    // Inner polygon
    ctx.beginPath();
    for (let i = 0; i <= segments; i++) {
        const angle = (i / segments) * Math.PI * 2;
        const x = Math.cos(angle) * r * 0.6;
        const y = Math.sin(angle) * r * 0.6;
        i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.shadowBlur = 0;
}

function _drawSparkle(ctx, x, y, size, color1, color2) {
    ctx.shadowBlur = 20;
    ctx.shadowColor = color1;
    const arms = 6;
    ctx.beginPath();
    for (let i = 0; i < arms * 2; i++) {
        const angle = (i / (arms * 2)) * Math.PI * 2;
        const r = i % 2 === 0 ? size : size * 0.3;
        const px = x + Math.cos(angle) * r;
        const py = y + Math.sin(angle) * r;
        i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = color2;
    ctx.fill();
    ctx.shadowBlur = 0;
}

// ─── STYLE 3: Neon Rainbow ─────────────────────────────────────────────────
export function drawStyleNeon(ctx, hand, w, h, t) {
    HAND_CONNECTIONS.forEach(([a, b], connIdx) => {
        const pa = lm(hand, a, w, h);
        const pb = lm(hand, b, w, h);
        const hue = (t * 0.1 + connIdx * 20) % 360;
        const color = `hsl(${hue}, 100%, 60%)`;
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        ctx.shadowBlur = 15;
        ctx.shadowColor = color;
        ctx.stroke();
    });
    ctx.shadowBlur = 0;

    FINGERTIP_INDICES.forEach((idx, fi) => {
        const p = lm(hand, idx, w, h);
        const hue = (t * 0.15 + fi * 72) % 360;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 8 + Math.sin(t * 0.008 + fi) * 3, 0, Math.PI * 2);
        ctx.fillStyle = `hsl(${hue}, 100%, 70%)`;
        ctx.shadowBlur = 20;
        ctx.shadowColor = `hsl(${hue}, 100%, 60%)`;
        ctx.fill();
    });
    ctx.shadowBlur = 0;
}

// ─── STYLE 4: Ghost / Ethereal ────────────────────────────────────────────
export function drawStyleGhost(ctx, hand, w, h, t) {
    const alpha = 0.5 + 0.2 * Math.sin(t * 0.004);
    ctx.lineWidth = 2;
    ctx.shadowBlur = 20;
    ctx.shadowColor = "rgba(200,220,255,0.8)";

    HAND_CONNECTIONS.forEach(([a, b]) => {
        const pa = lm(hand, a, w, h);
        const pb = lm(hand, b, w, h);
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.strokeStyle = `rgba(200, 220, 255, ${alpha})`;
        ctx.stroke();
    });

    // Wispy trails at fingertips
    FINGERTIP_INDICES.forEach((idx, fi) => {
        const p = lm(hand, idx, w, h);
        const pulse = 6 + Math.sin(t * 0.006 + fi * 1.3) * 4;
        for (let ring = 0; ring < 3; ring++) {
            ctx.beginPath();
            ctx.arc(p.x, p.y, pulse + ring * 8, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(200,220,255,${0.4 - ring * 0.12})`;
            ctx.lineWidth = 1;
            ctx.stroke();
        }
    });
    ctx.shadowBlur = 0;
}

// ─── STYLE 5: Lava / Fire ─────────────────────────────────────────────────
export function drawStyleFire(ctx, hand, w, h, t) {
    HAND_CONNECTIONS.forEach(([a, b]) => {
        const pa = lm(hand, a, w, h);
        const pb = lm(hand, b, w, h);
        const grad = ctx.createLinearGradient(pa.x, pa.y, pb.x, pb.y);
        const flicker = Math.sin(t * 0.01 + pa.x) * 0.3;
        grad.addColorStop(0, `rgba(255, ${100 + flicker * 60 | 0}, 0, 0.9)`);
        grad.addColorStop(1, `rgba(255, 50, 0, 0.5)`);
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.strokeStyle = grad;
        ctx.lineWidth = 3;
        ctx.shadowBlur = 15;
        ctx.shadowColor = "#ff4400";
        ctx.stroke();
    });
    ctx.shadowBlur = 0;

    FINGERTIP_INDICES.forEach((idx, fi) => {
        const p = lm(hand, idx, w, h);
        const flameH = 12 + Math.abs(Math.sin(t * 0.012 + fi * 0.7)) * 10;
        const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, flameH);
        grad.addColorStop(0, "rgba(255,255,100,1)");
        grad.addColorStop(0.4, "rgba(255,100,0,0.8)");
        grad.addColorStop(1, "rgba(255,0,0,0)");
        ctx.beginPath();
        ctx.arc(p.x, p.y, flameH, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();
    });
}

// ─── STYLE 6: SCAN — Floating HUD Nodes / Target Lock ─────────────────────
const _scanNodes = new Map(); // Keyed by landmark index

export function drawStyleScan(ctx, hand, w, h, t) {
    // --- Draw minimal skeleton in dim grey/green ---
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(50, 255, 120, 0.3)";
    ctx.shadowBlur = 0;
    HAND_CONNECTIONS.forEach(([a, b]) => {
        const pa = lm(hand, a, w, h);
        const pb = lm(hand, b, w, h);
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
    });

    // --- Target-lock reticle at palm ---
    const palm = lm(hand, 9, w, h);
    const palmR = 38 + Math.sin(t * 0.02) * 4;
    _drawTargetReticle(ctx, palm.x, palm.y, palmR, "#00ff88", t, true);

    // --- Floating data node at each fingertip ---
    FINGERTIP_INDICES.forEach((idx, fi) => {
        const p = lm(hand, idx, w, h);

        // Initialize node state if new
        if (!_scanNodes.has(idx)) {
            _scanNodes.set(idx, {
                offsetX: 0, offsetY: 0,
                velX: (Math.random() - 0.5) * 0.4,
                velY: (Math.random() - 0.5) * 0.4,
                locked: false, lockTimer: 0,
            });
        }
        const node = _scanNodes.get(idx);

        // Drift the floating node slightly
        node.offsetX += node.velX;
        node.offsetY += node.velY;
        node.velX *= 0.98;
        node.velY *= 0.98;
        if (Math.abs(node.offsetX) > 30) node.velX -= node.offsetX * 0.01;
        if (Math.abs(node.offsetY) > 30) node.velY -= node.offsetY * 0.01;

        const nx = p.x + node.offsetX + 50;
        const ny = p.y + node.offsetY - 30;

        // Flicker the "locked" state
        node.lockTimer++;
        if (node.lockTimer % 120 === 0) node.locked = !node.locked;

        // Connector line from tip to floating node
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(nx, ny);
        ctx.setLineDash([4, 6]);
        ctx.strokeStyle = "rgba(0, 255, 136, 0.4)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);

        // Small target dot at fingertip
        _drawTargetReticle(ctx, p.x, p.y, 12, "#00ff88", t + fi * 60, false);

        // Data card floating node
        _drawDataCard(ctx, nx, ny, fi, t, node.locked);
    });

    // Wrist scan bracket
    const wrist = lm(hand, 0, w, h);
    _drawScanBracket(ctx, wrist.x, wrist.y, 28, "#00ffcc", t);
}

function _drawTargetReticle(ctx, x, y, r, color, t, spin) {
    ctx.save();
    ctx.translate(x, y);
    if (spin) ctx.rotate(t * 0.015);

    ctx.strokeStyle = color;
    ctx.shadowBlur = 12;
    ctx.shadowColor = color;
    ctx.lineWidth = 1.5;

    // Four corner arcs
    const arcSize = Math.PI * 0.4;
    for (let i = 0; i < 4; i++) {
        const start = i * Math.PI / 2 - arcSize / 2;
        ctx.beginPath();
        ctx.arc(0, 0, r, start, start + arcSize);
        ctx.stroke();
    }

    // Center dot
    ctx.beginPath();
    ctx.arc(0, 0, 3, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.restore();
}

function _drawScanBracket(ctx, x, y, size, color, t) {
    const pulse = size + Math.sin(t * 0.025) * 3;
    const s = pulse;
    const c = 10; // Corner length
    ctx.strokeStyle = color;
    ctx.shadowBlur = 10;
    ctx.shadowColor = color;
    ctx.lineWidth = 2;

    // Four corner brackets
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    corners.forEach(([sx, sy]) => {
        const cx = x + sx * s;
        const cy = y + sy * s;
        ctx.beginPath();
        ctx.moveTo(cx, cy + sy * -c);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx + sx * -c, cy);
        ctx.stroke();
    });
    ctx.shadowBlur = 0;
}

function _drawDataCard(ctx, x, y, index, t, locked) {
    const w = 88;
    const h = 46;
    const color = locked ? "#00ff88" : "#00aaff";
    const alpha = 0.12 + Math.abs(Math.sin(t * 0.018 + index)) * 0.06;

    ctx.save();
    ctx.translate(x, y);

    // Card background
    ctx.fillStyle = `rgba(0, 10, 20, ${alpha + 0.4})`;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.shadowBlur = 8;
    ctx.shadowColor = color;
    _roundRect(ctx, -w / 2, -h / 2, w, h, 5);
    ctx.fill();
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Corner scan brackets inside card
    const cs = 7;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => {
        const bx = sx * (w / 2 - 3);
        const by = sy * (h / 2 - 3);
        ctx.beginPath();
        ctx.moveTo(bx, by - sy * cs);
        ctx.lineTo(bx, by);
        ctx.lineTo(bx - sx * cs, by);
        ctx.stroke();
    });

    // Status label
    ctx.font = "bold 9px Inter, monospace";
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.fillText(locked ? "● LOCKED" : "○ SCAN", 0, -10);

    // Data lines (fake readout)
    const fingerNames = ["THUMB", "INDEX", "MID", "RING", "PINKY"];
    ctx.font = "8px monospace";
    ctx.fillStyle = `rgba(${locked ? "0,255,136" : "0,170,255"}, 0.7)`;
    const val1 = ((Math.sin(t * 0.03 + index * 1.2) + 1) * 50).toFixed(1);
    const val2 = ((Math.cos(t * 0.025 + index) + 1) * 50).toFixed(1);
    ctx.fillText(`${fingerNames[index]}  ${val1}%`, 0, 4);
    ctx.fillText(`ΔVEC  ${val2}°`, 0, 15);

    ctx.restore();
}

function _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

// ─── Style Registry ────────────────────────────────────────────────────────
export const HAND_STYLES = [
    { id: "cyber", label: "💠 Cyber", fn: drawStyleCyber },
    { id: "strange", label: "🟠 Strange", fn: drawStyleStrange },
    { id: "neon", label: "🌈 Neon", fn: drawStyleNeon },
    { id: "ghost", label: "👻 Ghost", fn: drawStyleGhost },
    { id: "fire", label: "🔥 Fire", fn: drawStyleFire },
    { id: "scan", label: "🎯 Scan", fn: drawStyleScan },
];
