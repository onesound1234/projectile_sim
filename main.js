'use strict';

// 상수: 중력 가속도 (m/s^2)
const GRAVITY = 9.81;

// 캔버스 및 컨텍스트
const canvas = document.getElementById('scene');
const ctx = canvas.getContext('2d');

// DOM 요소
const speedInput = document.getElementById('speed');
const angleInput = document.getElementById('angle');
const zoomInput = document.getElementById('zoom');
const zoomLabel = document.getElementById('zoomLabel');
const timeScaleInput = document.getElementById('timeScale');
const timeScaleLabel = document.getElementById('timeScaleLabel');
const startBtn = document.getElementById('startBtn');
const pauseBtn = document.getElementById('pauseBtn');
const resetBtn = document.getElementById('resetBtn');
const toggleGraphsBtn = document.getElementById('toggleGraphs');
const graphsPanel = document.getElementById('graphsPanel');
const graphX = document.getElementById('graphX');
const graphY = document.getElementById('graphY');
const graphV = document.getElementById('graphV');
const gctxX = graphX.getContext('2d');
const gctxY = graphY.getContext('2d');
const gctxV = graphV.getContext('2d');
const saveSnapshotBtn = document.getElementById('saveSnapshot');
const snapshotList = document.getElementById('snapshotList');

// 시뮬레이션 상태
let isRunning = false;
let startTimeMs = 0;
let timeSinceStart = 0; // seconds
let paused = false;
let pausedAtMs = 0;
let accumulatedPauseMs = 0;
let timeScale = 1.0; // 배속
let simTimeSeconds = 0; // 배속이 반영된 시뮬레이션 시간(s)
let lastFrameMs = 0;

// 물리 상태 (세계 좌표, m)
let initialSpeed = 30; // m/s
let launchAngleDeg = 45; // degrees
let positionX = 0; // m
let positionY = 0; // m (지면=0 기준, 위로 양수)
let velocityX = 0; // m/s
let velocityY = 0; // m/s

// 렌더링 스케일: 1 m를 몇 픽셀로 볼지 (줌에 의해 변함)
let metersPerPixelBase = 0.5; // 기본 배율: 1px = 0.5m -> 1m = 2px
let zoomScale = 1.0; // 1.0 = 기본 배율
function getMetersPerPixel() {
  return metersPerPixelBase / zoomScale;
}

// 발사 위치 (화면 좌하단 여백)
const marginLeftPx = 60;
const groundYPx = canvas.height - 40; // 지면 y 픽셀 위치

// 궤적 버퍼 및 카메라
let trail = []; // [{x, y}] m 단위 좌표들
let cameraOffsetX = 0; // m 단위, 화면이 따라가는 수평 오프셋
let cameraOffsetY = 0; // m 단위, 화면이 따라가는 수직 오프셋
let maxHeightReached = 0; // m
let horizontalDistance = 0; // m
let series = []; // 시계열: {t, x, y, v}
let snapshots = []; // [{id, params, trail, series, color, visible}]
let snapshotIdSeq = 1;

function metersToPixelsX(m) {
  // 카메라 오프셋만큼 왼쪽으로 이동한 것처럼 보이게 함
  return marginLeftPx + (m - cameraOffsetX) / getMetersPerPixel();
}

function metersToPixelsY(m) {
  // 세계 y 좌표를 카메라 오프셋과 배율을 적용하여 픽셀 y로 변환
  return groundYPx - (m - cameraOffsetY) / getMetersPerPixel();
}

function resetState() {
  isRunning = false;
  startTimeMs = 0;
  timeSinceStart = 0;
  simTimeSeconds = 0;
  lastFrameMs = 0;
  paused = false;
  pausedAtMs = 0;
  accumulatedPauseMs = 0;
  positionX = 0;
  positionY = 0;
  initialSpeed = Number(speedInput.value) || 0;
  launchAngleDeg = Number(angleInput.value) || 0;
  const angleRad = (launchAngleDeg * Math.PI) / 180;
  velocityX = initialSpeed * Math.cos(angleRad);
  velocityY = initialSpeed * Math.sin(angleRad);
  trail = [];
  cameraOffsetX = 0;
  cameraOffsetY = 0;
  maxHeightReached = 0;
  horizontalDistance = 0;
  series = [];
  if (typeof pauseBtn !== 'undefined' && pauseBtn) {
    pauseBtn.textContent = '일시정지';
  }
  draw();
}

function start() {
  if (isRunning) return;
  // 입력값 반영 후 시작
  resetState();
  isRunning = true;
  startTimeMs = performance.now();
  lastFrameMs = startTimeMs;
  requestAnimationFrame(loop);
}

