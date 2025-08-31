// public/bingo.js
(function () {
  let sock = null;
  const local = {
    username: null,
    room: null,
    host: false,
    gridSize: 5,
    board: [],
    locked: false,
    started: false,
    strikeCount: 0,
    completedLines: 0,
    players: {},
    turn: null,
  };

  function ensureOverlayElement() {
    let el = document.getElementById("bingoOverlay");
    if (!el) {
      el = document.createElement("div");
      el.id = "bingoOverlay";
      document.body.appendChild(el);
    }
    return el;
  }

  window.openBingoOverlay = function ({ username, room, host = false, socket }) {
    sock = socket || (typeof io !== "undefined" ? io() : null);
    if (!sock) throw new Error("socket.io not available");

    Object.assign(local, {
      username,
      room,
      host: !!host,
      gridSize: 5,
      board: [],
      locked: false,
      started: false,
      strikeCount: 0,
      completedLines: 0,
      players: {},
      turn: null,
    });

    const ov = ensureOverlayElement();
    ov.innerHTML = buildOverlayHtml(local.host);
    ov.style.display = "block";

    const $ = (id) => document.getElementById(id);

    buildBoard(local.gridSize);

    if (!local.host) {
      $("bingoGridSize").parentElement.style.display = "none";
      $("bingoStart").style.display = "none";
    }

    $("closeBingoBtn").addEventListener("click", () => {
      ov.style.display = "none";
    });
    $("bingoRandomize").addEventListener("click", () => {
      if (!local.locked && !local.started) randomizeBoard();
    });
    $("bingoLock").addEventListener("click", toggleLock);
    $("bingoStart").addEventListener("click", () => {
      if (!local.host) return;
      sock.emit("bingo:start", { roomCode: local.room, username: local.username });
    });
    $("bingoGridSize").addEventListener("change", (e) => {
      if (!local.host || local.locked || local.started) return;
      local.gridSize = parseInt(e.target.value, 10);
      buildBoard(local.gridSize);
      sock.emit("bingo:updateGridSize", { roomCode: local.room, gridSize: local.gridSize });
    });

    $("bingoChatSend").addEventListener("click", sendBingoChat);
    $("bingoChatInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter") sendBingoChat();
    });

    if (local.host) {
      sock.emit("bingo:host", {
        roomCode: local.room,
        host: local.username,
        gridSize: local.gridSize,
      });
    } else {
      sock.emit("bingo:join", { roomCode: local.room, username: local.username });
    }

    sock.off("bingo:players");
    sock.on("bingo:players", (players) => {
      local.players = {};
      (Array.isArray(players) ? players : []).forEach((p) => {
        if (typeof p === "string") {
          local.players[p] = { strike: 0 };
        } else {
          local.players[p.username] = { strike: p.strike || 0, locked: p.locked };
        }
      });
      renderPlayersList();
    });

    sock.off("bingo:state");
sock.on("bingo:state", (game) => {
  if (!game) return;
  local.gridSize = game.gridSize || local.gridSize;
  buildBoard(local.gridSize);

  // ✅ restore my grid if it exists in server state
  const me = game.players?.[local.username];
  if (me && me.grid) {
    for (let r = 0; r < local.gridSize; r++) {
      for (let c = 0; c < local.gridSize; c++) {
        const val = me.grid[r]?.[c];
        local.board[r][c].elem.value = val != null ? val : "";
      }
    }
    local.locked = me.locked;
  }

  // ✅ rebuild players list with strikes + locked status
  local.players = {};
  Object.keys(game.players || {}).forEach((p) => {
    local.players[p] = {
      strike: game.players[p].strike || 0,
      locked: game.players[p].locked,
    };
  });
  renderPlayersList();
});

    sock.off("bingo:started");
    sock.on("bingo:started", ({ turn }) => {
      local.started = true;
      local.turn = turn;
      $("bingoTurnIndicator").textContent = `Turn: ${turn}`;
      $("bingoLock").disabled = true;
      $("bingoGridSize").disabled = true;
      $("bingoRandomize").disabled = true;
      $("bingoStart").disabled = true;
    });

    sock.off("bingo:numberCalled");
    sock.on("bingo:numberCalled", ({ number, nextTurn }) => {
      onNumberCalled(number);
      local.turn = nextTurn;
      $("bingoTurnIndicator").textContent = `Turn: ${nextTurn || "—"}`;
    });

    sock.off("bingo:playerStrike");
    sock.on("bingo:playerStrike", ({ username, strikes }) => {
      if (local.players[username]) local.players[username].strike = strikes;
      renderPlayersList();
    });

    sock.off("bingo:chat");
    sock.on("bingo:chat", ({ username: u, text }) => {
      appendBingoChat({ username: u, text });
    });

    sock.off("bingo:winner");
    sock.on("bingo:winner", ({ username: winner }) => {
      appendBingoChat({ username: "System", text: `${winner} won Bingo! 🎉` });
      $("bingoStart").disabled = true;
      $("bingoLock").disabled = true;
    });

    renderLetters();
    renderPlayersList();
  };

  // === UI ===
  function buildOverlayHtml(isHost) {
  return `
    <div style="position:fixed;inset:0;background:rgba(0,0,0,0.75);display:flex;align-items:center;justify-content:center;z-index:1200;padding:12px;overflow:auto;">
      <div id="bingoBox" 
           style="width:100%;max-width:920px;border-radius:16px;padding:16px;
                  background:#111;box-shadow:0 30px 80px rgba(0,0,0,0.6);color:#fff;
                  display:flex;flex-direction:column;gap:14px;">
        
        <!-- Header -->
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <div>
            <div style="font-size:20px;font-weight:700">🎲 Bingo</div>
            <div id="bingoTurnIndicator" style="font-size:13px;color:#ffd9b3;">Turn: —</div>
          </div>
          <button id="closeBingoBtn" 
                  style="background:transparent;border:1px solid #444;padding:6px 8px;border-radius:8px;color:#fff;cursor:pointer">
            Close
          </button>
        </div>
        
        <!-- Bingo letters -->
        <div id="bingoLetters" style="display:flex;gap:6px;justify-content:center"></div>
        
        <!-- Board + Sidebar -->
        <div style="display:flex;flex-wrap:wrap;gap:12px;justify-content:center;">
          <!-- Board -->
          <div id="bingoBoardWrap" style="flex:1;display:flex;justify-content:center;min-width:220px;">
            <div id="bingoBoard" style="display:grid;gap:6px;"></div>
          </div>
          
          <!-- Sidebar -->
          <div style="flex:1;min-width:220px;max-width:320px;">
            <div style="font-weight:700;margin-bottom:6px;">Players</div>
            <div id="playersColumn" style="max-height:150px;overflow:auto;margin-bottom:10px;"></div>
            
            <div id="bingoChatMessages" style="margin-bottom:8px;max-height:150px;overflow:auto;border:1px solid #333;padding:6px;border-radius:8px;"></div>
            <div style="display:flex;gap:6px;">
              <input id="bingoChatInput" style="flex:1;padding:6px;border-radius:6px;"/>
              <button id="bingoChatSend">Send</button>
            </div>
          </div>
        </div>
        
        <!-- Controls -->
        <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;margin-top:10px;">
          <label><span style="font-size:13px;color:#ddd">Grid</span>
            <select id="bingoGridSize">
              <option value="5">5x5</option>
              <option value="7">7x7</option>
              <option value="10">10x10</option>
            </select>
          </label>
          <button id="bingoRandomize">Randomize</button>
          <button id="bingoLock">Lock Grid</button>
          <button id="bingoStart">${isHost ? "Start Game" : "Waiting"}</button>
        </div>
      </div>
    </div>`;
}
  function buildBoard(size) {
    local.gridSize = size;
    local.board = [];
    const boardDiv = document.getElementById("bingoBoard");
    boardDiv.innerHTML = "";
    boardDiv.style.gridTemplateColumns = `repeat(${size}, 1fr)`;
    for (let r = 0; r < size; r++) {
      const row = [];
      for (let c = 0; c < size; c++) {
        const input = document.createElement("input");
        input.type = "text";
        input.maxLength = 3;
        input.style.textAlign = "center";
        input.style.width = "min(14vw, 48px)";
        input.style.height = "min(14vw, 48px)";
        input.style.fontSize = "clamp(12px, 3vw, 18px)";
        input.addEventListener("input", (e) => {
          e.target.value = e.target.value.replace(/[^0-9]/g, "");
        });
        input.addEventListener("click", () => {
          if (!local.started || local.turn !== local.username) return;
          const val = parseInt(input.value, 10);
          if (!val) return;
          sock.emit("bingo:call", {
            roomCode: local.room,
            username: local.username,
            number: val,
          });
        });
        row.push({ elem: input, marked: false });
        boardDiv.appendChild(input);
      }
      local.board.push(row);
    }
  }

  function randomizeBoard() {
    const total = local.gridSize * local.gridSize;
    const nums = Array.from({ length: total }, (_, i) => i + 1);
    nums.sort(() => Math.random() - 0.5);
    let idx = 0;
    for (let r = 0; r < local.gridSize; r++)
      for (let c = 0; c < local.gridSize; c++) {
        local.board[r][c].elem.value = nums[idx++];
        local.board[r][c].marked = false;
      }
  }

  function toggleLock() {
    if (local.started) return;
    const lockBtn = document.getElementById("bingoLock");
    if (!local.locked) {
      // validate & lock
      const grid = local.board.map(row =>
        row.map(cell => {
          const v = cell.elem.value.trim();
          if (v === "") return null;
          const n = parseInt(v, 10);
          return isNaN(n) ? null : n;
        })
      );
      const flat = grid.flat();
      if (flat.includes(null)) {
        alert("All cells must be filled!");
        return;
      }
      const dupes = flat.filter((v, i, arr) => arr.indexOf(v) !== i);
      if (dupes.length) {
        alert("Duplicate numbers not allowed!");
        return;
      }

      local.locked = true;
      lockBtn.textContent = "Unlock Grid";
      for (let r = 0; r < local.gridSize; r++)
        for (let c = 0; c < local.gridSize; c++) local.board[r][c].elem.disabled = true;
      sock.emit("bingo:gridUpdate", {
        roomCode: local.room,
        username: local.username,
        grid,
        locked: true,
      });
    } else {
      local.locked = false;
      lockBtn.textContent = "Lock Grid";
      for (let r = 0; r < local.gridSize; r++)
        for (let c = 0; c < local.gridSize; c++) local.board[r][c].elem.disabled = false;
      sock.emit("bingo:gridUpdate", {
        roomCode: local.room,
        username: local.username,
        grid: [],
        locked: false,
      });
    }
  }

  function onNumberCalled(num) {
    for (let r = 0; r < local.gridSize; r++)
      for (let c = 0; c < local.gridSize; c++) {
        const cell = local.board[r][c];
        if (parseInt(cell.elem.value, 10) === num) {
          cell.elem.style.background = "#4caf50";
          cell.marked = true;
        }
      }
    checkCompletedLines();
  }

  function checkCompletedLines() {
    const N = local.gridSize;
    let count = 0;
    for (let r = 0; r < N; r++) if (local.board[r].every((c) => c.marked)) count++;
    for (let c = 0; c < N; c++) {
      let colFull = true;
      for (let r = 0; r < N; r++) if (!local.board[r][c].marked) colFull = false;
      if (colFull) count++;
    }
    let diag1 = true,
      diag2 = true;
    for (let i = 0; i < N; i++) {
      if (!local.board[i][i].marked) diag1 = false;
      if (!local.board[i][N - 1 - i].marked) diag2 = false;
    }
    if (diag1) count++;
    if (diag2) count++;
    if (count > local.completedLines) {
      local.completedLines = count;
      local.strikeCount = count;
      sock.emit("bingo:strike", {
        roomCode: local.room,
        username: local.username,
        strikes: local.strikeCount,
      });
      renderLetters();
    }
  }

  function renderLetters() {
    const wrap = document.getElementById("bingoLetters");
    wrap.innerHTML = "";
    const letters = "BINGO".split("");
    for (let i = 0; i < letters.length; i++) {
      const span = document.createElement("div");
      span.textContent = letters[i];
      span.style.fontSize = "28px";
      span.style.fontWeight = "700";
      span.style.padding = "4px 8px";
      span.style.borderRadius = "8px";
      span.style.background = i < local.strikeCount ? "#ffab91" : "#333";
      wrap.appendChild(span);
    }
  }

  function renderPlayersList() {
    const col = document.getElementById("playersColumn");
    if (!col) return;
    col.innerHTML = "";
    Object.keys(local.players).forEach((p) => {
      const div = document.createElement("div");
      div.textContent = `${p} (${local.players[p].strike || 0})${
        local.players[p].locked ? " 🔒" : ""
      }`;
      col.appendChild(div);
    });
  }

  function appendBingoChat(msg) {
    const div = document.createElement("div");
    div.textContent = `${msg.username}: ${msg.text}`;
    document.getElementById("bingoChatMessages").appendChild(div);
  }

  function sendBingoChat() {
    const inp = document.getElementById("bingoChatInput");
    const txt = inp.value.trim();
    if (!txt) return;
    sock.emit("bingo:chat", { roomCode: local.room, username: local.username, text: txt });
    inp.value = "";
  }
})();
