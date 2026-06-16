'use strict';

const net = require('net');

function testPort(port, label) {
  return new Promise((resolve, reject) => {
    const client = net.createConnection({ port, host: '127.0.0.1' }, () => {
      const testData = `Hello from ${label}! ` + Date.now();
      client.write(testData);
    });

    let received = '';
    client.on('data', (data) => {
      received += data.toString();
      client.end();
    });

    client.on('end', () => {
      console.log(`[TEST] Port ${port} (${label}): echo OK - ${received.length} bytes`);
      resolve(received);
    });

    client.on('error', (err) => {
      console.error(`[TEST] Port ${port} (${label}): ERROR - ${err.message}`);
      reject(err);
    });
  });
}

async function main() {
  console.log('Testing both forwarding rules...\n');

  try {
    const [r1, r2] = await Promise.all([
      testPort(8080, 'rule1'),
      testPort(8081, 'rule2')
    ]);

    console.log('\n=== Both rules working! ===');
    console.log('Rule 1 data:', r1);
    console.log('Rule 2 data:', r2);
  } catch (err) {
    console.error('\n=== Test failed ===', err.message);
    process.exit(1);
  }
}

main();
