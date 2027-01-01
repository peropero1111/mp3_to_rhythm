const fileInput = document.getElementById('audioFile');
const startBtn = document.getElementById('startBtn');
const keyConfigBtn = document.getElementById('keyConfigBtn');
const statusEl = document.getElementById('status');
const diffButtons = document.querySelectorAll('.diff-btn');
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');

// 키 설정 모달 DOM 요소
const keyModal = document.getElementById('keyModal');
const keySlotButtons = document.querySelectorAll('.key-slot');
const keyBindHint = document.getElementById('keyBindHint');
const resetKeysBtn = document.getElementById('resetKeysBtn');
const closeKeyModalBtn = document.getElementById('closeKeyModalBtn');

// 일시정지 모달 DOM 요소
const pauseModal = document.getElementById('pauseModal');
const resumeBtn = document.getElementById('resumeBtn');
const pauseRestartBtn = document.getElementById('pauseRestartBtn');

// 결과 모달 DOM 요소
const resultModal = document.getElementById('resultModal');
const resDiffEl = document.getElementById('resDiff');
const resScoreEl = document.getElementById('resScore');
const resPerfectEl = document.getElementById('resPerfect');
const resGoodEl = document.getElementById('resGood');
const resMissEl = document.getElementById('resMiss');
const resExtraEl = document.getElementById('resExtra');
const retryBtn = document.getElementById('retryBtn');
const closeModalBtn = document.getElementById('closeModalBtn');

const MAX_AUDIO_DURATION_SEC = 30 * 60; // 30분 (1800초) 이상 업로드 불가

const DIFFICULTY_CONFIG = {
  easy: {
    label: 'EASY',
    color: '#4ade80',
    onsetDelta: 6.5,
    minLaneCooldown: 0.36,
    minGlobalCooldown: 0.18,
    maxSilenceGap: 1.05,
    maxChords: 1,
    noteSpeed: 420
  },
  hard: {
    label: 'HARD',
    color: '#60a5fa',
    onsetDelta: 4.2,
    minLaneCooldown: 0.22,
    minGlobalCooldown: 0.09,
    maxSilenceGap: 0.62,
    maxChords: 2,
    noteSpeed: 540
  },
  veryhard: {
    label: 'VERY HARD',
    color: '#fbbf24',
    onsetDelta: 2.8,
    minLaneCooldown: 0.14,
    minGlobalCooldown: 0.06,
    maxSilenceGap: 0.38,
    maxChords: 2,
    noteSpeed: 660
  },
  expert: {
    label: 'EXPERT',
    color: '#f87171',
    onsetDelta: 1.8,
    minLaneCooldown: 0.09,
    minGlobalCooldown: 0.05,
    maxSilenceGap: 0.24,
    maxChords: 3,
    noteSpeed: 780
  }
};

let currentDiff = 'hard';

const LANES = 4;
const DEFAULT_KEYS = ['d', 'f', 'j', 'k'];
const STORAGE_KEY = 'rhythm_game_custom_keys_v1';

let customKeys = loadCustomKeys();
let listeningLane = -1;

const LANE_WIDTH = canvas.width / LANES;
const HIT_LINE_Y = 540;
const HIT_WINDOW_PERFECT = 0.065;
const HIT_WINDOW_GOOD = 0.140;
const CHORD_SNAP_WINDOW = 0.048;

let audioCtx = null;
let decodedBuffer = null;
let chartNotes = [];
let sourceNode = null;
let startTime = 0;
let isPlaying = false;
let isPaused = false;
let animFrameId = null;

// 판정 및 점수 통계 변수
let score = 0;
let combo = 0;
let maxCombo = 0;
let perfectCount = 0;
let goodCount = 0;
let missCount = 0;

let lastJudgeText = '';
let lastJudgeColor = '#fff';
let judgeTimer = 0;
const keyPressed = [false, false, false, false];

function setStatus(text, isError = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('error', isError);
}

function formatDuration(sec) {
  const mins = Math.floor(sec / 60);
  const secs = Math.floor(sec % 60);
  return `${mins}분 ${String(secs).padStart(2, '0')}초`;
}

