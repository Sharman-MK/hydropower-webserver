/**
 * Residential Archimedes Screw Hydro Power System Simulation & Telemetry Engine
 */

// System State Definition
const state = {
  // Hydraulics
  flowRate: 90,           // Liters per second (0 - 150 L/s)
  headHeight: 3.2,        // Meters (1.0 - 5.0 m)
  screwEfficiency: 0.85,  // 85% Archimedes Screw efficiency
  rpm: 0,
  hydroPowerKW: 0,

  // 12.8kW Generator (230V DC)
  genMaxKW: 12.8,
  genVoltageDC: 230,     // 230V DC Nominal
  genEfficiency: 0.92,
  genPowerKW: 0,
  genCurrentA: 0,
  genTempC: 42,

  // Safety & Protection Hub
  breakerTripped: false,
  breakerRatingA: 190,   // 190A Breaker limit
  dcLineCurrentA: 0,
  spdStatus: 'NORMAL',    // NORMAL | PROTECTION_ACTIVE | FAULT
  spdClampedVoltage: 230,

  // 40V Battery Storage System
  batNominalV: 40,        // 40V DC Battery bank
  batCapacityKWh: 16.0,   // 16 kWh capacity
  batSoc: 82.5,           // % SoC
  batPowerKW: 0,          // Positive = charging, Negative = discharging
  batCurrentA: 0,         // Amperes
  batTempC: 28,

  // 8kW Hybrid Inverter (240V AC)
  invMaxKW: 8.0,
  invEfficiency: 0.95,
  invOutputVoltageAC: 240, // 240V AC
  invFrequencyHz: 50,
  invPowerKW: 0,
  invMode: 'HYBRID',      // HYBRID | OFFGRID | GRID_BACKUP

  // Residential Load Center
  appliances: {
    hvac: { name: 'HVAC Heat Pump', powerW: 3200, active: true },
    ev: { name: 'EV Charger (Level 1/2)', powerW: 2400, active: false },
    heater: { name: 'Smart Water Heater', powerW: 1800, active: true },
    kitchen: { name: 'Kitchen & Fridge', powerW: 950, active: true },
    lights: { name: 'LED Lighting & Smart Home', powerW: 350, active: true },
    media: { name: 'Workstation & TV', powerW: 500, active: true }
  },
  totalLoadKW: 0,

  // UI Visualization states
  screwAngle: 0,
  particles: [],
  chartHistory: [],
  maxHistoryLength: 60,
  alertMessage: null,
  alertType: 'info'
};

// DOM References
let screwCanvas, screwCtx;
let sineCanvas, sineCtx;
let analyticsCanvas, analyticsCtx;

// Initialize System on DOM Load
document.addEventListener('DOMContentLoaded', () => {
  initCanvases();
  initEventListeners();
  initParticles();

  // Main Telemetry & Physics Loop (60 FPS & 1s Tick)
  requestAnimationFrame(animLoop);
  setInterval(telemetryTick, 1000);
});

// Canvas Setup
function initCanvases() {
  screwCanvas = document.getElementById('screwCanvas');
  screwCtx = screwCanvas ? screwCanvas.getContext('2d') : null;

  sineCanvas = document.getElementById('sineCanvas');
  sineCtx = sineCanvas ? sineCanvas.getContext('2d') : null;

  analyticsCanvas = document.getElementById('analyticsCanvas');
  analyticsCtx = analyticsCanvas ? analyticsCanvas.getContext('2d') : null;

  resizeCanvases();
  window.addEventListener('resize', resizeCanvases);
}

function resizeCanvases() {
  if (screwCanvas) {
    screwCanvas.width = screwCanvas.clientWidth * window.devicePixelRatio;
    screwCanvas.height = screwCanvas.clientHeight * window.devicePixelRatio;
  }
  if (sineCanvas) {
    sineCanvas.width = sineCanvas.clientWidth * window.devicePixelRatio;
    sineCanvas.height = sineCanvas.clientHeight * window.devicePixelRatio;
  }
  if (analyticsCanvas) {
    analyticsCanvas.width = analyticsCanvas.clientWidth * window.devicePixelRatio;
    analyticsCanvas.height = analyticsCanvas.clientHeight * window.devicePixelRatio;
  }
}

