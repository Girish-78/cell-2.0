(() => {
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (min, max) => min + Math.random() * (max - min);

  const simCanvas = document.getElementById("simCanvas");
  const graphCanvas = document.getElementById("graphCanvas");
  const modeSelect = document.getElementById("modeSelect");
  const connectSwitch = document.getElementById("connectSwitch");
  const connectLabel = document.getElementById("connectLabel");
  const voltageRange = document.getElementById("voltageRange");
  const concRange = document.getElementById("concRange");
  const tempRange = document.getElementById("tempRange");
  const resetBtn = document.getElementById("resetBtn");
  const hintBtn = document.getElementById("hintBtn");

  const voltageValue = document.getElementById("voltageValue");
  const concValue = document.getElementById("concValue");
  const tempValue = document.getElementById("tempValue");

  const currentReadout = document.getElementById("currentReadout");
  const brightnessReadout = document.getElementById("brightnessReadout");
  const collisionReadout = document.getElementById("collisionReadout");
  const stateReadout = document.getElementById("stateReadout");

  const leftLayerBar = document.getElementById("leftLayerBar");
  const rightLayerBar = document.getElementById("rightLayerBar");
  const storedCol = document.getElementById("storedCol");
  const usedCol = document.getElementById("usedCol");
  const inputCol = document.getElementById("inputCol");
  const hintBox = document.getElementById("hintBox");

  if (!simCanvas || !graphCanvas) {
    return;
  }

  const simCtx = simCanvas.getContext("2d");
  const graphCtx = graphCanvas.getContext("2d");

  const defaults = {
    mode: "discharge",
    connected: false,
    voltage: 1.5,
    concentration: 70,
    temperature: 55,
    chargeLevel: 0.78,
    energySpent: 8,
    energyInput: 0,
    current: 0,
    brightness: 0,
    collisionRate: 0,
    reactionLeft: 0.15,
    reactionRight: 0.2,
    depositLeft: 0.16,
    depositRight: 0.21,
    showHints: true,
    time: 0
  };

  const state = { ...defaults };

  let geometry = null;
  let wirePath = { segments: [], total: 1 };
  let ions = [];
  let collisionFlashes = [];
  let electronPackets = [];
  let graphHistory = [];
  let graphTimer = 0;
  let lastFrameTime = performance.now();

  const hints = {
    open: [
      "Switch ON the circuit to let electrons move through the bulb and make it glow.",
      "Open circuit means no complete path, so current is almost zero.",
      "Try increasing voltage after connecting the circuit and observe the brighter glow."
    ],
    discharge: [
      "Positive ions drift toward the positive side reaction zone, negative ions drift opposite.",
      "More concentration means more ions in the liquid, so current usually increases.",
      "Watch the histogram: stored energy decreases while dissipated energy increases."
    ],
    charge: [
      "Charging mode pushes charges in reverse and stores energy back inside the cell.",
      "The bulb becomes dim because energy is now going into storage, not mainly into light.",
      "In charging mode, the stored-energy column should grow over time."
    ]
  };

  function roundedRectPath(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  function getGeometry() {
    const w = simCanvas.width;
    const h = simCanvas.height;

    const cell = {
      x: w * 0.14,
      y: h * 0.24,
      w: w * 0.72,
      h: h * 0.66,
      r: 22
    };

    const electrolyte = {
      x: cell.x + 16,
      y: cell.y + 20,
      w: cell.w - 32,
      h: cell.h - 32
    };

    const leftElectrode = {
      x: electrolyte.x + 18,
      y: electrolyte.y + 26,
      w: 24,
      h: electrolyte.h - 52
    };

    const rightElectrode = {
      x: electrolyte.x + electrolyte.w - 42,
      y: electrolyte.y + 26,
      w: 24,
      h: electrolyte.h - 52
    };

    const leftTerminal = {
      x: leftElectrode.x + leftElectrode.w / 2,
      y: cell.y - 20
    };

    const rightTerminal = {
      x: rightElectrode.x + rightElectrode.w / 2,
      y: cell.y - 20
    };

    const bulb = {
      x: w * 0.5,
      y: h * 0.12,
      r: 34
    };

    const wireY = bulb.y + 6;
    const wirePathPoints = [
      { x: leftTerminal.x, y: leftTerminal.y },
      { x: leftTerminal.x, y: wireY },
      { x: bulb.x - 48, y: wireY },
      { x: bulb.x + 48, y: wireY },
      { x: rightTerminal.x, y: wireY },
      { x: rightTerminal.x, y: rightTerminal.y }
    ];

    const ionBounds = {
      left: leftElectrode.x + leftElectrode.w + 10,
      right: rightElectrode.x - 10,
      top: electrolyte.y + 8,
      bottom: electrolyte.y + electrolyte.h - 8
    };

    return {
      w,
      h,
      cell,
      electrolyte,
      leftElectrode,
      rightElectrode,
      leftTerminal,
      rightTerminal,
      bulb,
      wireY,
      wirePathPoints,
      ionBounds
    };
  }

  function buildPath(points) {
    const segments = [];
    let total = 0;

    for (let i = 0; i < points.length - 1; i += 1) {
      const a = points[i];
      const b = points[i + 1];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len <= 0) {
        continue;
      }
      segments.push({
        ax: a.x,
        ay: a.y,
        bx: b.x,
        by: b.y,
        len,
        start: total
      });
      total += len;
    }

    return { segments, total: Math.max(total, 1) };
  }

  function pointOnPath(pathData, distance) {
    let target = distance % pathData.total;
    if (target < 0) {
      target += pathData.total;
    }

    for (const segment of pathData.segments) {
      if (target <= segment.start + segment.len) {
        const t = (target - segment.start) / segment.len;
        return {
          x: lerp(segment.ax, segment.bx, t),
          y: lerp(segment.ay, segment.by, t)
        };
      }
    }

    const last = pathData.segments[pathData.segments.length - 1];
    return { x: last.bx, y: last.by };
  }

  function targetSideForIon(type) {
    if (state.mode === "discharge") {
      return type === "positive" ? "right" : "left";
    }
    return type === "positive" ? "left" : "right";
  }

  function spawnIon(type, bounds) {
    return {
      type,
      r: 7,
      x: rand(bounds.left + 10, bounds.right - 10),
      y: rand(bounds.top + 8, bounds.bottom - 8),
      vx: rand(-22, 22),
      vy: rand(-22, 22)
    };
  }

  function targetIonCount() {
    return Math.round(30 + state.concentration * 0.88);
  }

  function rebuildIons() {
    if (!geometry) {
      return;
    }
    const bounds = geometry.ionBounds;
    const count = targetIonCount();
    const nextIons = [];

    for (let i = 0; i < count; i += 1) {
      const type = i % 2 === 0 ? "positive" : "negative";
      nextIons.push(spawnIon(type, bounds));
    }

    ions = nextIons;
  }

  function clampIonsToBounds() {
    if (!geometry) {
      return;
    }
    const bounds = geometry.ionBounds;
    for (const ion of ions) {
      ion.x = clamp(ion.x, bounds.left + ion.r, bounds.right - ion.r);
      ion.y = clamp(ion.y, bounds.top + ion.r, bounds.bottom - ion.r);
    }
  }

  function rebuildElectronPackets() {
    const count = 34;
    electronPackets = [];
    for (let i = 0; i < count; i += 1) {
      electronPackets.push({ offset: (i / count) * wirePath.total });
    }
  }

  function registerReaction(side, ion, bounds) {
    const boost = 0.08 + state.current * 0.03;

    if (side === "left") {
      state.reactionLeft = clamp(state.reactionLeft + boost, 0, 1);
      if (state.mode === "discharge") {
        state.depositLeft = clamp(state.depositLeft + 0.0038, 0, 1);
      } else {
        state.depositLeft = clamp(state.depositLeft - 0.003, 0, 1);
      }
      ion.x = bounds.left + ion.r + 1;
      ion.vx = Math.abs(ion.vx) * 0.4 + rand(8, 22);
    } else {
      state.reactionRight = clamp(state.reactionRight + boost, 0, 1);
      if (state.mode === "discharge") {
        state.depositRight = clamp(state.depositRight + 0.0038, 0, 1);
      } else {
        state.depositRight = clamp(state.depositRight - 0.003, 0, 1);
      }
      ion.x = bounds.right - ion.r - 1;
      ion.vx = -Math.abs(ion.vx) * 0.4 - rand(8, 22);
    }
  }

  function resizeCanvases() {
    const simHeight = window.innerWidth < 680 ? 390 : (window.innerWidth < 1080 ? 440 : 520);
    simCanvas.width = Math.max(340, Math.floor(simCanvas.clientWidth));
    simCanvas.height = simHeight;
    graphCanvas.width = Math.max(300, Math.floor(graphCanvas.clientWidth));
    graphCanvas.height = 190;
  }

  function rebuildGeometry() {
    const oldLength = wirePath.total;
    geometry = getGeometry();
    wirePath = buildPath(geometry.wirePathPoints);
    const ratio = wirePath.total / Math.max(oldLength, 1);

    if (electronPackets.length) {
      for (const packet of electronPackets) {
        packet.offset *= ratio;
      }
    } else {
      rebuildElectronPackets();
    }
    clampIonsToBounds();
  }

  function updateElectricalState(dt) {
    const voltageFactor = state.voltage / 1.5;
    const concentrationFactor = lerp(0.55, 1.22, state.concentration / 100);
    const temperatureFactor = lerp(0.72, 1.36, state.temperature / 100);

    let current = 0;
    if (state.connected) {
      if (state.mode === "discharge" && state.chargeLevel > 0.005) {
        current = 1.55 * voltageFactor * concentrationFactor * temperatureFactor * (0.2 + 0.8 * state.chargeLevel);
        state.chargeLevel = clamp(state.chargeLevel - current * 0.0105 * dt, 0, 1);
        state.energySpent = clamp(state.energySpent + current * state.voltage * dt * 0.8, 0, 100);
        state.energyInput = clamp(state.energyInput - current * dt * 0.08, 0, 100);
      }

      if (state.mode === "charge" && state.chargeLevel < 0.995) {
        current = 1.35 * voltageFactor * concentrationFactor * temperatureFactor * (0.2 + 0.8 * (1 - state.chargeLevel));
        state.chargeLevel = clamp(state.chargeLevel + current * 0.0095 * dt, 0, 1);
        state.energyInput = clamp(state.energyInput + current * state.voltage * dt * 0.78, 0, 100);
        state.energySpent = clamp(state.energySpent - current * dt * 0.1, 0, 100);
        state.depositLeft = clamp(state.depositLeft - dt * 0.02, 0, 1);
        state.depositRight = clamp(state.depositRight - dt * 0.02, 0, 1);
      }
    }

    state.current = current;
    state.brightness = state.connected && state.mode === "discharge" ? clamp(current / 2.4, 0, 1) : 0;
  }

  function updateIons(dt) {
    if (!geometry) {
      return;
    }
    const bounds = geometry.ionBounds;
    const temperatureDrive = lerp(26, 88, state.temperature / 100);
    const currentNorm = clamp(state.current / 2.4, 0, 1);
    const driftSpeed = state.connected ? lerp(14, 110, currentNorm) : 0;
    let frameCollisions = 0;

    for (const ion of ions) {
      ion.vx += rand(-temperatureDrive, temperatureDrive) * dt;
      ion.vy += rand(-temperatureDrive, temperatureDrive) * dt;

      if (state.connected) {
        const driftDirection = targetSideForIon(ion.type) === "right" ? 1 : -1;
        ion.vx += driftDirection * driftSpeed * dt;
      }

      ion.vx *= 0.96;
      ion.vy *= 0.96;
      ion.x += ion.vx * dt;
      ion.y += ion.vy * dt;

      if (ion.y <= bounds.top + ion.r) {
        ion.y = bounds.top + ion.r;
        ion.vy = Math.abs(ion.vy) * 0.82;
      } else if (ion.y >= bounds.bottom - ion.r) {
        ion.y = bounds.bottom - ion.r;
        ion.vy = -Math.abs(ion.vy) * 0.82;
      }

      if (ion.x <= bounds.left + ion.r) {
        ion.x = bounds.left + ion.r;
        if (state.connected && targetSideForIon(ion.type) === "left") {
          registerReaction("left", ion, bounds);
        } else {
          ion.vx = Math.abs(ion.vx) * 0.82;
        }
      } else if (ion.x >= bounds.right - ion.r) {
        ion.x = bounds.right - ion.r;
        if (state.connected && targetSideForIon(ion.type) === "right") {
          registerReaction("right", ion, bounds);
        } else {
          ion.vx = -Math.abs(ion.vx) * 0.82;
        }
      }
    }

    for (let i = 0; i < ions.length; i += 1) {
      for (let j = i + 1; j < ions.length; j += 1) {
        const a = ions[i];
        const b = ions[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDist = a.r + b.r;
        const distSq = dx * dx + dy * dy;
        if (distSq >= minDist * minDist || distSq === 0) {
          continue;
        }

        const distance = Math.sqrt(distSq);
        const nx = dx / distance;
        const ny = dy / distance;
        const overlap = minDist - distance;

        a.x -= nx * overlap * 0.5;
        a.y -= ny * overlap * 0.5;
        b.x += nx * overlap * 0.5;
        b.y += ny * overlap * 0.5;

        const relVx = b.vx - a.vx;
        const relVy = b.vy - a.vy;
        const impact = relVx * nx + relVy * ny;
        if (impact < 0) {
          const impulse = -impact * 0.56;
          a.vx -= impulse * nx;
          a.vy -= impulse * ny;
          b.vx += impulse * nx;
          b.vy += impulse * ny;
        }

        frameCollisions += 1;
        if (collisionFlashes.length < 120) {
          collisionFlashes.push({
            x: (a.x + b.x) * 0.5,
            y: (a.y + b.y) * 0.5,
            life: 0.2
          });
        }
      }
    }

    for (let i = collisionFlashes.length - 1; i >= 0; i -= 1) {
      collisionFlashes[i].life -= dt;
      if (collisionFlashes[i].life <= 0) {
        collisionFlashes.splice(i, 1);
      }
    }

    state.reactionLeft = Math.max(0, state.reactionLeft - dt * 0.56);
    state.reactionRight = Math.max(0, state.reactionRight - dt * 0.56);
    state.collisionRate = state.collisionRate * 0.82 + (frameCollisions / Math.max(0.001, dt)) * 0.18;
  }

  function updateElectrons(dt) {
    if (!state.connected || !wirePath.segments.length) {
      return;
    }
    const currentNorm = clamp(state.current / 2.4, 0, 1);
    const speed = 28 + currentNorm * 190;
    const direction = state.mode === "discharge" ? 1 : -1;

    for (const packet of electronPackets) {
      packet.offset += direction * speed * dt;
      if (packet.offset > wirePath.total) {
        packet.offset -= wirePath.total;
      } else if (packet.offset < 0) {
        packet.offset += wirePath.total;
      }
    }
  }

  function updateGraph(dt) {
    graphTimer += dt;
    if (graphTimer < 0.12) {
      return;
    }
    graphTimer = 0;
    graphHistory.push({
      current: state.current,
      brightness: state.brightness,
      charge: state.chargeLevel
    });
    if (graphHistory.length > 220) {
      graphHistory.shift();
    }
  }

  function drawBackground() {
    const grad = simCtx.createLinearGradient(0, 0, 0, geometry.h);
    grad.addColorStop(0, "#f8feff");
    grad.addColorStop(1, "#d9f2f8");
    simCtx.fillStyle = grad;
    simCtx.fillRect(0, 0, geometry.w, geometry.h);

    simCtx.strokeStyle = "rgba(20, 76, 92, 0.08)";
    simCtx.lineWidth = 1;
    for (let x = 0; x < geometry.w; x += 44) {
      simCtx.beginPath();
      simCtx.moveTo(x, 0);
      simCtx.lineTo(x, geometry.h);
      simCtx.stroke();
    }
  }

  function drawWireArrow(fromX, fromY, toX, toY) {
    const angle = Math.atan2(toY - fromY, toX - fromX);
    const head = 8;
    simCtx.beginPath();
    simCtx.moveTo(toX, toY);
    simCtx.lineTo(toX - head * Math.cos(angle - 0.45), toY - head * Math.sin(angle - 0.45));
    simCtx.lineTo(toX - head * Math.cos(angle + 0.45), toY - head * Math.sin(angle + 0.45));
    simCtx.closePath();
    simCtx.fill();
  }

  function drawWires() {
    const points = geometry.wirePathPoints;
    simCtx.lineCap = "round";
    simCtx.lineJoin = "round";

    simCtx.strokeStyle = "#5a6f7c";
    simCtx.lineWidth = 13;
    simCtx.beginPath();
    simCtx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i += 1) {
      simCtx.lineTo(points[i].x, points[i].y);
    }
    simCtx.stroke();

    simCtx.strokeStyle = "rgba(255, 255, 255, 0.44)";
    simCtx.lineWidth = 3.5;
    simCtx.beginPath();
    simCtx.moveTo(points[0].x, points[0].y - 2);
    for (let i = 1; i < points.length; i += 1) {
      simCtx.lineTo(points[i].x, points[i].y - 2);
    }
    simCtx.stroke();

    if (state.connected) {
      const leftToRight = state.mode === "discharge";
      simCtx.fillStyle = "rgba(52, 130, 170, 0.85)";
      const p1 = leftToRight
        ? { x: geometry.bulb.x - 82, y: geometry.wireY }
        : { x: geometry.bulb.x + 82, y: geometry.wireY };
      const p2 = leftToRight
        ? { x: geometry.bulb.x - 58, y: geometry.wireY }
        : { x: geometry.bulb.x + 58, y: geometry.wireY };
      drawWireArrow(p1.x, p1.y, p2.x, p2.y);
    }
  }

  function drawElectrons() {
    if (!state.connected) {
      return;
    }
    simCtx.fillStyle = "#64e7ff";
    simCtx.shadowColor = "rgba(60, 229, 255, 0.9)";
    simCtx.shadowBlur = 10;
    for (const packet of electronPackets) {
      const p = pointOnPath(wirePath, packet.offset);
      simCtx.beginPath();
      simCtx.arc(p.x, p.y, 3.2, 0, Math.PI * 2);
      simCtx.fill();
    }
    simCtx.shadowBlur = 0;
  }

  function drawBulb() {
    const { bulb, wireY } = geometry;
    const glow = state.brightness;

    if (glow > 0.02) {
      const glowGrad = simCtx.createRadialGradient(
        bulb.x,
        bulb.y,
        bulb.r * 0.2,
        bulb.x,
        bulb.y,
        bulb.r * (1.8 + glow)
      );
      glowGrad.addColorStop(0, `rgba(255, 235, 135, ${0.75 * glow + 0.08})`);
      glowGrad.addColorStop(1, "rgba(255, 235, 135, 0)");
      simCtx.fillStyle = glowGrad;
      simCtx.beginPath();
      simCtx.arc(bulb.x, bulb.y, bulb.r * (1.8 + glow), 0, Math.PI * 2);
      simCtx.fill();
    }

    const glassGrad = simCtx.createLinearGradient(bulb.x, bulb.y - bulb.r, bulb.x, bulb.y + bulb.r);
    glassGrad.addColorStop(0, glow > 0 ? "#fff8c6" : "#f4f9fd");
    glassGrad.addColorStop(1, glow > 0 ? "#ffd46c" : "#d8e7ef");
    simCtx.fillStyle = glassGrad;
    simCtx.strokeStyle = "#6d8290";
    simCtx.lineWidth = 2;
    simCtx.beginPath();
    simCtx.arc(bulb.x, bulb.y, bulb.r, 0, Math.PI * 2);
    simCtx.fill();
    simCtx.stroke();

    simCtx.fillStyle = "#6a6f72";
    roundedRectPath(simCtx, bulb.x - 14, wireY - 2, 28, 18, 5);
    simCtx.fill();

    simCtx.strokeStyle = "#8a6d42";
    simCtx.lineWidth = 2;
    simCtx.beginPath();
    simCtx.moveTo(bulb.x - 12, bulb.y + 4);
    simCtx.lineTo(bulb.x - 4, bulb.y - 3);
    simCtx.lineTo(bulb.x + 4, bulb.y + 3);
    simCtx.lineTo(bulb.x + 12, bulb.y - 4);
    simCtx.stroke();

    simCtx.fillStyle = "#2f4757";
    simCtx.font = "600 12px Trebuchet MS";
    simCtx.textAlign = "center";
    simCtx.fillText(state.mode === "charge" ? "charging line" : "bulb load", bulb.x, bulb.y + 62);

    if (state.mode === "charge" && state.connected) {
      const chargerX = bulb.x - 44;
      const chargerY = bulb.y - 92;
      roundedRectPath(simCtx, chargerX, chargerY, 88, 30, 8);
      simCtx.fillStyle = "#1f6b7e";
      simCtx.fill();
      simCtx.fillStyle = "#ecfeff";
      simCtx.font = "700 12px Trebuchet MS";
      simCtx.fillText("CHARGER", bulb.x, chargerY + 19);
      simCtx.fillStyle = "#ffdc75";
      simCtx.beginPath();
      simCtx.moveTo(bulb.x + 38, chargerY + 30);
      simCtx.lineTo(bulb.x + 46, chargerY + 44);
      simCtx.lineTo(bulb.x + 41, chargerY + 44);
      simCtx.lineTo(bulb.x + 47, chargerY + 56);
      simCtx.lineTo(bulb.x + 31, chargerY + 41);
      simCtx.lineTo(bulb.x + 36, chargerY + 41);
      simCtx.closePath();
      simCtx.fill();
    }
  }

  function drawCellBody() {
    const { cell, electrolyte, leftElectrode, rightElectrode } = geometry;

    simCtx.fillStyle = "rgba(31, 75, 94, 0.18)";
    roundedRectPath(simCtx, cell.x + 5, cell.y + 6, cell.w, cell.h, cell.r);
    simCtx.fill();

    const bodyGrad = simCtx.createLinearGradient(cell.x, cell.y, cell.x, cell.y + cell.h);
    bodyGrad.addColorStop(0, "#f2fbff");
    bodyGrad.addColorStop(1, "#d2e9f2");
    simCtx.fillStyle = bodyGrad;
    simCtx.strokeStyle = "#8db7c6";
    simCtx.lineWidth = 2;
    roundedRectPath(simCtx, cell.x, cell.y, cell.w, cell.h, cell.r);
    simCtx.fill();
    simCtx.stroke();

    simCtx.fillStyle = "rgba(214, 241, 249, 0.92)";
    simCtx.beginPath();
    simCtx.ellipse(cell.x + cell.w / 2, cell.y, cell.w * 0.49, 18, 0, 0, Math.PI * 2);
    simCtx.fill();

    simCtx.fillStyle = "rgba(164, 222, 236, 0.84)";
    simCtx.beginPath();
    simCtx.ellipse(cell.x + cell.w / 2, cell.y + cell.h, cell.w * 0.49, 18, 0, 0, Math.PI * 2);
    simCtx.fill();

    const waveTop = electrolyte.y + electrolyte.h * 0.18;
    const waveAmp = 2.5 + state.current * 0.45;
    simCtx.fillStyle = "rgba(74, 197, 220, 0.36)";
    simCtx.beginPath();
    simCtx.moveTo(electrolyte.x, electrolyte.y + electrolyte.h);
    simCtx.lineTo(electrolyte.x, waveTop);
    for (let x = electrolyte.x; x <= electrolyte.x + electrolyte.w; x += 7) {
      const y = waveTop + Math.sin(x * 0.045 + state.time * 2.8) * waveAmp;
      simCtx.lineTo(x, y);
    }
    simCtx.lineTo(electrolyte.x + electrolyte.w, electrolyte.y + electrolyte.h);
    simCtx.closePath();
    simCtx.fill();

    drawElectrode(leftElectrode, "#2f78b8", state.reactionLeft);
    drawElectrode(rightElectrode, "#dd5f44", state.reactionRight);

    const leftLayerHeight = 8 + state.depositLeft * 70;
    const rightLayerHeight = 8 + state.depositRight * 70;

    simCtx.fillStyle = "rgba(74, 128, 210, 0.82)";
    simCtx.fillRect(
      leftElectrode.x + leftElectrode.w + 7,
      leftElectrode.y + leftElectrode.h - leftLayerHeight,
      10,
      leftLayerHeight
    );

    simCtx.fillStyle = "rgba(234, 128, 73, 0.83)";
    simCtx.fillRect(
      rightElectrode.x - 17,
      rightElectrode.y + rightElectrode.h - rightLayerHeight,
      10,
      rightLayerHeight
    );

    drawTerminal(geometry.leftTerminal, "-", "#2f78b8");
    drawTerminal(geometry.rightTerminal, "+", "#dd5f44");

    simCtx.fillStyle = "#1a5566";
    simCtx.font = "600 12px Trebuchet MS";
    simCtx.textAlign = "left";
    simCtx.fillText("Electrolyte with moving ions", electrolyte.x + 10, electrolyte.y + 18);
    simCtx.fillText("Layer growth", leftElectrode.x + leftElectrode.w + 4, leftElectrode.y - 8);
    simCtx.fillText("Layer growth", rightElectrode.x - 42, rightElectrode.y - 8);
  }

  function drawElectrode(electrode, color, reactionStrength) {
    const grad = simCtx.createLinearGradient(electrode.x, electrode.y, electrode.x + electrode.w, electrode.y);
    grad.addColorStop(0, color);
    grad.addColorStop(1, "#f2f7fa");
    simCtx.fillStyle = grad;
    simCtx.strokeStyle = "rgba(20, 42, 52, 0.32)";
    roundedRectPath(simCtx, electrode.x, electrode.y, electrode.w, electrode.h, 5);
    simCtx.fill();
    simCtx.stroke();

    if (reactionStrength > 0.01) {
      simCtx.fillStyle = `rgba(255, 255, 210, ${0.12 + reactionStrength * 0.28})`;
      simCtx.fillRect(electrode.x - 5, electrode.y, electrode.w + 10, electrode.h);
    }
  }

  function drawTerminal(point, label, color) {
    simCtx.fillStyle = color;
    simCtx.beginPath();
    simCtx.arc(point.x, point.y, 13, 0, Math.PI * 2);
    simCtx.fill();
    simCtx.strokeStyle = "rgba(0, 0, 0, 0.24)";
    simCtx.stroke();
    simCtx.fillStyle = "#ffffff";
    simCtx.font = "700 14px Trebuchet MS";
    simCtx.textAlign = "center";
    simCtx.fillText(label, point.x, point.y + 5);
  }

  function drawIonsAndFlashes() {
    const { electrolyte } = geometry;
    simCtx.save();
    roundedRectPath(simCtx, electrolyte.x, electrolyte.y, electrolyte.w, electrolyte.h, 16);
    simCtx.clip();

    for (const flash of collisionFlashes) {
      const alpha = clamp(flash.life / 0.2, 0, 1);
      simCtx.fillStyle = `rgba(255, 255, 255, ${alpha * 0.9})`;
      simCtx.beginPath();
      simCtx.arc(flash.x, flash.y, 2 + alpha * 4, 0, Math.PI * 2);
      simCtx.fill();
    }

    for (const ion of ions) {
      const isPositive = ion.type === "positive";
      simCtx.fillStyle = isPositive ? "#3bbf6f" : "#f2a33d";
      simCtx.beginPath();
      simCtx.arc(ion.x, ion.y, ion.r, 0, Math.PI * 2);
      simCtx.fill();

      simCtx.fillStyle = "rgba(13, 33, 41, 0.9)";
      simCtx.font = "700 10px Trebuchet MS";
      simCtx.textAlign = "center";
      simCtx.fillText(isPositive ? "+" : "-", ion.x, ion.y + 3);
    }

    simCtx.restore();
  }

  function drawGraph() {
    const w = graphCanvas.width;
    const h = graphCanvas.height;
    const marginLeft = 30;
    const marginTop = 16;
    const marginBottom = 22;
    const innerW = w - marginLeft - 12;
    const innerH = h - marginTop - marginBottom;

    graphCtx.fillStyle = "#102d38";
    graphCtx.fillRect(0, 0, w, h);

    graphCtx.strokeStyle = "rgba(177, 228, 245, 0.2)";
    graphCtx.lineWidth = 1;
    for (let i = 0; i <= 4; i += 1) {
      const y = marginTop + (innerH / 4) * i;
      graphCtx.beginPath();
      graphCtx.moveTo(marginLeft, y);
      graphCtx.lineTo(w - 10, y);
      graphCtx.stroke();
    }

    graphCtx.strokeStyle = "rgba(198, 236, 246, 0.7)";
    graphCtx.beginPath();
    graphCtx.moveTo(marginLeft, marginTop);
    graphCtx.lineTo(marginLeft, h - marginBottom);
    graphCtx.lineTo(w - 10, h - marginBottom);
    graphCtx.stroke();

    graphCtx.fillStyle = "rgba(228, 250, 255, 0.88)";
    graphCtx.font = "11px Trebuchet MS";
    graphCtx.fillText("2.4", 4, marginTop + 4);
    graphCtx.fillText("1.2", 4, marginTop + innerH / 2 + 4);
    graphCtx.fillText("0", 11, marginTop + innerH + 4);

    if (graphHistory.length < 2) {
      return;
    }

    const drawSeries = (getValue, color, width) => {
      graphCtx.strokeStyle = color;
      graphCtx.lineWidth = width;
      graphCtx.beginPath();

      const count = graphHistory.length - 1;
      for (let i = 0; i < graphHistory.length; i += 1) {
        const x = marginLeft + (i / count) * innerW;
        const v = clamp(getValue(graphHistory[i]), 0, 1);
        const y = marginTop + (1 - v) * innerH;
        if (i === 0) {
          graphCtx.moveTo(x, y);
        } else {
          graphCtx.lineTo(x, y);
        }
      }
      graphCtx.stroke();
    };

    drawSeries((point) => point.current / 2.4, "#6be4ff", 2.2);
    drawSeries((point) => point.brightness, "#ffd467", 2);
    drawSeries((point) => point.charge, "#61cd7e", 2);

    graphCtx.fillStyle = "#6be4ff";
    graphCtx.fillRect(w - 156, 8, 10, 3);
    graphCtx.fillStyle = "#d9f8ff";
    graphCtx.fillText("Current", w - 142, 12);

    graphCtx.fillStyle = "#ffd467";
    graphCtx.fillRect(w - 96, 8, 10, 3);
    graphCtx.fillStyle = "#d9f8ff";
    graphCtx.fillText("Brightness", w - 82, 12);

    graphCtx.fillStyle = "#61cd7e";
    graphCtx.fillRect(w - 30, 8, 10, 3);
    graphCtx.fillStyle = "#d9f8ff";
    graphCtx.fillText("Charge", w - 16, 12);
  }

  function drawScene() {
    if (!geometry) {
      return;
    }
    drawBackground();
    drawWires();
    drawElectrons();
    drawBulb();
    drawCellBody();
    drawIonsAndFlashes();

    simCtx.fillStyle = "#194859";
    simCtx.font = "600 12px Trebuchet MS";
    simCtx.textAlign = "left";
    const flowLabel = state.connected
      ? (state.mode === "discharge" ? "Electron flow: negative terminal to positive terminal" : "Electron flow reversed for charging")
      : "Electron flow: no complete path";
    simCtx.fillText(flowLabel, 18, 20);
  }

  function updateHintBox() {
    if (!state.showHints) {
      hintBox.classList.add("hidden");
      return;
    }

    hintBox.classList.remove("hidden");
    let set = hints.open;
    if (state.connected) {
      set = state.mode === "discharge" ? hints.discharge : hints.charge;
    }
    const index = Math.floor(state.time / 6) % set.length;
    hintBox.textContent = set[index];
  }

  function updateReadouts() {
    currentReadout.textContent = `${state.current.toFixed(2)} A`;
    brightnessReadout.textContent = `${Math.round(state.brightness * 100)}%`;
    collisionReadout.textContent = `${Math.round(state.collisionRate)} /s`;

    if (!state.connected) {
      stateReadout.textContent = "Circuit Open";
    } else if (state.mode === "discharge") {
      stateReadout.textContent = "Discharging";
    } else {
      stateReadout.textContent = "Charging";
    }

    connectLabel.textContent = state.connected ? "Closed" : "Open";

    leftLayerBar.style.width = `${Math.round(state.depositLeft * 100)}%`;
    rightLayerBar.style.width = `${Math.round(state.depositRight * 100)}%`;

    const toHistHeight = (v) => `${Math.round(8 + clamp(v, 0, 1) * 106)}px`;
    storedCol.style.height = toHistHeight(state.chargeLevel);
    usedCol.style.height = toHistHeight(state.energySpent / 100);
    inputCol.style.height = toHistHeight(state.energyInput / 100);

    voltageValue.textContent = `${state.voltage.toFixed(2)} V`;
    concValue.textContent = `${Math.round(state.concentration)}%`;
    tempValue.textContent = `${Math.round(state.temperature)}%`;
  }

  function resetSimulation() {
    state.mode = defaults.mode;
    state.connected = defaults.connected;
    state.voltage = defaults.voltage;
    state.concentration = defaults.concentration;
    state.temperature = defaults.temperature;
    state.chargeLevel = defaults.chargeLevel;
    state.energySpent = defaults.energySpent;
    state.energyInput = defaults.energyInput;
    state.current = defaults.current;
    state.brightness = defaults.brightness;
    state.collisionRate = defaults.collisionRate;
    state.reactionLeft = defaults.reactionLeft;
    state.reactionRight = defaults.reactionRight;
    state.depositLeft = defaults.depositLeft;
    state.depositRight = defaults.depositRight;
    state.time = 0;

    modeSelect.value = state.mode;
    connectSwitch.checked = state.connected;
    voltageRange.value = String(state.voltage);
    concRange.value = String(state.concentration);
    tempRange.value = String(state.temperature);

    graphHistory = [];
    graphTimer = 0;
    collisionFlashes = [];

    rebuildIons();
    rebuildElectronPackets();
    updateReadouts();
    updateHintBox();
  }

  function installEvents() {
    modeSelect.addEventListener("change", () => {
      state.mode = modeSelect.value;
    });

    connectSwitch.addEventListener("change", () => {
      state.connected = connectSwitch.checked;
    });

    voltageRange.addEventListener("input", () => {
      state.voltage = Number(voltageRange.value);
    });

    concRange.addEventListener("input", () => {
      state.concentration = Number(concRange.value);
      rebuildIons();
    });

    tempRange.addEventListener("input", () => {
      state.temperature = Number(tempRange.value);
    });

    resetBtn.addEventListener("click", () => {
      resetSimulation();
    });

    hintBtn.addEventListener("click", () => {
      state.showHints = !state.showHints;
      hintBtn.textContent = state.showHints ? "Hide Hints" : "Show Hints";
      updateHintBox();
    });

    window.addEventListener("resize", () => {
      resizeCanvases();
      rebuildGeometry();
      if (!ions.length) {
        rebuildIons();
      }
    });
  }

  function tick(now) {
    const dt = Math.min(0.035, Math.max(0.008, (now - lastFrameTime) / 1000));
    lastFrameTime = now;
    state.time += dt;

    updateElectricalState(dt);
    updateIons(dt);
    updateElectrons(dt);
    updateGraph(dt);

    drawScene();
    drawGraph();
    updateReadouts();
    updateHintBox();

    requestAnimationFrame(tick);
  }

  function init() {
    resizeCanvases();
    rebuildGeometry();
    rebuildIons();
    rebuildElectronPackets();
    installEvents();
    updateReadouts();
    updateHintBox();
    requestAnimationFrame(tick);
  }

  init();
})();