function stop() {
  isRunning = false;
}

function loop(nowMs) {
  if (!isRunning) return;
  if (paused) { lastFrameMs = nowMs; requestAnimationFrame(loop); return; }
  // 배속 적용된 dt 적분으로 시뮬레이션 시간을 진행
  const dt = Math.max(0, (nowMs - lastFrameMs) / 1000);
  simTimeSeconds += dt * timeScale;
  lastFrameMs = nowMs;
  timeSinceStart = simTimeSeconds;

  // 위치 갱신 (연속식 기반)
  const angleRad = (launchAngleDeg * Math.PI) / 180;
  const v0x = initialSpeed * Math.cos(angleRad);
  const v0y = initialSpeed * Math.sin(angleRad);
  positionX = v0x * timeSinceStart;
  positionY = v0y * timeSinceStart - 0.5 * GRAVITY * timeSinceStart * timeSinceStart;

  // 바닥 충돌 체크: y < 0 이면 멈춤 및 클램프
  if (timeSinceStart > 0.01 && positionY <= 0) {
    positionY = 0;
    draw();
    stop();
    return;
  }

  // 궤적 & 통계 갱신
  trail.push({ x: positionX, y: Math.max(positionY, 0) });
  if (trail.length > 2000) trail.shift();
  if (positionY > maxHeightReached) maxHeightReached = positionY;
  if (positionX > horizontalDistance) horizontalDistance = positionX;

  // 시계열 샘플링 (프레임마다)
  const speedMag = Math.sqrt(v0x * v0x + (v0y - GRAVITY * timeSinceStart) ** 2);
  series.push({ t: timeSinceStart, x: positionX, y: Math.max(positionY, 0), v: speedMag });
  if (series.length > 3000) series.shift();

  // 카메라 오토 팔로우(강제 클램프): 공이 패딩 밖으로 절대 나가지 않도록 보정 (가로/세로)
  const padPx = 80; // 좌우/상하 패딩
  const mppNow = getMetersPerPixel();
  const leftLimit = padPx;
  const rightLimit = canvas.width - padPx;
  // cameraOffsetX의 허용 범위를 계산하여 그 범위로 클램프
  // x_px = marginLeftPx + (x_world - cameraOffsetX)/mpp
  // -> cameraOffsetX = x_world - (x_px - marginLeftPx)*mpp
  const minCameraOffsetForRight = positionX - (rightLimit - marginLeftPx) * mppNow; // x_px = rightLimit일 때
  const maxCameraOffsetForLeft  = positionX - (leftLimit  - marginLeftPx) * mppNow; // x_px = leftLimit  일 때
  if (cameraOffsetX < minCameraOffsetForRight) cameraOffsetX = minCameraOffsetForRight;
  if (cameraOffsetX > maxCameraOffsetForLeft)  cameraOffsetX = maxCameraOffsetForLeft;

  // cameraOffsetY의 허용 범위 (세로)
  // y_px = groundYPx - (y_world - cameraOffsetY)/mpp
  // y_px >= padPx => cameraOffsetY >= y_world - (groundYPx - padPx)*mpp
  // y_px <= canvas.height - padPx => cameraOffsetY <= y_world - (groundYPx - (canvas.height - padPx))*mpp
  const minCamY = positionY - (groundYPx - padPx) * mppNow;
  const maxCamY = positionY - (groundYPx - (canvas.height - padPx)) * mppNow;
  if (cameraOffsetY < minCamY) cameraOffsetY = minCamY;
  if (cameraOffsetY > maxCamY) cameraOffsetY = maxCamY;

  draw();
  requestAnimationFrame(loop);
}

