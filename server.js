// server.js
const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const fs = require("fs");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Serve static files from ./public
app.use(express.static(path.join(__dirname, "public")));

const DATA_FILE = path.join(__dirname, "rooms.json");
let rooms = {};
if (fs.existsSync(DATA_FILE)) {
  try {
    rooms = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    console.log("Loaded rooms.json");
  } catch (e) {
    console.error("Failed parsing rooms.json — starting fresh", e);
    rooms = {};
  }
}

// Persist helper
function saveRooms() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(rooms, null, 2));
  } catch (e) {
    console.error("Failed saving rooms.json", e);
  }
}

io.on("connection", (socket) => {
  console.log("Client connected:", socket.id);

  // Host a room
  socket.on("hostRoom", ({ username, roomCode }) => {
    const code =
      roomCode && roomCode.trim().length > 0
        ? roomCode.trim().toUpperCase()
        : Math.random().toString(36).substring(2, 7).toUpperCase();

    if (!rooms[code]) rooms[code] = { messages: [], users: [] };
    if (!rooms[code].users.includes(username)) rooms[code].users.push(username);

    saveRooms();
    socket.join(code);
    socket.emit("roomJoined", { roomCode: code, messages: rooms[code].messages });
    io.to(code).emit("roomUsers", rooms[code].users);
    console.log(`Room hosted: ${code} by ${username}`);
  });

  // Join a room
  socket.on("joinRoom", ({ username, roomCode }) => {
    if (!roomCode) {
      socket.emit("errorMsg", "Missing room code");
      return;
    }
    const code = roomCode.trim().toUpperCase();
    if (!rooms[code]) rooms[code] = { messages: [], users: [] };

    if (!rooms[code].users.includes(username)) rooms[code].users.push(username);

    saveRooms();
    socket.join(code);
    socket.emit("roomJoined", { roomCode: code, messages: rooms[code].messages });
    io.to(code).emit("roomUsers", rooms[code].users);
    console.log(`Joined room: ${code} by ${username}`);
  });

  // Message
  socket.on("sendMessage", ({ roomCode, username, message }) => {
    if (!roomCode || !rooms[roomCode]) return;
    const msg = { username, text: message, ts: Date.now() };
    rooms[roomCode].messages.push(msg);
    saveRooms();
    io.to(roomCode).emit("receiveMessage", msg);
    console.log(`Message in ${roomCode} from ${username}: ${message}`);
  });

  socket.on("disconnect", () => {
    console.log("Client disconnected:", socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server listening: http://localhost:${PORT}`));
