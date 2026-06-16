'use strict';

const net = require('net');
const { spawn } = require('child_process');

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function createEchoServer(port) {
  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      socket.on('data', (data) => {
        socket.write(data);
      });
      socket.on('end', () => {
        socket.end();
      });
      socket.on('error', () => {});
    });
    server.listen(port, '127.0.0.1', () => {
      resolve(server);
    });
  });
}

async function waitForPort(port, timeoutMs = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      await new Promise((resolve, reject) => {
        const s = net.createConnection({ port, host: '127.0.0.1' }, () => {
          s.destroy();
          resolve();
        });
        s.on('error', reject);
      });
      return true;
    } catch (e) {
      await wait(200);
    }
  }
  return false;
}

async function testHalfClose() {
  console.log('=== Test: Client half-close should receive echo response ===\n');

  const echoServer = await createEchoServer(39998);

  const tcpfwd = spawn('node', [
    'bin/tcpfwd.js',
    '--listen', '127.0.0.1:38081',
    '--target', '127.0.0.1:39998'
  ], {
    cwd: process.cwd(),
    env: { ...process.env, LOG_LEVEL: 'info' },
    stdio: ['pipe', 'pipe', 'pipe']
  });

  tcpfwd.stderr.on('data', () => {});
  tcpfwd.stdout.on('data', () => {});

  const ready = await waitForPort(38081);
  if (!ready) {
    console.log('[FAIL] tcpfwd did not start');
    tcpfwd.kill();
    echoServer.close();
    return false;
  }

  const result = await new Promise((resolve) => {
    const client = net.createConnection({ port: 38081, host: '127.0.0.1' }, () => {
      const msg = 'hello-after-end-' + Date.now();
      console.log(`[INFO] Sending "${msg}" then immediately calling end()...`);
      client.write(msg);
      client.end();
    });

    let received = '';

    client.on('data', (data) => {
      received += data.toString();
      console.log(`[OK] Received echo after half-close: "${data.toString()}"`);
    });

    client.on('end', () => {
      if (received.length > 0) {
        console.log(`[PASS] Half-close works! Got ${received.length} bytes back`);
        resolve(true);
      } else {
        console.log('[FAIL] Half-close failed - no data received before end');
        resolve(false);
      }
    });

    client.on('error', (err) => {
      console.log('[INFO] Client error:', err.message);
      if (received.length > 0) {
        console.log(`[PASS] Still got ${received.length} bytes before error`);
        resolve(true);
      } else {
        resolve(false);
      }
    });

    setTimeout(() => {
      if (received.length > 0) {
        resolve(true);
      } else {
        console.log('[FAIL] Timeout - no response received');
        resolve(false);
      }
    }, 5000);
  });

  tcpfwd.kill('SIGTERM');
  echoServer.close();
  await wait(500);
  return result;
}

async function testIdleTimeout120() {
  console.log('\n=== Test: idle_timeout=120 should survive 15s idle ===\n');

  const echoServer = await createEchoServer(39999);

  const tcpfwd = spawn('node', [
    'bin/tcpfwd.js',
    '--listen', '127.0.0.1:38080',
    '--target', '127.0.0.1:39999'
  ], {
    cwd: process.cwd(),
    env: { ...process.env, LOG_LEVEL: 'info' },
    stdio: ['pipe', 'pipe', 'pipe']
  });

  tcpfwd.stderr.on('data', () => {});
  tcpfwd.stdout.on('data', () => {});

  const ready = await waitForPort(38080);
  if (!ready) {
    console.log('[FAIL] tcpfwd did not start');
    tcpfwd.kill();
    echoServer.close();
    return false;
  }

  const result = await new Promise((resolve) => {
    const client = net.createConnection({ port: 38080, host: '127.0.0.1' }, () => {
      client.write('ping');
    });

    let gotEcho = false;
    let kicked = false;

    client.on('data', (data) => {
      if (!gotEcho) {
        gotEcho = true;
        console.log(`[OK] Received initial echo: "${data.toString()}"`);
        console.log('[INFO] Now waiting 15 seconds idle (should survive with idle_timeout=120)...');
      }
    });

    client.on('end', () => {
      if (!kicked) {
        kicked = true;
        console.log('[FAIL] Connection was closed by server within 15s!');
        resolve(false);
      }
    });

    client.on('error', (err) => {
      if (!kicked) {
        kicked = true;
        console.log('[FAIL] Connection error within 15s:', err.message);
        resolve(false);
      }
    });

    wait(15000).then(() => {
      if (!kicked) {
        console.log('[PASS] Connection survived 15s idle with idle_timeout=120!');
        client.destroy();
        resolve(true);
      }
    });
  });

  tcpfwd.kill('SIGTERM');
  echoServer.close();
  await wait(500);
  return result;
}

async function main() {
  const r1 = await testHalfClose();
  const r2 = await testIdleTimeout120();

  console.log('\n========================');
  console.log(`Half-close echo:   ${r1 ? 'PASS' : 'FAIL'}`);
  console.log(`Idle timeout 120s: ${r2 ? 'PASS' : 'FAIL'}`);
  console.log('========================');

  if (!r1 || !r2) process.exit(1);
}

main();