function drawGrid() {
  // 배경 지우기
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // 월드 가시 범위 추정 (카메라 포함)
  const mpp = getMetersPerPixel();
  const worldLeftX = cameraOffsetX - (marginLeftPx * mpp);
  const worldRightX = cameraOffsetX + (canvas.width - marginLeftPx) * mpp;
  // 수직 범위: 화면 상단/하단 픽셀을 역변환
  const yAtTop = cameraOffsetY + (groundYPx - 0) * mpp;
  const yAtBottom = cameraOffsetY + (groundYPx - canvas.height) * mpp;
  const worldBottomY = Math.max(0, Math.min(yAtTop, yAtBottom));
  const worldTopY = Math.max(0, Math.max(yAtTop, yAtBottom));

  // 그리드 간격 (소/대)
  const minorStep = 2;  // 2 m
  const majorStep = 10; // 10 m

  // 수직 그리드 (x 방향) - 음수/양수 모두 라벨 표시
  for (let x = Math.floor(worldLeftX / minorStep) * minorStep; x <= worldRightX; x += minorStep) {
    const xPx = metersToPixelsX(x);
    ctx.strokeStyle = (x % majorStep === 0) ? '#243047' : '#182235';
    ctx.lineWidth = (x % majorStep === 0) ? 1.2 : 0.8;
    ctx.beginPath();
    ctx.moveTo(xPx, 0);
    ctx.lineTo(xPx, canvas.height);
    ctx.stroke();

    // 라벨 (주선)
    if (x % majorStep === 0) {
      ctx.fillStyle = '#6aa0ff';
      ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillText(`${x} m`, xPx + 4, groundYPx - 6);
    }
  }

  // 수평 그리드 (y 방향)
  for (let y = Math.max(0, Math.floor(worldBottomY / minorStep) * minorStep); y <= worldTopY; y += minorStep) {
    const yPx = metersToPixelsY(y);
    ctx.strokeStyle = (y % majorStep === 0) ? '#243047' : '#182235';
    ctx.lineWidth = (y % majorStep === 0) ? 1.2 : 0.8;
    ctx.beginPath();
    ctx.moveTo(0, yPx);
    ctx.lineTo(canvas.width, yPx);
    ctx.stroke();

    // 라벨 (주선)
    if (y % majorStep === 0 && y > 0) {
      ctx.fillStyle = '#6aa0ff';
      ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
      ctx.fillText(`${y} m`, marginLeftPx + 6, yPx - 4);
    }
  }

  // 지면
  const groundPx = metersToPixelsY(0);
  ctx.strokeStyle = '#3b4860';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, groundPx);
  ctx.lineTo(canvas.width, groundPx);
  ctx.stroke();

  // 축표시
  ctx.fillStyle = '#93c5fd';
  ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText('y=0 (지면)', 6, groundPx - 6);
}

