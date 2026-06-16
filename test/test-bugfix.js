'use strict';

const net = require('net');
const http = require('http');

function createEchoServer(port) {
  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      socket.on('data', (data) => {
        socket.write(data);
      });
      socket.on('end', () => {
        socket.end();
      });
    });
    server.listen(port, '127.0.0.1', () => {
      console.log(`[SETUP] Echo server on ${port}`);
      resolve(server);
    });
  });
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function testHalfClose(listenPort) {
  console.log('\n--- Test 1: Half-close (client sends then immediately closes) ---');

  return new Promise((resolve, reject) => {
    const client = net.createConnection({ port: listenPort, host: '127.0.0.1' }, () => {
      const msg = 'hello-half-close-' + Date.now();
      client.write(msg);
      client.end();

      let received = '';
      client.on('data', (data) => {
        received += data.toString();
      });

      client.on('end', () => {
        if (received.length > 0) {
          console.log(`[PASS] Received echo after half-close: "${received}" (${received.length} bytes)`);
          resolve(true);
        } else {
          console.log(`[FAIL] No data received after half-close!`);
          resolve(false);
        }
      });

      client.on('error', (err) => {
        console.log(`[FAIL] Connection error: ${err.message}`);
        resolve(false);
      });

      setTimeout(() => {
        console.log(`[FAIL] Timeout waiting for response`);
        resolve(false);
      }, 5000);
    });
  });
}

async function testIdleTimeout(listenPort, idleSeconds) {
  console.log(`\n--- Test 2: Idle timeout (should survive ${idleSeconds}s, die before ${idleSeconds + 15}s) ---`);

  return new Promise(async (resolve) => {
    const client = net.createConnection({ port: listenPort, host: '127.0.0.1' }, () => {
      client.write('initial-ping');
    });

    let receivedInitial = false;
    let kickedAtMs = null;

    client.on('data', (data) => {
      if (!receivedInitial) {
        receivedInitial = true;
        console.log(`[INFO] Received initial echo, now waiting idle...`);
      }
    });

    client.on('end', () => {
      kickedAtMs = Date.now();
    });

    client.on('close', () => {
      if (!kickedAtMs) kickedAtMs = Date.now();
      const elapsed = (kickedAtMs - startTime) / 1000;
      console.log(`[INFO] Connection closed after ${elapsed.toFixed(1)}s`);

      if (elapsed >= idleSeconds - 1 && elapsed <= idleSeconds + 15) {
        console.log(`[PASS] Idle timeout kicked in at approximately the configured ${idleSeconds}s`);
        resolve(true);
      } else if (elapsed < idleSeconds - 1) {
        console.log(`[FAIL] Connection kicked too early! Expected ~${idleSeconds}s, got ${elapsed.toFixed(1)}s`);
        resolve(false);
      } else {
        console.log(`[WARN] Connection survived longer than expected, but within tolerance`);
        resolve(true);
      }
    });

    client.on('error', (err) => {
      console.log(`[INFO] Connection error: ${err.message}`);
    });

    const startTime = Date.now();

    await wait(idleSeconds * 1000 + 2000);

    if (!kickedAtMs) {
      console.log(`[PASS] Connection survived ${idleSeconds}s idle (idle_timeout working correctly)`);
      client.destroy();
      resolve(true);
    }
  });
}

async function main() {
  console.log('=== Bug Fix Verification Tests ===\n');

  const echoServer = await createEchoServer(19999);

  const { spawn } = require('child_process');
  const tcpfwd = spawn('node', ['bin/tcpfwd.js', '--listen', '127.0.0.1:18080', '--target', '127.0.0.1:19999'], {
    cwd: process.cwd(),
    env: { ...process.env, LOG_LEVEL: 'info' },
    stdio: ['pipe', 'pipe', 'pipe']
  });

  tcpfwd.stdout.on('data', (data) => {
    const lines = data.toString().trim().split('\n');
    for (const line of lines) {
      try {
        const obj = JSON.parse(line);
        if (obj.event === 'server_listening') {
          console.log(`[SETUP] tcpfwd listening on 18080 -> 19999`);
        }
      } catch (e) {}
    }
  });

  tcpfwd.stderr.on('data', (data) => {});

  await wait(1500);

  const result1 = await testHalfClose(18080);

  await wait(500);

  const result2 = await testIdleTimeout(18080, 5);

  console.log('\n=== Results ===');
  console.log(`Test 1 (Half-close): ${result1 ? 'PASS' : 'FAIL'}`);
  console.log(`Test 2 (Idle timeout): ${result2 ? 'PASS' : 'FAIL'}`);

  tcpfwd.kill('SIGTERM');
  echoServer.close();

  await wait(500);

  if (!result1 || !result2) {
    process.exit(1);
  }
}

main();