// Hydraulic & Electrical Physics Core Engine
function updatePhysics() {
  // 1. Archimedes Screw Mechanical Physics: P = rho * g * Q * H * eta
  // Q in m^3/s = L/s / 1000
  const flowM3s = state.flowRate / 1000;
  const rawHydroWatts = 9810 * flowM3s * state.headHeight * state.screwEfficiency; // Joules/sec = Watts
  state.hydroPowerKW = rawHydroWatts / 1000;
  state.rpm = (state.flowRate * 0.85) * (state.headHeight / 3.0);

  // 2. 12.8kW DC Generator Output (Fixed 230V DC)
  const maxGenInput = state.genMaxKW / state.genEfficiency;
  const actualHydroKWUsed = Math.min(state.hydroPowerKW, maxGenInput);
  state.genPowerKW = actualHydroKWUsed * state.genEfficiency;

  // Voltage & Current output
  if (state.breakerTripped) {
    state.genCurrentA = 0;
    state.dcLineCurrentA = 0;
  } else {
    state.genCurrentA = (state.genPowerKW * 1000) / state.genVoltageDC;
  }

  // 3. Residential Appliance Load Summation
  let loadWatts = 0;
  for (const key in state.appliances) {
    if (state.appliances[key].active) {
      loadWatts += state.appliances[key].powerW;
    }
  }
  state.totalLoadKW = loadWatts / 1000;

  // 4. 8kW Hybrid Inverter AC Power Demand
  // Check if Inverter exceeds 8kW continuous rating
  let requestedInverterKW = state.totalLoadKW;
  if (requestedInverterKW > state.invMaxKW) {
    requestedInverterKW = state.invMaxKW;
    triggerAlert('Inverter overload! Load clipped to 8.0 kW max capacity.', 'warning');
  }
  state.invPowerKW = requestedInverterKW;

  // DC Power required by Inverter from the DC Bus (including 95% inverter efficiency)
  const requiredDcPowerKW = state.invPowerKW / state.invEfficiency;

  // 5. DC Bus & 40V Battery Power Balance
  if (state.breakerTripped) {
    // Generator disconnected from DC bus by 190A breaker
    // Inverter powered solely by 40V Battery
    state.batPowerKW = -requiredDcPowerKW;
  } else {
    // Net Power = Generator Output - Inverter DC Demand
    // Positive = Surplus hydro power charges 40V battery
    // Negative = Deficit hydro power discharges 40V battery
    state.batPowerKW = state.genPowerKW - requiredDcPowerKW;
  }

  // Calculate 40V Battery Current (P = V * I) -> I = P / 40V
  state.batCurrentA = (state.batPowerKW * 1000) / state.batNominalV;

  // Total DC Line Current passing through Breaker (from Gen + Battery discharge)
  if (state.breakerTripped) {
    state.dcLineCurrentA = 0;
  } else {
    const dcLoadCurrentA = (requiredDcPowerKW * 1000) / state.genVoltageDC;
    state.dcLineCurrentA = Math.max(0, dcLoadCurrentA);
  }

  // Overcurrent Check: 190A Breaker Trip Detection
  // If battery discharge current OR generator line current exceeds 190A breaker rating
  const batteryDischargeA = Math.abs(Math.min(0, state.batCurrentA));
  if ((batteryDischargeA > state.breakerRatingA || state.dcLineCurrentA > state.breakerRatingA) && !state.breakerTripped) {
    state.breakerTripped = true;
    triggerAlert(`190A BREAKER TRIPPED! Current reached ${(Math.max(batteryDischargeA, state.dcLineCurrentA)).toFixed(1)}A. Circuit isolated for safety!`, 'danger');
  }

  // Battery SoC Update
  const batteryDeltaKW = state.batPowerKW;
  // Convert 1 second tick to % change: (kW / 3600s) / 16kWh * 100%
  const socDeltaPercent = (batteryDeltaKW / 3600) / state.batCapacityKWh * 100;
  state.batSoc = Math.max(0, Math.min(100, state.batSoc + socDeltaPercent));
}

// Alert Toast Trigger
function triggerAlert(msg, type = 'info') {
  const toast = document.getElementById('alertToast');
  const textElem = document.getElementById('alertText');
  if (!toast || !textElem) return;

  textElem.textContent = msg;
  toast.className = `alert-toast show ${type}`;

  setTimeout(() => {
    toast.classList.remove('show');
  }, 4500);
}