function loadCustomKeys() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (Array.isArray(saved) && saved.length === 4 && saved.every(k => typeof k === 'string' && k.length > 0)) {
      return saved;
    }
  } catch (_) {}
  return [...DEFAULT_KEYS];
}

function saveCustomKeys() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(customKeys));
  } catch (_) {}
}

function formatKeyLabel(key) {
  if (key === ' ') return 'SPACE';
  if (key.startsWith('arrow')) return key.replace('arrow', '').toUpperCase();
  return key.toUpperCase();
}

function getKeyGuideText() {
  return customKeys.map(formatKeyLabel).join(' / ');
}

function updateKeyUI() {
  for (let i = 0; i < LANES; i++) {
    const valEl = document.getElementById(`slotVal${i}`);
    const slotBtn = keySlotButtons[i];
    if (listeningLane === i) {
      valEl.textContent = '입력 대기...';
      slotBtn.classList.add('listening');
    } else {
      valEl.textContent = formatKeyLabel(customKeys[i]);
      slotBtn.classList.remove('listening');
    }
  }

  if (!isPlaying && !decodedBuffer) {
    setStatus(`MP3 파일을 선택해 주세요. (30분 미만 파일만 업로드 가능 | 조작 키: ${getKeyGuideText()} | 일시정지: ESC)`);
  }
  drawIdleCanvas();
}

function drawIdleCanvas() {
  if (isPlaying) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  for (let i = 0; i < LANES; i++) {
    const x = i * LANE_WIDTH;
    ctx.strokeStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();

    ctx.fillStyle = '#475569';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(formatKeyLabel(customKeys[i]), x + LANE_WIDTH / 2, HIT_LINE_Y + 45);
  }

  ctx.fillStyle = '#f43f5e';
  ctx.fillRect(0, HIT_LINE_Y - 2, canvas.width, 4);
}

updateKeyUI();

// 키 설정 모달 열기/닫기
keyConfigBtn.addEventListener('click', async () => {
  if (isPlaying && !isPaused) {
    await togglePause();
  }
  listeningLane = -1;
  keyBindHint.textContent = '레인 박스를 클릭해서 키를 변경할 수 있습니다.';
  updateKeyUI();
  keyModal.classList.add('show');
});

closeKeyModalBtn.addEventListener('click', () => {
  listeningLane = -1;
  updateKeyUI();
  keyModal.classList.remove('show');
});

keyModal.addEventListener('click', (e) => {
  if (e.target === keyModal) {
    listeningLane = -1;
    updateKeyUI();
    keyModal.classList.remove('show');
  }
});

keySlotButtons.forEach(btn => {
  btn.addEventListener('click', () => {
    const lane = Number(btn.dataset.lane);
    listeningLane = lane;
    keyBindHint.textContent = `LANE ${lane + 1}에 사용할 키보드를 눌러주세요...`;
    updateKeyUI();
  });
});

resetKeysBtn.addEventListener('click', () => {
  customKeys = [...DEFAULT_KEYS];
  listeningLane = -1;
  saveCustomKeys();
  keyBindHint.textContent = '기본 키(D / F / J / K)로 초기화되었습니다.';
  updateKeyUI();
});

diffButtons.forEach(btn => {
  btn.addEventListener('click', async () => {
    const selectedDiff = btn.dataset.diff;
    if (selectedDiff === currentDiff) return;

    diffButtons.forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentDiff = selectedDiff;

    if (decodedBuffer) {
      await stopGame();
      await regenerateChartForCurrentDiff();
    }
  });
});

