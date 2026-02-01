// --- Audio Engine (Enhanced) ---
const AudioEngine = {
    ctx: null,
    hissNode: null,
    hissGain: null,

    init() {
        if (!this.ctx) {
            this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        }
        if (window.speechSynthesis) {
            window.speechSynthesis.cancel();
        }
    },

    speak(text, rate = 1, pitch = 1, volume = 1) {
        if (!window.speechSynthesis) return;
        window.speechSynthesis.cancel();
        const ut = new SpeechSynthesisUtterance(text);
        ut.rate = rate;
        ut.pitch = pitch;
        ut.volume = volume;
        const voices = window.speechSynthesis.getVoices();
        const enVoice = voices.find(v => v.lang.startsWith('en'));
        if (enVoice) ut.voice = enVoice;
        window.speechSynthesis.speak(ut);
    },

    playTurnVoice() {
        this.speak("Abba", 1.8, 1.2, 0.8);
    },

    playGameOverVoice() {
        this.speak("Ohhh shittt", 0.8, 0.8, 1.0);
    },

    // White Noise Generator for Hiss
    createNoiseBuffer() {
        if (!this.ctx) return null;
        const bufferSize = this.ctx.sampleRate * 2.0; // 2 seconds
        const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < bufferSize; i++) {
            data[i] = Math.random() * 2 - 1;
        }
        return buffer;
    },

    startHiss() {
        if (!this.ctx) return;
        // If already playing, ignore
        if (this.hissNode) return;

        const noise = this.ctx.createBufferSource();
        noise.buffer = this.createNoiseBuffer();
        noise.loop = true;

        // Lowpass filter to make it sound like wind/hiss, not static
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 800; // Muffled hiss

        const gain = this.ctx.createGain();
        gain.gain.value = 0.05; // Low volume

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(this.ctx.destination);

        noise.start();
        this.hissNode = noise;
        this.hissGain = gain;
    },

    stopHiss() {
        if (this.hissNode) {
            // Ramp down
            if (this.hissGain) {
                this.hissGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
            }
            setTimeout(() => {
                if (this.hissNode) {
                    this.hissNode.stop();
                    this.hissNode.disconnect();
                    this.hissNode = null;
                }
            }, 200);
        }
    },

    playTone(freq, type, duration, vol = 0.1) {
        if (!this.ctx) return;
        try {
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();
            osc.type = type;
            osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
            gain.gain.setValueAtTime(vol, this.ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.01, this.ctx.currentTime + duration);
            osc.connect(gain);
            gain.connect(this.ctx.destination);
            osc.start();
            osc.stop(this.ctx.currentTime + duration);
        } catch (e) { }
    },

    playEat() {
        // Crunch sound?
        this.playTone(400, 'sawtooth', 0.1, 0.1);
        this.playTone(600, 'square', 0.1, 0.05);
    },

    playCrash() {
        this.playTone(100, 'sawtooth', 0.5, 0.3);
        this.stopHiss();
    }
};

// --- DOM & State ---
const canvas = document.getElementById('gameCanvas');
const ctx = canvas.getContext('2d');
function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
}

resizeCanvas();
window.addEventListener("resize", resizeCanvas);

const scoreEl = document.getElementById('score');
const highScoreEl = document.getElementById('highScore');
const finalScoreEl = document.getElementById('finalScore');

const startScreen = document.getElementById('startScreen');
const gameOverScreen = document.getElementById('gameOverScreen');
const pauseScreen = document.getElementById('pauseScreen');

// Grid
const TILE_SIZE = 40; // Large for detail
let COLS, ROWS;

// Game State
let snake = [];
let prevSnake = []; // Interpolation source
let food = null;
let direction = { x: 1, y: 0 };
let nextDirection = { x: 1, y: 0 };

let score = 0;
let highScore = localStorage.getItem('realSnakeHighScore') || 0;
highScoreEl.textContent = highScore;

// Loop
let lastTickTime = 0;
let baseTickRate = 110;
let tickRate = baseTickRate;
let isGameRunning = false;
let isPaused = false;
let animationFrameId;

// --- Setup ---
function resize() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    COLS = Math.ceil(canvas.width / TILE_SIZE);
    ROWS = Math.ceil(canvas.height / TILE_SIZE);
}
window.addEventListener('resize', resize);
resize();