function drawTrail() {
  if (trail.length < 2) return;
  ctx.strokeStyle = '#60a5fa';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i < trail.length; i++) {
    const p = trail[i];
    const x = metersToPixelsX(p.x);
    const y = metersToPixelsY(p.y);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

function drawProjectile() {
  const xPx = metersToPixelsX(positionX);
  const yPx = metersToPixelsY(positionY);

  // 궤적 점 추가적으로 표현 (최근 위치에 점)
  ctx.fillStyle = '#60a5fa';
  ctx.beginPath();
  ctx.arc(xPx, yPx, 3, 0, Math.PI * 2);
  ctx.fill();

  // 공 (조금 더 크게)
  ctx.fillStyle = '#f59e0b';
  ctx.beginPath();
  ctx.arc(xPx, yPx, 6, 0, Math.PI * 2);
  ctx.fill();
}

function drawHUD() {
  const angleRad = (launchAngleDeg * Math.PI) / 180;
  const v0x = initialSpeed * Math.cos(angleRad);
  const v0y = initialSpeed * Math.sin(angleRad);
  const flightTime = (2 * v0y) / GRAVITY; // 최고점 왕복 시간
  const range = v0x * flightTime; // 사거리
  const maxHeight = (v0y * v0y) / (2 * GRAVITY);

  ctx.fillStyle = '#e5e7eb';
  ctx.font = '13px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  const backwardDistance = Math.max(0, -Math.min(0, positionX));
  const lines = [
    `t = ${timeSinceStart.toFixed(2)} s`,
    `x = ${positionX.toFixed(2)} m (전진 누적: ${horizontalDistance.toFixed(2)} m, 후진: ${backwardDistance.toFixed(2)} m)`,
    `y = ${positionY.toFixed(2)} m (최대: ${maxHeightReached.toFixed(2)} m)`,
    `이론 사거리 ≈ ${range.toFixed(2)} m`,
    `이론 최고 높이 ≈ ${maxHeight.toFixed(2)} m`,
  ];
  let y = 24;
  for (const line of lines) {
    ctx.fillText(line, 12, y);
    y += 18;
  }
}

function draw() {
  drawGrid();
  drawTrail();
  drawSnapshotTrails();
  drawMarkers();
  drawProjectile();
  drawHUD();
  drawGraphs();
}

function drawSnapshotTrails() {
  for (const s of snapshots) {
    if (!s.visible) continue;
    const tr = s.trail;
    if (!tr || tr.length < 2) continue;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < tr.length; i++) {
      const p = tr[i];
      const x = metersToPixelsX(p.x);
      const y = metersToPixelsY(p.y);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

function drawMarkers() {
  const angleRad = (launchAngleDeg * Math.PI) / 180;
  const v0x = initialSpeed * Math.cos(angleRad);
  const v0y = initialSpeed * Math.sin(angleRad);
  if (v0y > 0) {
    const tApex = v0y / GRAVITY;
    const xApex = v0x * tApex;
    const yMax = (v0y * v0y) / (2 * GRAVITY);
    // 최고점 마커
    const ax = metersToPixelsX(xApex);
    const ay = metersToPixelsY(yMax);
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(ax, ay, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#86efac';
    ctx.font = '12px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    ctx.fillText('Hmax', ax + 6, ay - 6);

    // 사거리 마커 (이론, 저항 없음)
    const tFlight = (2 * v0y) / GRAVITY;
    const range = v0x * tFlight;
    const rx = metersToPixelsX(range);
    const ry = metersToPixelsY(0);
    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(rx, ry);
    ctx.lineTo(rx, ry - 60);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = '#93c5fd';
    ctx.fillText('Range', rx + 6, ry - 8);
  }
}

// ===== 그래프 렌더링 =====
function drawGraph(ctxg, data, color, labelY) {
  ctxg.clearRect(0, 0, ctxg.canvas.width, ctxg.canvas.height);
  // 패딩
  const padL = 36, padR = 8, padT = 8, padB = 18;
  const w = ctxg.canvas.width - padL - padR;
  const h = ctxg.canvas.height - padT - padB;
  // 축
  ctxg.strokeStyle = '#233147';
  ctxg.lineWidth = 1;
  ctxg.strokeRect(padL, padT, w, h);
  ctxg.fillStyle = '#9ca3af';
  ctxg.font = '12px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctxg.fillText('t (s)', padL + w - 28, padT + h + 14);
  ctxg.fillText(labelY, 6, padT + 12);

  if (data.length < 2) return;
  // 범위 계산
  const tMin = data[0].t;
  const tMax = data[data.length - 1].t;
  let yMin = Infinity, yMax = -Infinity;
  for (const d of data) { yMin = Math.min(yMin, d.yv); yMax = Math.max(yMax, d.yv); }
  if (yMax === yMin) { yMax += 1; yMin -= 1; }

  // 라인
  ctxg.strokeStyle = color;
  ctxg.lineWidth = 2;
  ctxg.beginPath();
  for (let i = 0; i < data.length; i++) {
    const d = data[i];
    const x = padL + ((d.t - tMin) / (tMax - tMin)) * w;
    const y = padT + (1 - (d.yv - yMin) / (yMax - yMin)) * h;
    if (i === 0) ctxg.moveTo(x, y); else ctxg.lineTo(x, y);
  }
  ctxg.stroke();

  // 눈금 가이드 (수평 3개)
  ctxg.strokeStyle = '#1a2440';
  ctxg.lineWidth = 1;
  for (let i = 1; i <= 3; i++) {
    const gy = padT + (i / 4) * h;
    ctxg.beginPath();
    ctxg.moveTo(padL, gy);
    ctxg.lineTo(padL + w, gy);
    ctxg.stroke();
  }
}

function drawGraphs() {
  if (graphsPanel.classList.contains('hidden')) return;
  // x(t)
  const dataX = series.map(d => ({ t: d.t, yv: d.x }));
  drawGraph(gctxX, dataX, '#60a5fa', 'x (m)');
  for (const s of snapshots) {
    if (!s.visible) continue;
    const data = s.series.map(d => ({ t: d.t, yv: d.x }));
    drawGraphOverlay(gctxX, data, s.color);
  }
  // y(t)
  const dataY = series.map(d => ({ t: d.t, yv: d.y }));
  drawGraph(gctxY, dataY, '#22c55e', 'y (m)');
  for (const s of snapshots) {
    if (!s.visible) continue;
    const data = s.series.map(d => ({ t: d.t, yv: d.y }));
    drawGraphOverlay(gctxY, data, s.color);
  }
  // |v|(t)
  const dataV = series.map(d => ({ t: d.t, yv: d.v }));
  drawGraph(gctxV, dataV, '#f59e0b', '|v| (m/s)');
  for (const s of snapshots) {
    if (!s.visible) continue;
    const data = s.series.map(d => ({ t: d.t, yv: d.v }));
    drawGraphOverlay(gctxV, data, s.color);
  }
}

function drawGraphOverlay(ctxg, data, color) {
  if (data.length < 2) return;
  // 패딩과 내부 영역 계산을 drawGraph와 동일하게
  const padL = 36, padR = 8, padT = 8, padB = 18;
  const w = ctxg.canvas.width - padL - padR;
  const h = ctxg.canvas.height - padT - padB;
  const tMin = data[0].t;
  const tMax = data[data.length - 1].t;
  let yMin = Infinity, yMax = -Infinity;
  for (const d of data) { yMin = Math.min(yMin, d.yv); yMax = Math.max(yMax, d.yv); }
  if (yMax === yMin) { yMax += 1; yMin -= 1; }
  ctxg.strokeStyle = color;
  ctxg.lineWidth = 1.5;
  ctxg.beginPath();
  for (let i = 0; i < data.length; i++) {
    const d = data[i];
    const x = padL + ((d.t - tMin) / (tMax - tMin)) * w;
    const y = padT + (1 - (d.yv - yMin) / (yMax - yMin)) * h;
    if (i === 0) ctxg.moveTo(x, y); else ctxg.lineTo(x, y);
  }
  ctxg.stroke();
}

function makeColor(index) {
  const palette = ['#e879f9', '#38bdf8', '#f97316', '#84cc16', '#a78bfa', '#f43f5e'];
  return palette[index % palette.length];
}

function saveSnapshot() {
  const id = snapshotIdSeq++;
  const color = makeColor(id);
  const snap = {
    id,
    params: { v0: initialSpeed, angle: launchAngleDeg },
    trail: trail.map(p => ({ x: p.x, y: p.y })),
    series: series.map(d => ({ t: d.t, x: d.x, y: d.y, v: d.v })),
    color,
    visible: true,
  };
  snapshots.push(snap);
  renderSnapshotList();
  draw();
}

function deleteSnapshot(id) {
  snapshots = snapshots.filter(s => s.id !== id);
  renderSnapshotList();
  draw();
}

function toggleSnapshot(id) {
  const s = snapshots.find(s => s.id === id);
  if (!s) return;
  s.visible = !s.visible;
  renderSnapshotList();
  draw();
}

function renderSnapshotList() {
  snapshotList.innerHTML = '';
  for (const s of snapshots) {
    const div = document.createElement('div');
    div.className = 'snapshot-item';
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = `#${s.id} v0=${s.params.v0}, θ=${s.params.angle}°`;
    const swatch = document.createElement('span');
    swatch.style.display = 'inline-block';
    swatch.style.width = '12px';
    swatch.style.height = '12px';
    swatch.style.borderRadius = '3px';
    swatch.style.background = s.color;
    swatch.style.marginRight = '6px';
    meta.prepend(swatch);
    const actions = document.createElement('div');
    actions.className = 'actions';
    const toggleBtn = document.createElement('button');
    toggleBtn.textContent = s.visible ? '숨기기' : '보이기';
    toggleBtn.onclick = () => toggleSnapshot(s.id);
    const delBtn = document.createElement('button');
    delBtn.textContent = '삭제';
    delBtn.onclick = () => deleteSnapshot(s.id);
    actions.appendChild(toggleBtn);
    actions.appendChild(delBtn);
    div.appendChild(meta);
    div.appendChild(actions);
    snapshotList.appendChild(div);
  }
}

// 이벤트 바인딩
startBtn.addEventListener('click', start);
resetBtn.addEventListener('click', () => {
  resetState();
  draw();
});

zoomInput.addEventListener('input', () => {
  zoomScale = Number(zoomInput.value) || 1;
  zoomLabel.textContent = `${zoomScale.toFixed(1)}x`;
  draw();
});

toggleGraphsBtn.addEventListener('click', () => {
  const isHidden = graphsPanel.classList.toggle('hidden');
  toggleGraphsBtn.textContent = isHidden ? '그래프 열기' : '그래프 닫기';
  draw();
});

saveSnapshotBtn.addEventListener('click', saveSnapshot);

pauseBtn.addEventListener('click', () => {
  if (!isRunning) return;
  if (!paused) {
    paused = true;
    pausedAtMs = performance.now();
    pauseBtn.textContent = '재개';
  } else {
    paused = false;
    const now = performance.now();
    accumulatedPauseMs += (now - pausedAtMs);
    pauseBtn.textContent = '일시정지';
    lastFrameMs = performance.now();
  }
});

timeScaleInput.addEventListener('input', () => {
  timeScale = Number(timeScaleInput.value) || 1;
  timeScaleLabel.textContent = `${timeScale.toFixed(2)}x`;
});

// 초기 렌더
resetState();
zoomLabel.textContent = `${zoomScale.toFixed(1)}x`;
timeScaleLabel.textContent = `${timeScale.toFixed(2)}x`;