// 파일 업로드 및 30분 이상 길이 제한 검증
fileInput.addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;

  await stopGame();
  closeResultModal();
  startBtn.disabled = true;
  setStatus('오디오 디코딩 및 길이 확인 중...');

  try {
    const arrayBuffer = await file.arrayBuffer();
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') await audioCtx.resume();

    const tempBuffer = await audioCtx.decodeAudioData(arrayBuffer);

    // 30분(1800초) 이상일 경우 업로드 차단 및 메시지 출력
    if (tempBuffer.duration >= MAX_AUDIO_DURATION_SEC) {
      decodedBuffer = null;
      chartNotes = [];
      fileInput.value = '';
      setStatus(
        `업로드 불가: 오디오 길이가 30분 이상(${formatDuration(tempBuffer.duration)})입니다. 30분 미만의 파일만 업로드할 수 있습니다.`,
        true
      );
      return;
    }

    decodedBuffer = tempBuffer;
    await regenerateChartForCurrentDiff();
  } catch (err) {
    console.error(err);
    decodedBuffer = null;
    chartNotes = [];
    fileInput.value = '';
    setStatus('오디오 파일을 읽는 중 오류가 발생했습니다. 올바른 MP3/오디오 파일인지 확인해 주세요.', true);
  }
});

async function regenerateChartForCurrentDiff() {
  const cfg = DIFFICULTY_CONFIG[currentDiff];
  startBtn.disabled = true;
  setStatus(`[${cfg.label}] 난이도 채보 정밀 분석 중...`);

  await new Promise(r => setTimeout(r, 20));
  chartNotes = await analyzeAndGenerateChart(decodedBuffer, cfg);
  const density = (chartNotes.length / decodedBuffer.duration).toFixed(1);

  setStatus(`[${cfg.label}] 분석 완료! 총 ${chartNotes.length}개 노트 (초당 ${density}개 | 키: ${getKeyGuideText()})`);
  startBtn.disabled = false;
}

async function analyzeAndGenerateChart(audioBuffer, cfg) {
  const sampleRate = audioBuffer.sampleRate;
  const offlineCtx = new OfflineAudioContext(1, audioBuffer.length, sampleRate);

  const source = offlineCtx.createBufferSource();
  source.buffer = audioBuffer;

  const analyser = offlineCtx.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.25;
  const bufferLength = analyser.frequencyBinCount;

  const hopSize = 512;
  const processor = offlineCtx.createScriptProcessor(hopSize, 1, 1);
  const rawChannelData = audioBuffer.getChannelData(0);

  const bandRanges = [
    [2, 12],
    [12, 50],
    [50, 180],
    [180, 520]
  ];

  const frames = [];
  let frameIndex = 0;

  processor.onaudioprocess = () => {
    const freqDb = new Float32Array(bufferLength);
    analyser.getFloatFrequencyData(freqDb);

    const startSample = frameIndex * hopSize;
    const currentTime = startSample / sampleRate;
    frameIndex++;

    let sqSum = 0;
    const endSample = Math.min(startSample + hopSize, rawChannelData.length);
    for (let s = startSample; s < endSample; s++) {
      const v = rawChannelData[s];
      sqSum += v * v;
    }
    const rms = Math.sqrt(sqSum / Math.max(1, endSample - startSample));

    const bandLevels = new Float32Array(LANES);
    for (let lane = 0; lane < LANES; lane++) {
      const [sBin, eBin] = bandRanges[lane];
      let sum = 0;
      for (let b = sBin; b < eBin; b++) {
        sum += Math.max(0, freqDb[b] + 100);
      }
      bandLevels[lane] = sum / (eBin - sBin);
    }

    frames.push({ time: currentTime, rms, bandLevels });
  };

  source.connect(analyser);
  analyser.connect(processor);
  processor.connect(offlineCtx.destination);

  source.start(0);
  await offlineCtx.startRendering();

  if (frames.length === 0) return [];

  const sortedRms = frames.map(f => f.rms).sort((a, b) => a - b);
  const activeRmsThreshold = Math.max(0.004, sortedRms[Math.floor(sortedRms.length * 0.15)] * 1.4);

  const generatedNotes = [];
  const lastNoteTimePerLane = [-1, -1, -1, -1];
  const historyLen = 14;
  const bandHistory = [[], [], [], []];

  let activeChordTime = -1;
  let activeChordLanes = new Set();
  let lastAnyNoteTime = 1.5;

  const addNoteWithSnap = (time, lane) => {
    const timeDiff = time - activeChordTime;

    if (activeChordTime >= 0 && timeDiff <= CHORD_SNAP_WINDOW) {
      if (activeChordLanes.has(lane)) return false;
      if (activeChordLanes.size >= cfg.maxChords) return false;

      generatedNotes.push({ time: activeChordTime, lane, hit: false, missed: false });
      activeChordLanes.add(lane);
      lastNoteTimePerLane[lane] = activeChordTime;
      lastAnyNoteTime = activeChordTime;
      return true;
    } else {
      if (activeChordTime >= 0 && timeDiff < cfg.minGlobalCooldown) return false;

      activeChordTime = time;
      activeChordLanes = new Set([lane]);
      generatedNotes.push({ time, lane, hit: false, missed: false });
      lastNoteTimePerLane[lane] = time;
      lastAnyNoteTime = time;
      return true;
    }
  };

  for (let i = 0; i < frames.length; i++) {
    const { time, rms, bandLevels } = frames[i];
    if (time < 1.5 || time > decodedBuffer.duration - 0.5) continue;

    const isSoundPresent = rms > activeRmsThreshold;
    const candidates = [];

    for (let lane = 0; lane < LANES; lane++) {
      const level = bandLevels[lane];
      const hist = bandHistory[lane];

      if (hist.length >= historyLen) {
        const localMean = hist.reduce((a, b) => a + b, 0) / hist.length;
        const delta = level - localMean;

        if (
          isSoundPresent &&
          delta > cfg.onsetDelta &&
          level > 12 &&
          time - lastNoteTimePerLane[lane] >= cfg.minLaneCooldown
        ) {
          candidates.push({ lane, score: delta });
        }
        hist.shift();
      }
      hist.push(level);
    }

    candidates.sort((a, b) => b.score - a.score);
    for (const c of candidates) {
      addNoteWithSnap(time, c.lane);
    }

    if (isSoundPresent && (time - lastAnyNoteTime) >= cfg.maxSilenceGap) {
      let bestLane = 0;
      let bestWeight = -Infinity;

      for (let lane = 0; lane < LANES; lane++) {
        const cooldownOk = (time - lastNoteTimePerLane[lane]) >= cfg.minLaneCooldown * 0.85;
        const weight = bandLevels[lane] + (cooldownOk ? 25 : -40);
        if (weight > bestWeight) {
          bestWeight = weight;
          bestLane = lane;
        }
      }

      addNoteWithSnap(time, bestLane);
    }
  }

  generatedNotes.sort((a, b) => a.time - b.time || a.lane - b.lane);
  return generatedNotes;
}