function initGame() {
    AudioEngine.init();

    const startX = Math.floor(COLS / 2);
    const startY = Math.floor(ROWS / 2);

    // Start with decent length to show tapering
    snake = [
        { x: startX, y: startY },
        { x: startX - 1, y: startY },
        { x: startX - 2, y: startY },
        { x: startX - 3, y: startY },
        { x: startX - 4, y: startY }
    ];
    prevSnake = JSON.parse(JSON.stringify(snake));

    direction = { x: 1, y: 0 };
    nextDirection = { x: 1, y: 0 };
    score = 0;
    scoreEl.textContent = 0;
    tickRate = baseTickRate;

    placeFood();

    isGameRunning = true;
    isPaused = false;

    startScreen.classList.add('hidden');
    gameOverScreen.classList.add('hidden');
    pauseScreen.classList.add('hidden');

    AudioEngine.startHiss();

    lastTickTime = performance.now();
    cancelAnimationFrame(animationFrameId);
    animationFrameId = requestAnimationFrame(gameLoop);
}

function togglePause() {
    if (!isGameRunning) return;
    isPaused = !isPaused;

    if (isPaused) {
        pauseScreen.classList.remove('hidden');
        AudioEngine.stopHiss();
    } else {
        pauseScreen.classList.add('hidden');
        AudioEngine.startHiss();
        lastTickTime = performance.now(); // Prevent jump
    }
}

function placeFood() {
    // Logic similar to before
    let valid = false;
    while (!valid) {
        food = {
            x: Math.floor(Math.random() * COLS),
            y: Math.floor(Math.random() * ROWS)
        };
        valid = !snake.some(s => s.x === food.x && s.y === food.y);
    }
}

// --- Logic ---
function updateLogic() {
    if (isPaused) return;

    if (direction.x !== nextDirection.x || direction.y !== nextDirection.y) {
        AudioEngine.playTurnVoice();
    }

    direction = nextDirection;
    prevSnake = JSON.parse(JSON.stringify(snake));

    const head = { x: snake[0].x + direction.x, y: snake[0].y + direction.y };

    // Wrap
    if (head.x >= COLS) head.x = 0;
    else if (head.x < 0) head.x = COLS - 1;
    if (head.y >= ROWS) head.y = 0;
    else if (head.y < 0) head.y = ROWS - 1;

    // Collide
    if (snake.some(s => s.x === head.x && s.y === head.y)) {
        gameOver();
        return;
    }

    snake.unshift(head);

    if (head.x === food.x && head.y === food.y) {
        score += 10;
        scoreEl.textContent = score;
        AudioEngine.playEat();
        // Speed up
        tickRate = Math.max(50, baseTickRate - (score / 10) * 2);
        placeFood();

        // Growth hack for interpolation
        if (snake.length > prevSnake.length) {
            prevSnake.push(prevSnake[prevSnake.length - 1]);
        }
    } else {
        snake.pop();
    }
}

// --- Rendering ---
function lerp(a, b, t) { return a + (b - a) * t; }

