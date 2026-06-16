'use strict';

const net = require('net');

function testDirect(port) {
  return new Promise((resolve, reject) => {
    const client = net.createConnection({ port, host: '127.0.0.1' }, () => {
      console.log(`Direct connect to ${port} OK`);
      client.write('test direct ' + Date.now());
    });

    let received = '';
    client.on('data', (data) => {
      received += data.toString();
      console.log(`Direct ${port} received:`, received);
      client.end();
    });

    client.on('end', () => resolve(received));
    client.on('error', (err) => {
      console.error(`Direct ${port} error:`, err.message);
      reject(err);
    });
  });
}

async function main() {
  console.log('Testing direct echo servers...\n');
  
  try {
    const r9999 = await testDirect(9999);
    console.log('9999 OK:', r9999);
  } catch (e) {
    console.log('9999 FAILED');
  }

  try {
    const r9998 = await testDirect(9998);
    console.log('9998 OK:', r9998);
  } catch (e) {
    console.log('9998 FAILED');
  }
}

main();