// 게임 시작
async function startGame(e) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  if (!decodedBuffer) return;

  await stopGame();
  closeResultModal();
  closePauseModal();
  keyModal.classList.remove('show');
  listeningLane = -1;

  for (let i = 0; i < chartNotes.length; i++) {
    chartNotes[i].hit = false;
    chartNotes[i].missed = false;
  }
  score = 0;
  combo = 0;
  maxCombo = 0;
  perfectCount = 0;
  goodCount = 0;
  missCount = 0;
  lastJudgeText = '';
  judgeTimer = 0;
  keyPressed.fill(false);

  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  if (audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }

  const currentSource = audioCtx.createBufferSource();
  currentSource.buffer = decodedBuffer;
  currentSource.connect(audioCtx.destination);
  sourceNode = currentSource;

  startTime = audioCtx.currentTime + 0.1;
  currentSource.start(startTime);
  isPlaying = true;
  isPaused = false;
  setStatus(`[${DIFFICULTY_CONFIG[currentDiff].label}] 플레이 중! (${getKeyGuideText()} | 일시정지: ESC)`);

  currentSource.onended = () => {
    if (sourceNode !== currentSource || !isPlaying) return;

    isPlaying = false;
    isPaused = false;

    for (const note of chartNotes) {
      if (!note.hit && !note.missed) {
        note.missed = true;
        missCount++;
      }
    }

    setStatus(`곡 종료! 최종 점수: ${score.toLocaleString()}`);
    showResultModal();
  };

  animFrameId = requestAnimationFrame(gameLoop);
}