function draw(interp) {
    if (isPaused) interp = 1; // Show static frame

    // BG
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw Food (Pulsing Organic)
    if (food) {
        const x = food.x * TILE_SIZE + TILE_SIZE / 2;
        const y = food.y * TILE_SIZE + TILE_SIZE / 2;

        ctx.shadowBlur = 15;
        ctx.shadowColor = '#f43f5e';
        ctx.fillStyle = '#f43f5e'; // Pinkish Red meat?

        // Pulse effect
        const pulse = Math.sin(Date.now() / 200) * 2;

        ctx.beginPath();
        ctx.arc(x, y, (TILE_SIZE * 0.4) + pulse, 0, Math.PI * 2);
        ctx.fill();

        ctx.shadowBlur = 0;
    }

    // Draw Snake (Tapered)
    const renderPoints = [];

    // Interpolate Points
    for (let i = 0; i < snake.length; i++) {
        const curr = snake[i];
        const prev = prevSnake[i] || curr;

        // Check wrapping
        if (Math.abs(curr.x - prev.x) > 1 || Math.abs(curr.y - prev.y) > 1) {
            renderPoints.push({ x: curr.x * TILE_SIZE + TILE_SIZE / 2, y: curr.y * TILE_SIZE + TILE_SIZE / 2 });
        } else {
            const ix = lerp(prev.x, curr.x, interp);
            const iy = lerp(prev.y, curr.y, interp);
            renderPoints.push({ x: ix * TILE_SIZE + TILE_SIZE / 2, y: iy * TILE_SIZE + TILE_SIZE / 2 });
        }
    }

    // Draw Body as Sequence of Circles (Scales)
    // This allows tapering easily
    for (let i = renderPoints.length - 1; i >= 0; i--) {
        const pt = renderPoints[i];

        // Taper Logic: Head is 1.0, Tail approaches 0.3
        // Formula: 1 - (i / length) * 0.7
        const taper = 1 - (i / renderPoints.length) * 0.6;
        const radius = (TILE_SIZE * 0.45) * taper;

        ctx.shadowBlur = 10;
        ctx.shadowColor = '#4ade80';

        // Pattern: Every 3rd segment is darker?
        if (i % 3 === 0) ctx.fillStyle = '#22c55e'; // Darker Green
        else ctx.fillStyle = '#4ade80'; // Bright Green

        // Head Color
        if (i === 0) ctx.fillStyle = '#86efac';

        ctx.beginPath();
        ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
        ctx.fill();

        // Head Eyes
        if (i === 0) {
            ctx.shadowBlur = 0;
            ctx.fillStyle = '#fbbf24'; // Amber Eyes

            // Eye offset based on direction? 
            // Simple generic eyes for now
            ctx.beginPath();
            ctx.arc(pt.x - radius * 0.3, pt.y - radius * 0.3, 3, 0, Math.PI * 2);
            ctx.arc(pt.x + radius * 0.3, pt.y - radius * 0.3, 3, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    ctx.shadowBlur = 0;
}

function gameOver() {
    isGameRunning = false;
    AudioEngine.playCrash();
    AudioEngine.playGameOverVoice();

    if (score > highScore) {
        highScore = score;
        localStorage.setItem('realSnakeHighScore', highScore);
        highScoreEl.textContent = highScore;
    }
    finalScoreEl.textContent = score;
    gameOverScreen.classList.remove('hidden');
}

function gameLoop(now) {
    if (!isGameRunning) return;

    let t = 0;

    // Ticking
    if (!isPaused) {
        const timeSince = now - lastTickTime;
        if (timeSince >= tickRate) {
            updateLogic();
            lastTickTime = now;
        }
        t = (now - lastTickTime) / tickRate;
        if (t > 1) t = 1;
    } else {
        // Paused
        t = 1;
    }

    draw(t);
    animationFrameId = requestAnimationFrame(gameLoop);
}
function setDirection(dir) {
    if (isPaused) return;

    if (dir === "up" && direction.y === 0)
        nextDirection = { x: 0, y: -1 };

    if (dir === "down" && direction.y === 0)
        nextDirection = { x: 0, y: 1 };

    if (dir === "left" && direction.x === 0)
        nextDirection = { x: -1, y: 0 };

    if (dir === "right" && direction.x === 0)
        nextDirection = { x: 1, y: 0 };
}


document.addEventListener('keydown', e => {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) {
        e.preventDefault();
    }

    // Pause
    if (e.code === 'Space') {
        togglePause();
        return;
    }
    if (e.key === 'r' || e.key === 'R') {
        initGame();
        return;
    }
    if (isPaused) return;

    switch (e.key) {
        case 'ArrowUp':
            if (direction.y === 0) nextDirection = { x: 0, y: -1 };
            break;
        case 'ArrowDown':
            if (direction.y === 0) nextDirection = { x: 0, y: 1 };
            break;
        case 'ArrowLeft':
            if (direction.x === 0) nextDirection = { x: -1, y: 0 };
            break;
        case 'ArrowRight':
            if (direction.x === 0) nextDirection = { x: 1, y: 0 };
            break;

    }
});

// UI Buttons
document.getElementById('startBtn').addEventListener('click', initGame);
document.getElementById('restartBtn').addEventListener('click', initGame);
document.getElementById('pauseBtn').addEventListener('click', () => {
    // Blur focus so Spacebar works for game not button
    document.getElementById('pauseBtn').blur();
    togglePause();
});
document.getElementById('restartHudBtn').addEventListener('click', initGame);
document.getElementById('resumeBtn').addEventListener('click', togglePause);

// Mobile Controls
document.getElementById('btnUp').addEventListener('touchstart', (e) => { e.preventDefault(); setDirection('up'); });
document.getElementById('btnDown').addEventListener('touchstart', (e) => { e.preventDefault(); setDirection('down'); });
document.getElementById('btnLeft').addEventListener('touchstart', (e) => { e.preventDefault(); setDirection('left'); });
document.getElementById('btnRight').addEventListener('touchstart', (e) => { e.preventDefault(); setDirection('right'); });
// Also add click for testing on desktop if needed
document.getElementById('btnUp').addEventListener('click', () => setDirection('up'));
document.getElementById('btnDown').addEventListener('click', () => setDirection('down'));
document.getElementById('btnLeft').addEventListener('click', () => setDirection('left'));
document.getElementById('btnRight').addEventListener('click', () => setDirection('right'));