// UI DOM Updates
function updateUI() {
  // Metrics Header
  setText('genPowerMetric', `${state.genPowerKW.toFixed(2)} kW`);
  setText('loadPowerMetric', `${state.totalLoadKW.toFixed(2)} kW`);
  setText('batSocMetric', `${state.batSoc.toFixed(1)} %`);
  setText('invPowerMetric', `${state.invPowerKW.toFixed(2)} kW`);

  // Hydro Control Labels
  setText('valFlowRate', `${state.flowRate} L/s`);
  setText('valHeadHeight', `${state.headHeight.toFixed(1)} m`);
  setText('valRpm', `${Math.round(state.rpm)} RPM`);
  setText('valHydroWatts', `${(state.hydroPowerKW * 1000).toFixed(0)} W`);

  // Schematic Node Values
  setText('nodeHydroPower', `${state.hydroPowerKW.toFixed(2)} kW`);
  setText('nodeGenVoltage', `${state.breakerTripped ? '0.0' : state.genVoltageDC} V DC`);
  setText('nodeGenCurrent', `${state.genCurrentA.toFixed(1)} A`);

  setText('nodeBreakerCurrent', `${state.dcLineCurrentA.toFixed(1)} A / 190A`);
  const breakerStatusPill = document.getElementById('breakerStatusPill');
  if (breakerStatusPill) {
    if (state.breakerTripped) {
      breakerStatusPill.textContent = 'TRIPPED (OPEN)';
      breakerStatusPill.className = 'node-badge status-danger';
    } else {
      breakerStatusPill.textContent = 'CLOSED (NORMAL)';
      breakerStatusPill.className = 'node-badge status-success';
    }
  }

  setText('nodeBatVoltage', `${state.batNominalV}V DC`);
  setText('nodeBatCurrent', `${state.batCurrentA >= 0 ? '+' : ''}${state.batCurrentA.toFixed(1)} A`);

  setText('nodeInvVoltage', `${state.invOutputVoltageAC}V AC`);
  setText('nodeInvLoad', `${state.invPowerKW.toFixed(2)} kW`);

  // SPD Status Display
  const spdElem = document.getElementById('spdStatusText');
  if (spdElem) {
    spdElem.textContent = state.spdStatus;
    spdElem.style.color = state.spdStatus === 'NORMAL' ? 'var(--ac-green)' : 'var(--warning-yellow)';
  }

  // Total efficiency math
  const systemEfficiency = state.hydroPowerKW > 0 ? Math.min(99.9, (state.invPowerKW / state.hydroPowerKW) * 100) : 0;
  setText('valSysEfficiency', `${systemEfficiency.toFixed(1)}%`);

  // Appliance Power Balance bar
  const netPower = state.genPowerKW - state.totalLoadKW;
  const netElem = document.getElementById('valNetPower');
  if (netElem) {
    netElem.textContent = `${netPower >= 0 ? '+' : ''}${netPower.toFixed(2)} kW`;
    netElem.style.color = netPower >= 0 ? 'var(--ac-green)' : 'var(--danger-red)';
  }
}

function setText(id, text) {
  const elem = document.getElementById(id);
  if (elem) elem.textContent = text;
}

// Particle Engine for Archimedes Screw Trough
function initParticles() {
  state.particles = [];
  for (let i = 0; i < 40; i++) {
    state.particles.push({
      x: Math.random(),
      y: Math.random(),
      speed: 0.005 + Math.random() * 0.01,
      size: 2 + Math.random() * 3
    });
  }
}

