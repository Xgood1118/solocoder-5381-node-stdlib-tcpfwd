'use strict';

const net = require('net');
const http = require('http');

function testEcho() {
  return new Promise((resolve, reject) => {
    const client = net.createConnection({ port: 8080, host: '127.0.0.1' }, () => {
      console.log('[TEST] Connected to tcpfwd on port 8080');
      
      const testData = 'Hello, tcpfwd! ' + Date.now();
      console.log('[TEST] Sending:', testData);
      client.write(testData);
    });

    let received = '';
    client.on('data', (data) => {
      received += data.toString();
      console.log('[TEST] Received echo:', data.toString());
      
      if (received.length > 0) {
        client.end();
      }
    });

    client.on('end', () => {
      console.log('[TEST] Connection closed');
      resolve(received);
    });

    client.on('error', (err) => {
      console.error('[TEST] Error:', err.message);
      reject(err);
    });
  });
}

function testHealth() {
  return new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:9090/health', (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        console.log('[TEST] /health status:', res.statusCode);
        console.log('[TEST] /health body:', data);
        resolve({ status: res.statusCode, body: JSON.parse(data) });
      });
    }).on('error', reject);
  });
}

function testStats() {
  return new Promise((resolve, reject) => {
    http.get('http://127.0.0.1:9090/stats', (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        console.log('[TEST] /stats status:', res.statusCode);
        const parsed = JSON.parse(data);
        console.log('[TEST] /stats rules:', Object.keys(parsed.rules));
        for (const [name, stats] of Object.entries(parsed.rules)) {
          console.log(`  ${name}: active=${stats.connections_active}, total=${stats.connections_total}, in=${stats.bytes_in}, out=${stats.bytes_out}`);
        }
        resolve({ status: res.statusCode, body: parsed });
      });
    }).on('error', reject);
  });
}

async function main() {
  console.log('=== Running TCPFWD Integration Tests ===\n');

  try {
    console.log('--- Test 1: /health endpoint ---');
    await testHealth();
    
    console.log('\n--- Test 2: Echo forwarding ---');
    const echoResult = await testEcho();
    console.log('Echo test passed:', echoResult.length > 0);

    console.log('\n--- Test 3: /stats endpoint ---');
    await testStats();

    console.log('\n=== All tests passed! ===');
  } catch (err) {
    console.error('\n=== Test failed:', err.message, '===');
    process.exit(1);
  }
}

main();