// 일시정지 / 재개 토글 함수
async function togglePause(e) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  if (!isPlaying || !audioCtx) return;

  if (!isPaused) {
    isPaused = true;
    keyPressed.fill(false);
    if (animFrameId) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
    await audioCtx.suspend();
    pauseModal.classList.add('show');
    setStatus(`[${DIFFICULTY_CONFIG[currentDiff].label}] 일시정지됨 (ESC로 재개)`);
  } else {
    await audioCtx.resume();
    isPaused = false;
    closePauseModal();
    setStatus(`[${DIFFICULTY_CONFIG[currentDiff].label}] 플레이 중! (${getKeyGuideText()} | 일시정지: ESC)`);
    animFrameId = requestAnimationFrame(gameLoop);
  }
}

function closePauseModal() {
  pauseModal.classList.remove('show');
}

startBtn.addEventListener('click', startGame);
retryBtn.addEventListener('click', startGame);
closeModalBtn.addEventListener('click', closeResultModal);
resumeBtn.addEventListener('click', togglePause);
pauseRestartBtn.addEventListener('click', startGame);

resultModal.addEventListener('click', (e) => {
  if (e.target === resultModal) closeResultModal();
});

function showResultModal() {
  const cfg = DIFFICULTY_CONFIG[currentDiff];
  const totalNotes = perfectCount + goodCount + missCount;
  const accuracy = totalNotes > 0
    ? (((perfectCount * 100 + goodCount * 60) / (totalNotes * 100)) * 100).toFixed(1)
    : '0.0';

  resDiffEl.textContent = cfg.label;
  resDiffEl.style.color = cfg.color;
  resScoreEl.textContent = score.toLocaleString();
  resPerfectEl.textContent = `${perfectCount} 개`;
  resGoodEl.textContent = `${goodCount} 개`;
  resMissEl.textContent = `${missCount} 개`;
  resExtraEl.textContent = `${maxCombo} COMBO / ${accuracy}%`;

  resultModal.classList.add('show');
}

function closeResultModal() {
  resultModal.classList.remove('show');
}

async function stopGame() {
  isPlaying = false;
  isPaused = false;
  closePauseModal();

  if (animFrameId) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }

  if (audioCtx && audioCtx.state === 'suspended') {
    await audioCtx.resume();
  }

  if (sourceNode) {
    const oldSource = sourceNode;
    sourceNode = null;
    oldSource.onended = null;
    try { oldSource.stop(); } catch (_) {}
    try { oldSource.disconnect(); } catch (_) {}
  }
}

// 키보드 입력 처리
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;

  if (keyModal.classList.contains('show')) {
    e.preventDefault();
    if (listeningLane !== -1) {
      if (e.key === 'Escape') {
        listeningLane = -1;
        keyBindHint.textContent = '키 변경이 취소되었습니다.';
        updateKeyUI();
        return;
      }

      if (['Tab', 'Enter', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) {
        keyBindHint.textContent = '해당 제어 키는 사용할 수 없습니다. 다른 키를 눌러주세요.';
        return;
      }

      const pressedKey = e.key.toLowerCase();
      const duplicateLane = customKeys.indexOf(pressedKey);

      if (duplicateLane !== -1 && duplicateLane !== listeningLane) {
        customKeys[duplicateLane] = customKeys[listeningLane];
      }

      customKeys[listeningLane] = pressedKey;
      saveCustomKeys();
      keyBindHint.textContent = `LANE ${listeningLane + 1} 키가 [${formatKeyLabel(pressedKey)}]로 설정되었습니다.`;
      listeningLane = -1;
      updateKeyUI();
    } else if (e.key === 'Escape') {
      keyModal.classList.remove('show');
    }
    return;
  }

  if (e.key === 'Escape') {
    if (isPlaying) {
      e.preventDefault();
      togglePause();
    }
    return;
  }

  if (isPaused) return;

  const lane = customKeys.indexOf(e.key.toLowerCase());
  if (lane === -1) return;

  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(e.key.toLowerCase())) {
    e.preventDefault();
  }

  keyPressed[lane] = true;
  if (!isPlaying) return;

  const songTime = audioCtx.currentTime - startTime;

  let targetNote = null;
  let minDiff = Infinity;

  for (let i = 0; i < chartNotes.length; i++) {
    const note = chartNotes[i];
    if (note.lane !== lane || note.hit || note.missed) continue;

    const diff = Math.abs(note.time - songTime);
    if (diff < minDiff) {
      minDiff = diff;
      targetNote = note;
    }
    if (note.time > songTime + HIT_WINDOW_GOOD) break;
  }

  if (targetNote && minDiff <= HIT_WINDOW_GOOD) {
    targetNote.hit = true;
    combo++;
    if (combo > maxCombo) maxCombo = combo;

    if (minDiff <= HIT_WINDOW_PERFECT) {
      perfectCount++;
      score += 100 + combo * 2;
      showJudge('PERFECT!', '#38bdf8');
    } else {
      goodCount++;
      score += 50 + combo;
      showJudge('GOOD', '#4ade80');
    }
  }
});

