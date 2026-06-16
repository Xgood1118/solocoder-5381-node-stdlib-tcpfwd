'use strict';

const net = require('net');

const server = net.createServer((socket) => {
  console.log('Echo server: client connected from', socket.remoteAddress + ':' + socket.remotePort);
  
  socket.on('data', (data) => {
    console.log('Echo server: received', data.length, 'bytes');
    socket.write(data);
  });

  socket.on('end', () => {
    console.log('Echo server: client disconnected');
  });

  socket.on('error', (err) => {
    console.log('Echo server: error', err.message);
  });
});

const port = parseInt(process.argv[2] || '9999', 10);

server.listen(port, '127.0.0.1', () => {
  console.log('Echo server listening on 127.0.0.1:' + port);
});