// Render Archimedes Screw Canvas Animation
function drawScrew() {
  if (!screwCtx || !screwCanvas) return;
  const dpr = window.devicePixelRatio || 1;
  const w = screwCanvas.width;
  const h = screwCanvas.height;

  screwCtx.clearRect(0, 0, w, h);

  // Background Trough Gradient
  const bgGrad = screwCtx.createLinearGradient(0, 0, w, h);
  bgGrad.addColorStop(0, '#060a17');
  bgGrad.addColorStop(1, '#0b1329');
  screwCtx.fillStyle = bgGrad;
  screwCtx.fillRect(0, 0, w, h);

  // Axis Geometry
  const startX = w * 0.12;
  const startY = h * 0.25;
  const endX = w * 0.88;
  const endY = h * 0.78;

  const dx = endX - startX;
  const dy = endY - startY;
  const length = Math.sqrt(dx * dx + dy * dy);
  const angle = Math.atan2(dy, dx);

  screwCtx.save();
  screwCtx.translate(startX, startY);
  screwCtx.rotate(angle);

  // 1. Draw Outer Cylinder Trough
  const screwRadius = h * 0.15 * dpr;
  screwCtx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
  screwCtx.lineWidth = 4 * dpr;
  screwCtx.fillStyle = 'rgba(15, 23, 42, 0.6)';

  screwCtx.beginPath();
  screwCtx.rect(0, -screwRadius - 6 * dpr, length, screwRadius * 2 + 12 * dpr);
  screwCtx.fill();
  screwCtx.stroke();

  // 2. Draw Cascading Water Stream in Trough
  const flowRatio = state.flowRate / 150;
  screwCtx.fillStyle = `rgba(0, 242, 254, ${0.2 + flowRatio * 0.3})`;
  screwCtx.fillRect(0, 0, length, screwRadius * 0.8);

  // Water flow particles
  state.particles.forEach(p => {
    p.x += p.speed * (state.rpm / 60 + 0.2);
    if (p.x > 1) p.x = 0;

    const px = p.x * length;
    const py = (p.y - 0.5) * screwRadius * 1.5;

    screwCtx.fillStyle = 'rgba(255, 255, 255, 0.7)';
    screwCtx.beginPath();
    screwCtx.arc(px, py, p.size * dpr, 0, Math.PI * 2);
    screwCtx.fill();
  });

  // 3. Draw Rotating Archimedes Helical Threads
  state.screwAngle += (state.rpm / 60) * 0.1;
  const turns = 8;
  const turnLength = length / turns;

  screwCtx.strokeStyle = '#00f2fe';
  screwCtx.lineWidth = 5 * dpr;
  screwCtx.shadowColor = '#00f2fe';
  screwCtx.shadowBlur = 12 * dpr;

  for (let i = 0; i < turns; i++) {
    const xBase = i * turnLength;

    screwCtx.beginPath();
    for (let t = 0; t <= Math.PI * 2; t += 0.1) {
      const x = xBase + (t / (Math.PI * 2)) * turnLength;
      const y = Math.sin(t + state.screwAngle) * screwRadius;

      if (t === 0) screwCtx.moveTo(x, y);
      else screwCtx.lineTo(x, y);
    }
    screwCtx.stroke();
  }

  // 4. Central Shaft
  screwCtx.shadowBlur = 0;
  screwCtx.fillStyle = '#64748b';
  screwCtx.fillRect(0, -8 * dpr, length, 16 * dpr);

  screwCtx.restore();

  // Draw Generator Housing at Lower End
  screwCtx.save();
  screwCtx.translate(endX, endY);
  screwCtx.fillStyle = '#ffb703';
  screwCtx.shadowColor = '#ffb703';
  screwCtx.shadowBlur = 15 * dpr;
  screwCtx.beginPath();
  screwCtx.arc(0, 0, 24 * dpr, 0, Math.PI * 2);
  screwCtx.fill();

  screwCtx.fillStyle = '#070a12';
  screwCtx.font = `bold ${10 * dpr}px JetBrains Mono`;
  screwCtx.textAlign = 'center';
  screwCtx.textBaseline = 'middle';
  screwCtx.fillText('12.8kW DC', 0, 0);
  screwCtx.restore();
}

// Render Pure Sine Wave AC Output Canvas
function drawSineWave() {
  if (!sineCtx || !sineCanvas) return;
  const dpr = window.devicePixelRatio || 1;
  const w = sineCanvas.width;
  const h = sineCanvas.height;

  sineCtx.clearRect(0, 0, w, h);

  // Background Grid Lines
  sineCtx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  sineCtx.lineWidth = 1 * dpr;

  // Horizontal Center Axis
  sineCtx.beginPath();
  sineCtx.moveTo(0, h / 2);
  sineCtx.lineTo(w, h / 2);
  sineCtx.stroke();

  // Sine Wave plot
  if (state.invPowerKW > 0) {
    sineCtx.beginPath();
    sineCtx.strokeStyle = '#00e676';
    sineCtx.lineWidth = 3 * dpr;
    sineCtx.shadowColor = '#00e676';
    sineCtx.shadowBlur = 10 * dpr;

    const amplitude = (h / 2) * 0.7;
    const frequency = 0.03;
    const speed = Date.now() * 0.005;

    for (let x = 0; x < w; x += 2 * dpr) {
      const y = h / 2 + Math.sin(x * frequency + speed) * amplitude;
      if (x === 0) sineCtx.moveTo(x, y);
      else sineCtx.lineTo(x, y);
    }
    sineCtx.stroke();
  }

  // Label Overlay
  sineCtx.shadowBlur = 0;
  sineCtx.fillStyle = '#94a3b8';
  sineCtx.font = `${11 * dpr}px JetBrains Mono`;
  sineCtx.fillText('240V AC Pure Sine Wave (50Hz)', 10 * dpr, 20 * dpr);
}