window.addEventListener('keyup', (e) => {
  const lane = customKeys.indexOf(e.key.toLowerCase());
  if (lane !== -1) keyPressed[lane] = false;
});

function showJudge(text, color) {
  lastJudgeText = text;
  lastJudgeColor = color;
  judgeTimer = 30;
}

// 렌더링 루프
function gameLoop() {
  if (!isPlaying || isPaused) return;

  const cfg = DIFFICULTY_CONFIG[currentDiff];
  const songTime = audioCtx.currentTime - startTime;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  for (let i = 0; i < LANES; i++) {
    const x = i * LANE_WIDTH;
    if (keyPressed[i]) {
      const grad = ctx.createLinearGradient(0, HIT_LINE_Y - 150, 0, HIT_LINE_Y);
      grad.addColorStop(0, 'rgba(99, 102, 241, 0)');
      grad.addColorStop(1, 'rgba(99, 102, 241, 0.35)');
      ctx.fillStyle = grad;
      ctx.fillRect(x, HIT_LINE_Y - 150, LANE_WIDTH, 150);
    }

    ctx.strokeStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, canvas.height);
    ctx.stroke();

    ctx.fillStyle = keyPressed[i] ? '#818cf8' : '#475569';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(formatKeyLabel(customKeys[i]), x + LANE_WIDTH / 2, HIT_LINE_Y + 45);
  }

  ctx.fillStyle = '#f43f5e';
  ctx.fillRect(0, HIT_LINE_Y - 2, canvas.width, 4);

  for (let i = 0; i < chartNotes.length; i++) {
    const note = chartNotes[i];
    if (note.hit || note.missed) continue;

    if (songTime - note.time > HIT_WINDOW_GOOD) {
      note.missed = true;
      missCount++;
      combo = 0;
      showJudge('MISS', '#f87171');
      continue;
    }

    const y = HIT_LINE_Y - (note.time - songTime) * cfg.noteSpeed;
    if (y < -30) break;

    const x = note.lane * LANE_WIDTH + 6;
    const w = LANE_WIDTH - 12;
    const h = 18;

    ctx.fillStyle = (note.lane === 1 || note.lane === 2) ? '#38bdf8' : '#e2e8f0';
    ctx.beginPath();
    ctx.roundRect(x, y - h / 2, w, h, 4);
    ctx.fill();
  }

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 18px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(`SCORE: ${score.toLocaleString()}`, 16, 32);

  ctx.fillStyle = cfg.color;
  ctx.textAlign = 'right';
  ctx.fillText(cfg.label, canvas.width - 16, 32);

  if (combo > 0) {
    ctx.textAlign = 'center';
    ctx.font = 'bold 28px sans-serif';
    ctx.fillStyle = '#fbbf24';
    ctx.fillText(`${combo} COMBO`, canvas.width / 2, 160);
  }

  if (judgeTimer > 0) {
    ctx.textAlign = 'center';
    ctx.font = 'bold 24px sans-serif';
    ctx.fillStyle = lastJudgeColor;
    ctx.fillText(lastJudgeText, canvas.width / 2, 200);
    judgeTimer--;
  }

  animFrameId = requestAnimationFrame(gameLoop);
}
