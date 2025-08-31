// server.js
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");
const fs = require("fs");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
app.use(express.static(path.join(__dirname, "public")));

const ROOMS_FILE = path.join(__dirname, "rooms.json");

// Load existing rooms.json if available
let rooms = {};
try {
  if (fs.existsSync(ROOMS_FILE)) {
    rooms = JSON.parse(fs.readFileSync(ROOMS_FILE, "utf-8"));
  }
} catch (err) {
  console.error("Failed to read rooms.json:", err);
  rooms = {};
}

// Helper: save rooms.json
function saveRooms() {
  try {
    fs.writeFileSync(ROOMS_FILE, JSON.stringify(rooms, null, 2));
  } catch (err) {
    console.error("Failed to save rooms.json:", err);
  }
}

io.on("connection", (socket) => {
  console.log("socket connected:", socket.id);

  // --- Chat Rooms ---
  socket.on("hostRoom", ({ username, roomCode }) => {
    let code = roomCode || Math.random().toString(36).substr(2, 5).toUpperCase();
    if (!rooms[code]) rooms[code] = { users: [], messages: [], bingo: null };
    socket.join(code);
    socket.username = username;
    socket.room = code;
    if (!rooms[code].users.includes(username)) rooms[code].users.push(username);
    io.to(code).emit("roomUsers", rooms[code].users);
    socket.emit("roomJoined", { roomCode: code, messages: rooms[code].messages });
    saveRooms();
  });

  // --- Previous Rooms for a User ---
socket.on("getUserRooms", (username) => {
  if (!username) return;
  const userRooms = Object.entries(rooms)
    .filter(([code, data]) => Array.isArray(data.users) && data.users.includes(username))
    .map(([code]) => code);

  socket.emit("userRoomsList", userRooms);
});

  socket.on("joinRoom", ({ username, roomCode }) => {
    if (!rooms[roomCode]) {
      rooms[roomCode] = { users: [], messages: [], bingo: null };
    }
    socket.join(roomCode);
    socket.username = username;
    socket.room = roomCode;
    if (!rooms[roomCode].users.includes(username)) rooms[roomCode].users.push(username);
    io.to(roomCode).emit("roomUsers", rooms[roomCode].users);
    socket.emit("roomJoined", { roomCode, messages: rooms[roomCode].messages });

    if (rooms[roomCode].bingo) {
      socket.emit("bingo:state", rooms[roomCode].bingo);
    }
    saveRooms();
  });

  socket.on("sendMessage", ({ roomCode, username, message }) => {
    if (!rooms[roomCode]) return;
    const msg = { username, text: message, timestamp: Date.now() };
    rooms[roomCode].messages.push(msg);
    io.to(roomCode).emit("receiveMessage", msg);
    saveRooms();
  });

  // --- Bingo ---
  socket.on("bingo:host", ({ roomCode, host, gridSize }) => {
    rooms[roomCode].bingo = {
      host,
      gridSize: gridSize || 5,
      players: {}, // { name: { grid:[][], locked:false, strike:0 } }
      turnOrder: [host],
      turnIndex: 0,
      started: false,
    };
    rooms[roomCode].bingo.players[host] = { grid: [], locked: false, strike: 0 };
    io.to(roomCode).emit("bingo:players", Object.keys(rooms[roomCode].bingo.players));
    io.to(roomCode).emit("bingo:state", rooms[roomCode].bingo);
    io.to(roomCode).emit("bingo:invited", { host });
    saveRooms();
  });

  socket.on("bingo:join", ({ roomCode, username }) => {
    const game = rooms[roomCode].bingo;
    if (!game) return;
    if (!game.players[username]) {
      game.players[username] = { grid: [], locked: false, strike: 0 };
      game.turnOrder.push(username);
    }
    io.to(roomCode).emit("bingo:players", Object.keys(game.players));
    io.to(roomCode).emit("bingo:state", game);
    saveRooms();
  });

  socket.on("bingo:gridUpdate", ({ roomCode, username, grid, locked }) => {
    const game = rooms[roomCode].bingo;
    if (!game) return;

    // Preserve player state, update grid + locked
    game.players[username] = {
      ...(game.players[username] || { strike: 0 }),
      grid,
      locked,
    };

    io.to(roomCode).emit("bingo:players", Object.keys(game.players));
    io.to(roomCode).emit("bingo:state", game);
    saveRooms();
  });

  socket.on("bingo:updateGridSize", ({ roomCode, gridSize }) => {
    const game = rooms[roomCode].bingo;
    if (!game) return;
    game.gridSize = gridSize;
    io.to(roomCode).emit("bingo:state", game);
    saveRooms();
  });

  socket.on("bingo:start", ({ roomCode, username }) => {
    const game = rooms[roomCode].bingo;
    if (!game) return;
    if (game.host !== username) return;

    // check all players locked
    const allLocked = Object.values(game.players).every((p) => p.locked);
    if (!allLocked) {
      socket.emit("errorMsg", "All players must lock their grids before starting.");
      return;
    }

    game.started = true;
    game.turnIndex = 0;
    const current = game.turnOrder[game.turnIndex];
    io.to(roomCode).emit("bingo:started", { turn: current });
    saveRooms();
  });

  socket.on("bingo:call", ({ roomCode, username, number }) => {
    const game = rooms[roomCode].bingo;
    if (!game || !game.started) return;
    const current = game.turnOrder[game.turnIndex];
    if (current !== username) return;
    game.turnIndex = (game.turnIndex + 1) % game.turnOrder.length;
    const nextTurn = game.turnOrder[game.turnIndex];
    io.to(roomCode).emit("bingo:numberCalled", { number, calledBy: username, nextTurn });
    saveRooms();
  });

  socket.on("bingo:strike", ({ roomCode, username, strikes }) => {
    const game = rooms[roomCode].bingo;
    if (!game) return;
    if (!game.players[username]) return;
    game.players[username].strike = strikes;
    io.to(roomCode).emit("bingo:playerStrike", { username, strikes });
    if (strikes >= 5) {
      io.to(roomCode).emit("bingo:winner", { username });
      delete rooms[roomCode].bingo;
    }
    saveRooms();
  });

  socket.on("bingo:chat", ({ roomCode, username, text }) => {
    io.to(roomCode).emit("bingo:chat", { username, text });
    saveRooms();
  });

  socket.on("disconnect", () => {
  if (socket.room && rooms[socket.room]) {
    // Don't remove them from the persistent list
    // Just broadcast that current online users changed
    const onlineUsers = rooms[socket.room].users.filter((u) =>
      io.sockets.adapter.rooms.get(socket.room)?.has(socket.id)
    );
    io.to(socket.room).emit("roomUsers", onlineUsers);
    saveRooms();
  }
});
});

server.listen(PORT, () => console.log(`Server running on ${PORT}`));