// Telemetry History Graph
function drawAnalytics() {
  if (!analyticsCtx || !analyticsCanvas) return;
  const dpr = window.devicePixelRatio || 1;
  const w = analyticsCanvas.width;
  const h = analyticsCanvas.height;

  analyticsCtx.clearRect(0, 0, w, h);

  if (state.chartHistory.length < 2) return;

  const maxKW = 14;
  const stepX = w / (state.maxHistoryLength - 1);

  // Hydro Power Line (Cyan)
  analyticsCtx.beginPath();
  analyticsCtx.strokeStyle = '#00f2fe';
  analyticsCtx.lineWidth = 2 * dpr;
  state.chartHistory.forEach((pt, i) => {
    const x = i * stepX;
    const y = h - (pt.genKW / maxKW) * h * 0.85 - 10 * dpr;
    if (i === 0) analyticsCtx.moveTo(x, y);
    else analyticsCtx.lineTo(x, y);
  });
  analyticsCtx.stroke();

  // Residential Load Line (Green)
  analyticsCtx.beginPath();
  analyticsCtx.strokeStyle = '#00e676';
  analyticsCtx.lineWidth = 2 * dpr;
  state.chartHistory.forEach((pt, i) => {
    const x = i * stepX;
    const y = h - (pt.loadKW / maxKW) * h * 0.85 - 10 * dpr;
    if (i === 0) analyticsCtx.moveTo(x, y);
    else analyticsCtx.lineTo(x, y);
  });
  analyticsCtx.stroke();
}

// Main 60FPS Animation Loop
function animLoop() {
  drawScrew();
  drawSineWave();
  drawAnalytics();
  requestAnimationFrame(animLoop);
}

// 1s Telemetry Record Tick
function telemetryTick() {
  updatePhysics();
  updateUI();

  // Push to chart history
  state.chartHistory.push({
    genKW: state.genPowerKW,
    loadKW: state.totalLoadKW,
    soc: state.batSoc
  });

  if (state.chartHistory.length > state.maxHistoryLength) {
    state.chartHistory.shift();
  }
}

// Event Listeners for Controls
function initEventListeners() {
  // Water Flow Slider
  const flowSlider = document.getElementById('inputFlowRate');
  if (flowSlider) {
    flowSlider.addEventListener('input', (e) => {
      state.flowRate = parseFloat(e.target.value);
      updatePhysics();
      updateUI();
    });
  }

  // Head Height Slider
  const headSlider = document.getElementById('inputHeadHeight');
  if (headSlider) {
    headSlider.addEventListener('input', (e) => {
      state.headHeight = parseFloat(e.target.value);
      updatePhysics();
      updateUI();
    });
  }

  // 190A Breaker Trip & Reset Buttons
  const btnTripBreaker = document.getElementById('btnTripBreaker');
  if (btnTripBreaker) {
    btnTripBreaker.addEventListener('click', () => {
      state.breakerTripped = true;
      triggerAlert('190A Main DC Circuit Breaker manually TRIPPED!', 'danger');
      updatePhysics();
      updateUI();
    });
  }

  const btnResetBreaker = document.getElementById('btnResetBreaker');
  if (btnResetBreaker) {
    btnResetBreaker.addEventListener('click', () => {
      state.breakerTripped = false;
      triggerAlert('190A Circuit Breaker RESET. DC power flow restored.', 'info');
      updatePhysics();
      updateUI();
    });
  }

  // SPD Surge Simulator Test
  const btnSimulateSurge = document.getElementById('btnSimulateSurge');
  if (btnSimulateSurge) {
    btnSimulateSurge.addEventListener('click', () => {
      state.spdStatus = 'PROTECTION_ACTIVE';
      triggerAlert('5kV Lightning Impulse Simulated! SPD MOV clamped voltage safely to 380V peak.', 'warning');
      updatePhysics();
      updateUI();

      setTimeout(() => {
        state.spdStatus = 'NORMAL';
        updateUI();
      }, 3500);
    });
  }

  // Appliance Toggle Cards
  const applianceCards = document.querySelectorAll('.appliance-card');
  applianceCards.forEach(card => {
    card.addEventListener('click', () => {
      const key = card.dataset.appliance;
      if (state.appliances[key]) {
        state.appliances[key].active = !state.appliances[key].active;
        card.classList.toggle('active', state.appliances[key].active);
        updatePhysics();
        updateUI();
      }
    });
  });
}
